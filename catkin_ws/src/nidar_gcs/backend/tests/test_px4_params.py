import os
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app, _parse_px4_params_file  # noqa: E402
from app.services.radio_link import RadioLink, CAL_PARAMS  # noqa: E402


class TestPx4ParamsAndCalibration(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_repo_baseline_params_file_parses_real_entries(self) -> None:
        res = self.client.get("/api/px4/params/file")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["source_type"], "REPO_BASELINE_FILE")
        self.assertEqual(body["firmware"], "PX4 v1.16.2")
        self.assertGreater(body["count"], 30)
        by_name = {p["name"]: p for p in body["params"]}
        self.assertEqual(by_name["EKF2_EV_CTRL"]["value"], 11)
        self.assertEqual(by_name["EKF2_BARO_CTRL"]["value"], 1)
        self.assertEqual(by_name["SYS_HAS_MAG"]["value"], 0)
        self.assertEqual(by_name["COM_ARM_WO_GPS"]["value"], 1)

    def test_live_params_fail_closed_when_disconnected(self) -> None:
        res = self.client.get("/api/px4/params/live")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertFalse(body["connected"])
        self.assertEqual(body["params"], [])

    def test_refresh_and_set_and_calibrate_return_409_when_disconnected(self) -> None:
        self.assertEqual(self.client.post("/api/px4/params/refresh").status_code, 409)
        self.assertEqual(
            self.client.post("/api/px4/params/set", json={"name": "EKF2_EV_CTRL", "value": 11, "type": 6}).status_code,
            409,
        )
        self.assertEqual(
            self.client.post("/api/px4/calibrate", json={"sensor": "gyro"}).status_code,
            409,
        )

    def test_calibrate_rejects_unknown_sensor(self) -> None:
        res = self.client.post("/api/px4/calibrate", json={"sensor": "gps_fake"})
        self.assertEqual(res.status_code, 400)

    def test_cal_params_slots_match_px4(self) -> None:
        self.assertEqual(CAL_PARAMS["gyro"][0], 1)
        self.assertEqual(CAL_PARAMS["mag"][1], 1)
        self.assertEqual(CAL_PARAMS["baro"][2], 1)
        self.assertEqual(CAL_PARAMS["accel"][4], 1)
        self.assertEqual(CAL_PARAMS["level"][4], 2)
        self.assertEqual(CAL_PARAMS["airspeed"][5], 1)

    def test_parse_param_value_message_on_radiolink(self) -> None:
        rl = RadioLink((0.0, 0.0, 0.0, 0.0))

        class FakeMsg:
            param_id = b"EKF2_EV_CTRL\x00\x00\x00\x00"
            param_value = 11.0
            param_type = 6
            param_index = 4
            param_count = 41

            def get_type(self) -> str:
                return "PARAM_VALUE"

            def get_srcComponent(self) -> int:
                return 1

        rl._handle(FakeMsg())
        self.assertIn("EKF2_EV_CTRL", rl.params)
        self.assertEqual(rl.params["EKF2_EV_CTRL"]["value"], 11.0)
        self.assertEqual(rl.param_count, 41)


if __name__ == "__main__":
    unittest.main()
