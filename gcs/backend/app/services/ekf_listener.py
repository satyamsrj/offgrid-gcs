"""EKF2 innovation test ratios from the MAVLink stream the drone forwards to the laptop (UDP).

MAVROS publishes only EKF2's flags, not the ratios. The drone forwards the FC's MAVLink to this
laptop on UDP 14550 (hardware.yaml fcu.gcs_url), but only ONE program can own that port and
QGroundControl uses it too. So this listener is off unless OFFGRID_EKF_UDP names a port; if the port
is taken it says so, leaves it alone and tries again later. It only listens, it never sends.
"""
from __future__ import annotations

import os
import socket
import threading
import time
from typing import Any, Dict, Optional

RATIOS = {"vel": "vel_ratio", "pos_horiz": "pos_horiz_ratio", "pos_vert": "pos_vert_ratio",
          "mag": "mag_ratio", "hagl": "hagl_ratio"}


def ekf_ratios(msg: Any) -> Dict[str, Optional[float]]:
    """ESTIMATOR_STATUS -> the ratios (over 1 = EKF2 rejects that measurement)."""
    out: Dict[str, Optional[float]] = {}
    for key, field in RATIOS.items():
        v = getattr(msg, field, None)
        ok = isinstance(v, (int, float)) and not isinstance(v, bool) and 0.0 <= v < 1e6
        out[key] = round(float(v), 3) if ok else None       # NaN fails the comparison
    return out


def configured_port() -> Optional[int]:
    try:
        port = int(os.environ.get("OFFGRID_EKF_UDP", ""))
    except ValueError:
        return None
    return port if 1024 <= port <= 65535 else None


class EkfListener:
    RETRY_S = 10.0

    def __init__(self, port: Optional[int]) -> None:
        self.port = port
        self.status = "off" if port is None else "stopped"
        self._value: Optional[Dict[str, Optional[float]]] = None
        self._time = 0.0
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None

    def start(self) -> None:
        if self.port is None or (self._thread is not None and self._thread.is_alive()):
            return
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, args=(self._stop,), daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._value = None
        if self.port is not None:
            self.status = "stopped"

    def snapshot(self) -> Optional[Dict[str, Any]]:
        v = self._value
        return None if v is None else dict(v, age=round(time.time() - self._time, 2))

    def _run(self, stop: threading.Event) -> None:
        from pymavlink.dialects.v20 import common as mavlink2
        while not stop.is_set():
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            try:
                if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):      # Windows: never share by accident
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                sock.bind(("0.0.0.0", self.port))
                sock.settimeout(0.5)
            except OSError:
                sock.close()
                self.status = "port_in_use"
                stop.wait(self.RETRY_S)
                continue
            self.status = "listening"
            parser = mavlink2.MAVLink(None)
            parser.robust_parsing = True
            try:
                while not stop.is_set():
                    try:
                        data = sock.recv(4096)
                    except socket.timeout:
                        continue
                    except OSError:
                        break
                    for m in parser.parse_buffer(data) or []:
                        if m.get_type() == "ESTIMATOR_STATUS":
                            self._value, self._time = ekf_ratios(m), time.time()
            finally:
                sock.close()
