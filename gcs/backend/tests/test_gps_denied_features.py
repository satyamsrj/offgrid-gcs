#!/usr/bin/env python3
"""GPS-denied additions (Dec 2026): diagnostics parsing, compressed map, tree commands, arena drafts."""
import asyncio
import hashlib
import importlib.util
import math
import os
import socket
import struct
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "gcs" / "backend"))


def load(path):
    spec = importlib.util.spec_from_file_location(Path(path).stem, str(path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


diag = load(ROOT / "gcs/bridge/bridge_diag.py")
comp = load(ROOT / "catkin_ws/src/nidar/nidar_map2d/scripts/map_compressor.py")

from fastapi.testclient import TestClient  # noqa: E402

from app import main  # noqa: E402
from app.services import ekf_listener, hardware_service as hs  # noqa: E402


class DiagnosticsTest(unittest.TestCase):
    def test_mission_good_missing_nan_malformed(self):
        m = diag.mission('{"phase": "EXPLORATION", "relocalising": true, "drift_est": [0.3, 0.4], '
                         '"drift_win_err": NaN, "return_reason": null}')
        self.assertEqual((m["phase"], m["relocalising"], m["drift_m"]), ("EXPLORATION", True, 0.5))
        self.assertIsNone(m["drift_win_err"])
        self.assertIsNone(m["return_reason"])
        self.assertIsNone(m["unsticking"])          # missing stays unknown, not False
        self.assertNotIn("operator", m)
        for bad in ("", "{", "[1]", "null", None):
            self.assertIsNone(diag.mission(bad))
        self.assertIsNone(diag.mission('{"drift_est": ["x", 1]}')["drift_m"])

    def test_operator_block_never_enables_by_accident(self):
        m = diag.mission('{"operator": {"state": "IDLE", "can_hold": "yes"}}')
        self.assertIs(m["operator"]["can_hold"], False)
        self.assertIs(m["operator"]["can_return"], False)

    def test_slam_levels(self):
        def lv(lo, hi, lim=10.0):
            return diag.slam([lo, hi, 0.0, 1.0, 50.0, 300, 0.4, lim])
        self.assertEqual(lv(50, 90)["level"], "full")
        self.assertEqual(lv(3, 90)["level"], "partial")
        self.assertEqual(lv(3, 90)["weak_axis_deg"], 90.0)
        self.assertEqual(lv(1, 2)["level"], "none")
        self.assertIsNone(lv(float("nan"), 90)["level"])
        self.assertIsNone(lv(3, 90, 0.0)["level"])
        self.assertIsNone(diag.slam([1, 2]))

    def test_ages_and_absent(self):
        d = diag.Diagnostics()
        self.assertIsNone(d.snapshot(10.0))
        d.put("range", None, 10.0)
        self.assertIsNone(d.snapshot(10.0))
        d.put("range", {"m": 1.2}, 10.0)
        self.assertEqual(d.snapshot(12.5), {"range": {"m": 1.2, "age": 2.5}})

    def test_health_and_ekf(self):
        self.assertEqual(diag.health('{"temp_c": 61.52, "mem_pct": null}'),
                         {"temp_c": 61.5, "cpu_pct": None, "mem_pct": None, "disk_free_gb": None})
        e = diag.ekf(types.SimpleNamespace(attitude_status_flag=True))
        self.assertIs(e["attitude"], True)
        self.assertIsNone(e["pos_horiz_rel"])


class CompressedMapTest(unittest.TestCase):
    def test_every_cell_survives_and_traffic_falls(self):
        w, h = 400, 300
        cells = [-1] * (w * h)
        for y in range(40, 260):
            for x in range(40, 360):
                wall = x in (40, 359) or y in (40, 259) or (x == 200 and y < 180)
                cells[y * w + x] = 100 if wall else 0
        head, body = comp.pack(cells, w, h, 0.05, -1.0, -2.0, 0.1, "map", 12.5)
        info, raw = diag.unpack_map(head, body)
        self.assertEqual(list(struct.unpack("%db" % (w * h), raw)), cells)
        self.assertEqual((info["width"], info["height"], info["originY"]), (w, h, -2.0))
        self.assertLess(len(body), 0.2 * w * h)

    def test_damaged(self):
        head, body = comp.pack([0] * 12, 4, 3, 0.05, 0, 0, 0, "map", 0)
        for h, b in ((head, body[:-6]), (head, b"junk"), ("{}", body), ("", body),
                     (head.replace('"width": 4', '"width": 5'), body),
                     (head.replace('"width": 4', '"width": 2'), body)):
            with self.assertRaises(ValueError):
                diag.unpack_map(h, b)
        with self.assertRaises(ValueError):
            comp.pack([0] * 11, 4, 3, 0.05, 0, 0, 0, "map", 0)


class EkfTest(unittest.TestCase):
    def test_ratios(self):
        r = ekf_listener.ekf_ratios(types.SimpleNamespace(vel_ratio=0.25, pos_horiz_ratio=math.nan,
                                                          mag_ratio=-1.0))
        self.assertEqual(r["vel"], 0.25)
        self.assertIsNone(r["pos_horiz"])
        self.assertIsNone(r["mag"])
        self.assertIsNone(r["hagl"])

    def test_off_by_default_and_leaves_a_used_port_alone(self):
        with mock.patch.dict(os.environ, {"OFFGRID_EKF_UDP": ""}):
            self.assertIsNone(ekf_listener.configured_port())
        qgc = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        qgc.bind(("0.0.0.0", 0))
        lis = ekf_listener.EkfListener(qgc.getsockname()[1])
        lis.start()
        for _ in range(40):
            if lis.status == "port_in_use":
                break
            time.sleep(0.05)
        self.assertEqual(lis.status, "port_in_use")
        lis.stop()
        qgc.close()

    def test_receives(self):
        from pymavlink.dialects.v20 import common as mavlink2
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()
        lis = ekf_listener.EkfListener(port)
        lis.start()
        mav = mavlink2.MAVLink(None, srcSystem=1, srcComponent=1)
        pkt = mavlink2.MAVLink_estimator_status_message(0, 0, 0.1, 0.2, 0.3, 0.4, 0.5, 0, 0, 0).pack(mav)
        tx = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        for _ in range(60):
            tx.sendto(pkt, ("127.0.0.1", port))
            if lis.snapshot():
                break
            time.sleep(0.05)
        snap = lis.snapshot()
        lis.stop()
        tx.close()
        self.assertEqual((snap["vel"], snap["pos_horiz"], snap["pos_vert"]), (0.1, 0.2, 0.3))


class TreeCommandTest(unittest.TestCase):
    def service(self, answer, armed=True):
        h = hs.HardwareService()
        sent = []

        class Ros:
            connected = True
            state = {"mavros": {"armed": armed}}

            async def command(self, cmd, timeout=0):
                sent.append(cmd)
                return answer
        h.ros = Ros()
        return h, sent

    def run_cmd(self, h, a):
        loop = asyncio.new_event_loop()     # not asyncio.run(): it would drop the shared loop
        try:
            return loop.run_until_complete(h.command(a))
        finally:
            loop.close()

    def test_refused_hold_never_lands(self):
        h, sent = self.service({"ok": False, "detail": "the pilot has control"})
        for a in ("hold", "resume", "return"):
            res = self.run_cmd(h, a)
            self.assertEqual((res["ok"], res["detail"]), (False, "the pilot has control"))
        self.assertEqual([c["action"] for c in sent], ["hold", "resume", "return"])
        self.assertTrue(all(c["cmd"] == "onboard" for c in sent))

    def test_accepted(self):
        h, _ = self.service({"ok": True, "detail": "hold requested"})
        self.assertTrue(self.run_cmd(h, "hold")["ok"])
        self.assertFalse(h.aborted)

    def test_no_link(self):
        h = hs.HardwareService()
        res = self.run_cmd(h, "hold")
        self.assertFalse(res["ok"])
        self.assertIn("Wi-Fi", res["detail"])

    def test_payload_unchanged_without_diagnostics(self):
        self.assertIsNone(hs.HardwareService().diag())
        if main.hw_provider is not None:
            self.assertNotIn("diag", main._hw_payload())


class DraftTest(unittest.TestCase):
    CONFIG = ROOT / "catkin_ws/src/nidar/nidar_config/config/mission_config.yaml"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        p = mock.patch.dict(os.environ, {"OFFGRID_ARENAS_DIR": str(Path(self.tmp.name) / "d")})
        p.start()
        self.addCleanup(p.stop)
        self.http = TestClient(main.app)

    def save(self, name="hall_a", yaml="nidar:\n  a: 1\n", **kw):
        return self.http.post("/api/arenas/drafts", json=dict(name=name, yaml=yaml, **kw))

    def test_save_list_read_overwrite(self):
        before = hashlib.sha256(self.CONFIG.read_bytes()).hexdigest()
        self.assertEqual(self.http.get("/api/arenas/drafts").json()["drafts"], [])
        self.assertEqual(self.save().status_code, 200)
        self.assertEqual(self.save(yaml="b: 2\n").status_code, 409)
        self.assertEqual(self.http.get("/api/arenas/drafts/hall_a").json()["yaml"], "nidar:\n  a: 1\n")
        self.assertEqual(self.save(yaml="b: 2\n", overwrite=True).status_code, 200)
        self.assertEqual(self.http.get("/api/arenas/drafts/hall_a").json()["yaml"], "b: 2\n")
        self.assertEqual([d["name"] for d in self.http.get("/api/arenas/drafts").json()["drafts"]], ["hall_a"])
        self.assertEqual(len(list((Path(self.tmp.name) / "d").iterdir())), 1, "no temp file left")
        self.assertEqual(before, hashlib.sha256(self.CONFIG.read_bytes()).hexdigest())

    def test_rejected(self):
        for name in ("../x", "..", "a/b", "a\\b", "C:x", "", "A", "con", "x" * 49, "a.yaml", "a\n"):
            self.assertEqual(self.save(name=name).status_code, 400, repr(name))
        self.assertEqual(self.save(yaml="a: " + "x" * 70000).status_code, 413)
        for bad in ("- 1\n", "a: [", "hello", ""):
            self.assertEqual(self.save(yaml=bad).status_code, 422, repr(bad))
        self.assertEqual(self.http.get("/api/arenas/drafts/nope").status_code, 404)
        self.assertEqual(os.listdir(self.tmp.name), [])


if __name__ == "__main__":
    unittest.main()
