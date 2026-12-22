"""
OffGrid GCS — FastAPI Backend
=============================
Provides strictly separated REST endpoints and WebSocket streams
for both Simulation and Real Hardware operating modes.
"""

from __future__ import annotations

import asyncio
import os
import struct
import time
from contextlib import asynccontextmanager
from typing import Any, Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
try:
    import orjson
    from fastapi.responses import ORJSONResponse
except ImportError:
    orjson = None
    ORJSONResponse = JSONResponse
from pydantic import BaseModel

from app.core.config import settings

from app.models.telemetry import (
    DroneState, MissionState, SystemHealth, SubsystemHealth, SubsystemStatus,
    Vec3, Attitude, Battery, ConnectionStatus,
)
from app.models.mission import MissionEvent, MissionInfo, AutonomyInfo
from app.models.survivor import Survivor
from app.models.map import MapMetadata
from app.services import arena_drafts
from app.services.mock_provider import MockDataProvider
from app.services.sim_service import SimulationService
from app.services.hardware_service import HardwareService, hardware_defaults, serial_ports
from app.services.vision_service import vision_service

# ─── State & Providers ──────────────────────────────────────

# The Simulation dashboard is backed by the real NIDAR simulation (Gazebo + PX4 SITL + the ROS
# stack) through SimulationService. GCS_MOCK=1 restores the original synthetic data source for
# UI work on a machine without ROS.
MOCK = settings.GCS_MOCK
sim_provider = MockDataProvider() if MOCK else SimulationService()
# The Hardware dashboard is backed by the real drone: its onboard stack on the Jetson, reached
# over the Wi-Fi through the same ROS bridge (HardwareService, ROS_MASTER_URI = the Jetson).
hw_provider: Optional[HardwareService] = None if MOCK else HardwareService()


class ConnectRequest(BaseModel):
    host: Optional[str] = None        # the Jetson's Wi-Fi address (hardware.yaml network.jetson_ip)
    ros_port: int = 11311             # its ROS master
    gcs_ip: Optional[str] = None      # this machine's address the Jetson reaches; None = auto
    drone_name: Optional[str] = None


class RadioRequest(BaseModel):
    # A serial port (telemetry radio: /dev/ttyUSB0, COM5), or "udpin:0.0.0.0:<port>",
    # "udpout:<host>:<port>", "tcp:<host>:<port>" for IP radios / MAVLink routers.
    device: str
    baud: int = 57600
    qgc_mirror: bool = True           # serial only: share the radio with QGroundControl (UDP 14550)


class CommandRequest(BaseModel):
    action: str                       # takeoff | abort | land | hold | resume | return


# ─── Lifespan ────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Start background simulation telemetry and YOLO vision inference."""
    task = asyncio.create_task(sim_provider.run())
    hw_task = asyncio.create_task(hw_provider.run()) if hw_provider else None
    try:
        vision_service.start_camera()
    except Exception as e:
        print(f"[Vision] Camera start failed: {e}")
    yield
    task.cancel()
    if hw_task:
        hw_task.cancel()
    vision_service.stop_camera()
    try:
        await task
    except asyncio.CancelledError:
        pass
    # Stop only the ROS bridge. A running simulation is deliberately left up: restarting the
    # GCS must not crash a flight, and the next GCS instance re-attaches to it.
    if not MOCK:
        await sim_provider.link.stop()
        await hw_provider.ros.stop()    # only the links: the drone keeps flying its mission
        hw_provider.radio.stop()


# ─── App Setup ───────────────────────────────────────────────

app = FastAPI(
    title="OffGrid GCS API",
    description="OffGrid GCS — Autonomous GPS-Denied Search & Rescue Ground Control Station",
    version="1.1.0",
    default_response_class=ORJSONResponse,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ─── System & Common Routes ──────────────────────────────────

@app.get("/api/health")
async def health() -> dict[str, Any]:
    return {"status": "ok", "timestamp": time.time(), "version": "1.1.0", "name": "OffGrid GCS"}


@app.get("/api/system/status")
async def system_status() -> dict[str, Any]:
    return {
        "hardware_connected": bool(hw_provider and hw_provider.link_status == "CONNECTED"),
        "simulation_running": sim_provider.get_state().get("sim_state") == "RUNNING",
        "sim_available": settings.SIM_AVAILABLE,
        "timestamp": time.time(),
    }


# ─── Hardware Routes (/api/hardware/*) ───────────────────────

def _hw_unavailable() -> JSONResponse:
    return JSONResponse(status_code=503, content={
        "connected": False, "status": "ERROR", "timestamp": time.time(),
        "error": "Hardware link unavailable in GCS_MOCK mode"})


def _hw_payload() -> dict[str, Any]:
    """What the Hardware dashboard shows: the simulation's telemetry shape plus the link and the
    onboard commander's pre-flight checks."""
    state = hw_provider.get_state()
    # Optional: only while the drone sends diagnostics, so without them the message is unchanged.
    extra = {"diag": state["diag"]} if state.get("diag") else {}
    return {
        **extra,
        "drone": state["drone"].model_dump(),
        "mission_state": state["mission_state"],
        "mission_timer": state["mission_timer"],
        "mission_phases": state.get("mission_phases"),
        "health": {k: v.model_dump() for k, v in state["health"].items()},
        "autonomy": state["autonomy"].model_dump(),
        "survivors": [s.model_dump() for s in state["survivors"]],
        "clearance": state.get("clearance"),
        "next_waypoint": state.get("next_waypoint"),
        "link": state["link"],
        "onboard": state["onboard"],
        "armed": state["armed"],
        "aborted": hw_provider.aborted,
    }


@app.get("/api/hardware/defaults")
async def get_hardware_defaults() -> dict[str, Any]:
    """CONNECT form defaults from nidar_config/config/hardware.yaml."""
    return hardware_defaults()


@app.get("/api/hardware")
@app.get("/api/hardware/status")
async def get_hardware_status() -> Any:
    if hw_provider is None:
        return _hw_unavailable()
    p = _hw_payload()
    p.update(connected=p["link"]["status"] == "CONNECTED", status=p["link"]["status"],
             timestamp=time.time())
    return p


@app.post("/api/hardware/connect")
async def connect_hardware(req: Optional[ConnectRequest] = None) -> Any:
    if hw_provider is None:
        return _hw_unavailable()
    res = await hw_provider.connect((req or ConnectRequest()).model_dump())
    if not res["ok"]:
        return JSONResponse(status_code=503, content={
            "connected": False, "status": "ERROR", "error": res["detail"], "timestamp": time.time()})
    return {"connected": True, "status": "CONNECTED", "message": res["detail"],
            "config": hw_provider.config, "timestamp": time.time()}


@app.post("/api/hardware/disconnect")
async def disconnect_hardware() -> Any:
    if hw_provider is None:
        return _hw_unavailable()
    await hw_provider.disconnect()
    return {"connected": False, "status": "DISCONNECTED",
            "message": "GCS link closed; the drone's onboard stack keeps running",
            "timestamp": time.time()}


@app.post("/api/hardware/wifi/disconnect")
async def disconnect_wifi() -> Any:
    """Close only the Wi-Fi ROS link (the radio link, if open, carries on)."""
    if hw_provider is None:
        return _hw_unavailable()
    await hw_provider.disconnect_ros()
    return {"connected": False, "status": "DISCONNECTED", "timestamp": time.time()}


@app.get("/api/hardware/radio/ports")
async def get_radio_ports() -> dict[str, Any]:
    """Serial ports on this machine (a USB telemetry radio)."""
    return {"ports": serial_ports(), "timestamp": time.time()}


@app.post("/api/hardware/radio/connect")
async def connect_radio(req: RadioRequest) -> Any:
    """Open the MAVLink link (telemetry radio, UDP or TCP), beside or instead of the Wi-Fi link."""
    if hw_provider is None:
        return _hw_unavailable()
    res = await hw_provider.connect_radio(req.model_dump())
    if not res["ok"]:
        return JSONResponse(status_code=503, content={
            "connected": False, "status": "ERROR", "error": res["detail"], "timestamp": time.time()})
    return {"connected": True, "status": "CONNECTED", "message": res["detail"],
            "timestamp": time.time()}


@app.post("/api/hardware/radio/disconnect")
async def disconnect_radio() -> Any:
    if hw_provider is None:
        return _hw_unavailable()
    await hw_provider.disconnect_radio()
    return {"connected": False, "status": "DISCONNECTED", "timestamp": time.time()}


@app.post("/api/hardware/command")
async def hardware_command(req: CommandRequest) -> Any:
    """TAKEOFF / ABORT / LAND to the onboard commander (nidar_hardware mission_commander.py)."""
    if hw_provider is None:
        return _hw_unavailable()
    res = await hw_provider.command(req.action)
    return {"action": req.action, "ok": res["ok"], "detail": res["detail"], "timestamp": time.time()}


# ─── Arena drafts (GPS-denied Plan view) ─────────────────────

class ArenaDraftRequest(BaseModel):
    name: str
    yaml: str
    overwrite: bool = False


def _draft_error(e: arena_drafts.DraftError) -> JSONResponse:
    return JSONResponse(status_code=e.status, content={"ok": False, "detail": e.detail})


@app.get("/api/arenas/drafts")
def get_arena_drafts() -> dict[str, Any]:
    return {"folder": str(arena_drafts.drafts_dir()), "drafts": arena_drafts.list_drafts()}


@app.get("/api/arenas/drafts/{name}")
def get_arena_draft(name: str) -> Any:
    try:
        return {"name": name, "yaml": arena_drafts.read_draft(name)}
    except arena_drafts.DraftError as e:
        return _draft_error(e)


@app.post("/api/arenas/drafts")
def post_arena_draft(req: ArenaDraftRequest) -> Any:
    """Saves to the custom_arenas folder only; never mission_config.yaml, never the drone."""
    try:
        path = arena_drafts.save_draft(req.name, req.yaml, req.overwrite)
    except arena_drafts.DraftError as e:
        return _draft_error(e)
    return {"ok": True, "name": req.name, "path": str(path)}


# ─── Simulation Routes (/api/simulation/*) ───────────────────

@app.get("/api/simulation")
@app.get("/api/simulation/status")
async def get_simulation_status() -> dict[str, Any]:
    state = sim_provider.get_state()
    return {
        "gazebo_connected": state.get("gazebo_connected", False),
        "px4_sitl_connected": state.get("px4_sitl_connected", False),
        "ros2_connected": state.get("ros2_connected", False),
        "sim_state": state.get("sim_state", "STOPPED"),
        "scenario": state.get("scenario", "scenario_01"),
        "timestamp": time.time(),
    }


@app.post("/api/simulation/control")
async def simulation_control(body: dict[str, Any]) -> dict[str, Any]:
    action = body.get("action", "")
    if MOCK:
        sim_provider.handle_sim_command(action, body)
        result: dict[str, Any] = {"ok": True}
    else:
        result = await sim_provider.handle_sim_command(action, body)
    return {"status": "OK" if result.get("ok") else "REJECTED", "action": action,
            "result": result, "sim_state": sim_provider.get_state().get("sim_state"),
            "timestamp": time.time()}


@app.get("/api/simulation/arena")
async def simulation_arena() -> dict[str, Any]:
    """Arena geometry the 3D view needs (bounds, entry door, launch pad, scenarios)."""
    if MOCK:
        return {"name": "mock", "bounds": {"x_min": -7.5, "x_max": 7.5, "y_min": -7.5, "y_max": 7.5},
                "entry": {"x": 0.0, "y": -7.2}, "launch_pad": {"x": 0.0, "y": -9.5},
                "scenarios": {"scenario_01": "mock"}}
    return sim_provider.arena_info


# ─── Mission Routes (/api/mission/*) ─────────────────────────

@app.get("/api/mission")
@app.get("/api/mission/status")
async def get_mission() -> dict[str, Any]:
    state = sim_provider.get_state()
    return {
        "state": state["mission_state"],
        "timer": state["mission_timer"],
        "phases": state.get("mission_phases"),
        "autonomy": state["autonomy"].model_dump(),
        "timestamp": time.time(),
    }


@app.post("/api/mission/abort")
async def abort_mission() -> dict[str, Any]:
    sim_provider.trigger_abort()
    return {"status": "ABORT_TRIGGERED", "timestamp": time.time()}


# ─── Survivors & Map Routes ──────────────────────────────────

@app.get("/api/survivors")
async def get_survivors() -> dict[str, Any]:
    state = sim_provider.get_state()
    return {
        "count": len(state["survivors"]),
        "survivors": [s.model_dump() for s in state["survivors"]],
        "timestamp": time.time(),
    }


@app.get("/api/map")
async def get_map() -> dict[str, Any]:
    if MOCK:
        return {
            "meta": {"width": 80, "height": 80, "resolution": 0.2, "originX": -8.0, "originY": -8.0},
            "data": sim_provider.get_map_data(),
            "timestamp": time.time(),
        }
    m = sim_provider.get_map()
    if m is None:
        return {"meta": None, "data": [], "timestamp": time.time() * 1000.0}
    return m


# ─── WebSocket Connection Manager ────────────────────────────

_MAP_HDR_STRUCT = struct.Struct("<4sIIfffd")


async def _ws_send_json(ws: WebSocket, data: Any) -> None:
    if orjson is not None:
        await ws.send_text(orjson.dumps(data).decode("utf-8"))
    else:
        await ws.send_json(data)


def encode_binary_map_frame(m: dict[str, Any]) -> bytes:
    """Pack an occupancy grid into a compact 32-byte NMAP header + Int8 cell bytes."""
    meta = m["meta"]
    w = int(meta["width"])
    h = int(meta["height"])
    expected = w * h
    if m.get("encoding") == "rle" and m.get("rle") is not None:
        rle = m["rle"]
        chunks = [
            bytes((int(rle[k]) & 0xFF,)) * int(rle[k + 1])
            for k in range(0, len(rle) - 1, 2)
        ]
        raw = b"".join(chunks)
    else:
        data = m.get("data") or []
        raw = bytes(int(v) & 0xFF for v in data)
    if len(raw) < expected:
        raw = raw + b"\xff" * (expected - len(raw))
    elif len(raw) > expected:
        raw = raw[:expected]
    header = _MAP_HDR_STRUCT.pack(
        b"NMAP",
        w,
        h,
        float(meta.get("resolution", 0.05)),
        float(meta.get("originX", 0.0)),
        float(meta.get("originY", 0.0)),
        float(m.get("timestamp") or time.time() * 1000.0),
    )
    return header + raw


class ConnectionManager:
    def __init__(self) -> None:
        self.active: dict[str, list[WebSocket]] = {
            "simulation": [],
            "hardware": [],
            "telemetry": [],
            "map": [],
            "camera": [],
            "events": [],
        }

    async def connect(self, ws: WebSocket, channel: str) -> None:
        await ws.accept()
        self.active.setdefault(channel, []).append(ws)

    def disconnect(self, ws: WebSocket, channel: str) -> None:
        ch = self.active.get(channel, [])
        if ws in ch:
            ch.remove(ws)

    async def broadcast(self, channel: str, data: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.active.get(channel, [])):
            try:
                await _ws_send_json(ws, data)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws, channel)


manager = ConnectionManager()


# ─── WebSocket Endpoints ─────────────────────────────────────

# Channels that only send on change (events, map) also send a small ping this often: a closed
# client is only noticed when a write fails, and without it a handler for a closed tab would
# loop until the next event (forever, after a reset) and block server shutdown.
WS_HEARTBEAT_S = 2.0

@app.websocket("/api/ws/simulation")
@app.websocket("/api/ws/telemetry")
async def ws_simulation(ws: WebSocket):
    await manager.connect(ws, "simulation")
    try:
        while True:
            state = sim_provider.get_state()
            await _ws_send_json(ws, {
                "type": "telemetry",
                "mode": "SIMULATION",
                "payload": {
                    "drone": state["drone"].model_dump(),
                    "mission_state": state["mission_state"],
                    "mission_timer": state["mission_timer"],
                    "mission_phases": state.get("mission_phases"),
                    "health": {k: v.model_dump() for k, v in state["health"].items()},
                    "autonomy": state["autonomy"].model_dump(),
                    "survivors": [s.model_dump() for s in state["survivors"]],
                    "clearance": state.get("clearance"),
                    "next_waypoint": state.get("next_waypoint"),
                    "sim": {
                        "state": state.get("sim_state", "STOPPED"),
                        "scenario": state.get("scenario"),
                        "gazeboConnected": state.get("gazebo_connected", False),
                        "px4SitlConnected": state.get("px4_sitl_connected", False),
                        "ros2Connected": state.get("ros2_connected", False),
                    },
                },
                "timestamp": time.time(),
            })
            await asyncio.sleep(0.1)  # 10 Hz: the bridge snapshots the stack at 10 Hz
    except WebSocketDisconnect:
        manager.disconnect(ws, "simulation")


@app.websocket("/api/ws/hardware")
async def ws_hardware(ws: WebSocket):
    await manager.connect(ws, "hardware")
    try:
        while True:
            if hw_provider is None:
                await _ws_send_json(ws, {"type": "status", "connected": False,
                                         "payload": {"status": "DISCONNECTED"}, "timestamp": time.time()})
                await asyncio.sleep(1.0)
                continue
            await _ws_send_json(ws, {"type": "telemetry", "mode": "HARDWARE", "payload": _hw_payload(),
                                     "timestamp": time.time()})
            await asyncio.sleep(0.1)  # 10 Hz: the bridge snapshots the stack at 10 Hz
    except WebSocketDisconnect:
        manager.disconnect(ws, "hardware")


@app.websocket("/api/ws/map")
async def ws_map(ws: WebSocket):
    await _ws_map(ws, sim_provider, MOCK)


@app.websocket("/api/ws/hardware/map")
async def ws_hardware_map(ws: WebSocket):
    await _ws_map(ws, hw_provider, False)


async def _ws_map(ws: WebSocket, provider: Any, mock: bool) -> None:
    await manager.connect(ws, "map")
    use_binary = ws.query_params.get("format") == "binary"
    try:
        last_sent = None
        last_write = time.time()
        while True:
            if mock:
                payload = {
                    "meta": {"width": 80, "height": 80, "resolution": 0.2, "originX": -8.0, "originY": -8.0},
                    "data": provider.get_map_data(),
                    "timestamp": time.time() * 1000.0,
                }
                if use_binary:
                    await ws.send_bytes(encode_binary_map_frame(payload))
                else:
                    await _ws_send_json(ws, {"type": "map", "payload": payload, "timestamp": time.time()})
                await asyncio.sleep(0.2)  # 5 Hz
                continue
            m = provider.get_map() if provider is not None else None
            stamp = None if m is None else m["timestamp"]
            if stamp != last_sent:
                # /map_2d is published at 2 Hz and forwarded at most at 1 Hz; send only changes.
                # A null payload tells the UI the run's map is gone (simulation reset).
                last_sent = stamp
                last_write = time.time()
                if use_binary and m is not None and m.get("meta"):
                    await ws.send_bytes(encode_binary_map_frame(m))
                else:
                    await _ws_send_json(ws, {"type": "map", "payload": m, "timestamp": time.time()})
            elif time.time() - last_write > WS_HEARTBEAT_S:
                last_write = time.time()
                await _ws_send_json(ws, {"type": "ping", "timestamp": time.time()})
            await asyncio.sleep(0.5)
    except WebSocketDisconnect:
        manager.disconnect(ws, "map")


@app.websocket("/api/ws/events")
async def ws_events(ws: WebSocket):
    await _ws_events(ws, sim_provider, MOCK)


@app.websocket("/api/ws/hardware/events")
async def ws_hardware_events(ws: WebSocket):
    await _ws_events(ws, hw_provider, False)


async def _ws_events(ws: WebSocket, provider: Any, mock: bool) -> None:
    await manager.connect(ws, "events")
    last_event_count = 0
    last_seq = 0
    last_write = time.time()
    try:
        while True:
            if not mock:
                # Sequence-numbered: a (re)connecting client gets the backlog once, oldest
                # first, then only new events.
                for evt in (provider.events_since(last_seq) if provider is not None else []):
                    last_seq = int(evt.id.split("-")[1])
                    last_write = time.time()
                    await _ws_send_json(ws, {"type": "event", "payload": evt.model_dump(),
                                             "timestamp": time.time()})
                if time.time() - last_write > WS_HEARTBEAT_S:
                    last_write = time.time()
                    await _ws_send_json(ws, {"type": "ping", "timestamp": time.time()})
                await asyncio.sleep(0.1)
                continue
            state = provider.get_state()
            events = state["events"]
            if len(events) != last_event_count:
                new_events = events[: len(events) - last_event_count]
                last_event_count = len(events)
                for evt in reversed(new_events):
                    await _ws_send_json(ws, {
                        "type": "event",
                        "payload": evt.model_dump(),
                        "timestamp": time.time(),
                    })
            await asyncio.sleep(0.1)
    except WebSocketDisconnect:
        manager.disconnect(ws, "events")


@app.websocket("/api/ws/camera")
async def ws_camera(ws: WebSocket):
    await manager.connect(ws, "camera")
    frame = 0
    try:
        while True:
            frame += 1
            # Prefer real detections from vision_service
            bboxes = [
                {
                    "x": d["normalized_box"][0],
                    "y": d["normalized_box"][1],
                    "w": d["normalized_box"][2],
                    "h": d["normalized_box"][3],
                    "label": f"Person #{i+1}",
                    "confidence": d["confidence"],
                }
                for i, d in enumerate(vision_service.latest_detections)
            ] if vision_service.latest_detections else sim_provider.get_bboxes()

            await _ws_send_json(ws, {
                "type": "camera",
                "payload": {
                    "connected": vision_service.receiving_frames,
                    "camera_source": "FC / Jetson",
                    "camera_status": vision_service.camera_status,
                    "receiving_frames": vision_service.receiving_frames,
                    "fps": round(vision_service.fps, 1),
                    "latency_ms": round(vision_service.latest_latency_ms, 1),
                    "stream_url": vision_service.stream_url,
                    "width": 640,
                    "height": 480,
                    "frame": frame,
                    "bounding_boxes": bboxes,
                    "model": vision_service.model_name,
                    "model_status": "RUNNING ON LAPTOP",
                },
                "timestamp": time.time(),
            })
            await asyncio.sleep(1 / 30)
    except WebSocketDisconnect:
        manager.disconnect(ws, "camera")


# ─── FC / Jetson Camera & Laptop Vision REST Endpoints ───────

@app.get("/api/camera/stream")
async def get_camera_stream():
    """Live MJPEG video stream from FC/Jetson with laptop-side YOLO26s annotations.

    While a simulation is running, this is the simulated drone camera instead, annotated with
    the onboard detector's boxes (nidar_perception)."""
    if not MOCK and sim_provider.camera_live():
        return StreamingResponse(sim_provider.mjpeg(),
                                 media_type="multipart/x-mixed-replace; boundary=frame")
    if hw_provider is not None and hw_provider.camera_live():
        # The real drone: the onboard JPEG stream, annotated with the onboard detector's boxes.
        return StreamingResponse(hw_provider.mjpeg(),
                                 media_type="multipart/x-mixed-replace; boundary=frame")
    if not vision_service.is_running or (not vision_service.receiving_frames and vision_service.latest_annotated_jpeg is None):
        return JSONResponse(
            status_code=503,
            content={
                "status": "OFFLINE",
                "camera_source": "FC / Jetson",
                "error": "FC CAMERA OFFLINE",
                "message": f"Waiting for FC/Jetson camera stream at {vision_service.stream_url}",
                "stream_url": vision_service.stream_url,
                "fc_host": vision_service.fc_host,
            },
        )
    return StreamingResponse(
        vision_service.generate_mjpeg_stream(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@app.get("/api/camera/status")
async def get_camera_status() -> dict[str, Any]:
    """Status metrics of the camera panel's source, plus which views it can switch between
    (simulation only: the drone camera or the fixed Gazebo top view)."""
    st = dict(await _camera_status_base())
    if not MOCK and sim_provider.link.connected:
        st["views"] = ["drone", "top"]
        st["camera_view"] = sim_provider.link.state.get("camera_view", "drone")
    else:
        st["views"] = ["drone"]
        st["camera_view"] = "drone"
    return st


@app.post("/api/camera/view")
async def set_camera_view(body: dict[str, Any]) -> dict[str, Any]:
    """Simulation only: switch the camera panel between the drone camera ("drone") and the fixed
    Gazebo overhead camera ("top"; spawned into the world the first time it is picked)."""
    view = str(body.get("view", "drone"))
    if view not in ("drone", "top"):
        return JSONResponse(status_code=400, content={"ok": False, "detail": "view must be drone or top"})
    if MOCK or not sim_provider.link.connected:
        return JSONResponse(status_code=409, content={"ok": False, "detail": "no simulation running"})
    return await sim_provider.link.command({"cmd": "camera_view", "view": view}, timeout=10.0)


async def _camera_status_base() -> dict[str, Any]:
    """Status metrics of the FC/Jetson camera link and Laptop YOLO model (or of the simulated
    camera and the onboard detector while a simulation is running)."""
    if not MOCK and sim_provider.camera_live():
        return sim_provider.camera_status()
    if hw_provider is not None and hw_provider.camera_live():
        return hw_provider.camera_status()
    return vision_service.get_status()


@app.post("/api/camera/config")
async def update_camera_config(body: dict[str, Any]) -> dict[str, Any]:
    """Update FC camera stream URL and host dynamically from GCS UI."""
    stream_url = body.get("stream_url")
    fc_host = body.get("fc_host")
    vision_service.update_config(stream_url=stream_url, fc_host=fc_host)
    return vision_service.get_status()


@app.post("/api/camera/control")
async def control_camera(body: dict[str, Any]) -> dict[str, Any]:
    """Control camera receiver connection."""
    action = body.get("action", "")
    if action in ("start", "reconnect"):
        url = body.get("stream_url")
        vision_service.stop_camera()
        vision_service.start_camera(url)
    elif action == "stop":
        vision_service.stop_camera()
    return vision_service.get_status()



# ─── PX4 Parameters & Vehicle Calibration Endpoints ──────────

import base64
import hashlib
import json as _json
import re as _re
from pathlib import Path as _Path

_PX4_PARAM_DEFINE_RE = _re.compile(
    r"PARAM_DEFINE_(INT32|FLOAT)\s*\(\s*([A-Z0-9_]+)\s*,\s*([^)]+?)\s*\)"
)
_PX4_CATALOG_CACHE: dict[str, Any] | None = None
_FW_UPLOAD_DIR = _Path(settings.BACKEND_DIR if hasattr(settings, "BACKEND_DIR") else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))) / "uploads" / "firmware"


def _parse_px4_params_file(path: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with open(path, "r", encoding="utf-8") as fh:
        for raw in fh:
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            parts = line.split()
            if len(parts) < 5:
                continue
            veh_id, comp_id, name, val_str, type_str = parts[:5]
            try:
                val: float | int = int(val_str) if int(type_str) == 6 and "." not in val_str else float(val_str)
                ptype = int(type_str)
            except ValueError:
                continue
            rows.append({
                "vehicle_id": int(veh_id),
                "component_id": int(comp_id),
                "name": name,
                "value": val,
                "type": ptype,
                "group": name.split("_", 1)[0] if "_" in name else "OTHER",
            })
    return rows


def _load_px4_catalog() -> dict[str, Any]:
    """Parse real PARAM_DEFINE_* entries from vendored PX4 source + overlay repo baseline file."""
    global _PX4_CATALOG_CACHE
    if _PX4_CATALOG_CACHE is not None:
        return _PX4_CATALOG_CACHE

    by_name: dict[str, dict[str, Any]] = {}
    px4_src = _Path(settings.NIDAR_ROOT) / "simulation" / "PX4-Autopilot-v1.14.3" / "src"
    if px4_src.is_dir():
        for p in px4_src.rglob("*_params.c"):
            try:
                txt = p.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            for typ, name, raw_val in _PX4_PARAM_DEFINE_RE.findall(txt):
                cleaned = raw_val.strip().rstrip("fF").replace("(", "").replace(")", "")
                ptype = 6 if typ == "INT32" else 9
                try:
                    val: int | float = int(cleaned, 0) if ptype == 6 else float(cleaned)
                except ValueError:
                    continue
                by_name[name] = {
                    "name": name,
                    "value": val,
                    "default_value": val,
                    "type": ptype,
                    "group": name.split("_", 1)[0] if "_" in name else "OTHER",
                    "source": "PX4_SOURCE",
                    "overridden": False,
                }

    params_path = os.path.join(settings.NIDAR_ROOT, "fc_params", "nidar_fc_load.params")
    override_count = 0
    if os.path.isfile(params_path):
        for row in _parse_px4_params_file(params_path):
            name = row["name"]
            existing = by_name.get(name)
            by_name[name] = {
                "name": name,
                "value": row["value"],
                "default_value": existing["default_value"] if existing else row["value"],
                "type": row["type"],
                "group": row["group"],
                "source": "REPO_OVERRIDE",
                "overridden": True,
            }
            override_count += 1

    items = sorted(by_name.values(), key=lambda x: x["name"])
    _PX4_CATALOG_CACHE = {
        "ok": True,
        "source_type": "PX4_SOURCE_PLUS_REPO_BASELINE",
        "source_file": "simulation/PX4-Autopilot-v1.14.3/src + fc_params/nidar_fc_load.params",
        "firmware": "PX4 v1.16.2 / v1.14.3 catalog",
        "count": len(items),
        "override_count": override_count,
        "params": items,
    }
    return _PX4_CATALOG_CACHE


@app.get("/api/px4/params/catalog")
async def get_px4_params_catalog() -> dict[str, Any]:
    """Return full real PX4 parameter catalog parsed from vendored PX4 source + repo overrides."""
    return _load_px4_catalog()


@app.get("/api/px4/ports")
async def get_px4_serial_ports() -> dict[str, Any]:
    """Return real USB / serial COM ports detected on this machine."""
    from app.services.hardware_service import serial_ports
    ports = serial_ports()
    return {"ok": True, "count": len(ports), "ports": ports}


@app.get("/api/px4/firmware/list")
async def list_staged_firmware() -> dict[str, Any]:
    """List uploaded firmware files staged locally for flashing."""
    items: list[dict[str, Any]] = []
    if _FW_UPLOAD_DIR.is_dir():
        for p in sorted(_FW_UPLOAD_DIR.iterdir(), key=lambda f: f.stat().st_mtime, reverse=True):
            if not p.is_file() or p.suffix.lower() not in (".px4", ".apj", ".bin"):
                continue
            raw = p.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()[:16]
            meta: dict[str, Any] = {}
            if p.suffix.lower() in (".px4", ".apj"):
                try:
                    parsed = _json.loads(raw.decode("utf-8", errors="ignore"))
                    meta = {
                        "board_id": parsed.get("board_id"),
                        "summary": parsed.get("summary") or parsed.get("description"),
                        "image_size": parsed.get("image_size"),
                        "git_identity": parsed.get("git_identity"),
                    }
                except Exception:
                    pass
            items.append({
                "name": p.name,
                "size_bytes": len(raw),
                "sha256_short": sha,
                **meta,
            })
    return {"ok": True, "count": len(items), "files": items}


@app.post("/api/px4/firmware/upload")
async def upload_px4_firmware(body: dict[str, Any]) -> Any:
    """Upload and validate a real .px4 / .apj / .bin firmware image (base64 JSON payload)."""
    name = os.path.basename(str(body.get("name", "")).strip())
    data_b64 = str(body.get("data_b64", "")).strip()
    if not name or _Path(name).suffix.lower() not in (".px4", ".apj", ".bin"):
        return JSONResponse(status_code=400, content={"ok": False, "detail": "File must be .px4, .apj, or .bin."})
    if not data_b64:
        return JSONResponse(status_code=400, content={"ok": False, "detail": "Empty firmware payload."})
    try:
        raw = base64.b64decode(data_b64, validate=True)
    except Exception:
        return JSONResponse(status_code=400, content={"ok": False, "detail": "Invalid base64 firmware data."})
    if len(raw) == 0 or len(raw) > 25 * 1024 * 1024:
        return JSONResponse(status_code=400, content={"ok": False, "detail": "Firmware size must be between 1 byte and 25 MB."})

    _FW_UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    dest = _FW_UPLOAD_DIR / name
    dest.write_bytes(raw)
    sha = hashlib.sha256(raw).hexdigest()[:16]

    meta: dict[str, Any] = {}
    if dest.suffix.lower() in (".px4", ".apj"):
        try:
            parsed = _json.loads(raw.decode("utf-8", errors="ignore"))
            meta = {
                "board_id": parsed.get("board_id"),
                "summary": parsed.get("summary") or parsed.get("description"),
                "image_size": parsed.get("image_size"),
                "git_identity": parsed.get("git_identity"),
            }
        except Exception:
            pass

    return {
        "ok": True,
        "name": name,
        "size_bytes": len(raw),
        "sha256_short": sha,
        **meta,
        "detail": f"Staged {name} ({len(raw) // 1024} KB, SHA-256 {sha}).",
    }


@app.get("/api/px4/params/file")
async def get_px4_params_file() -> Any:
    """Return the real repo PX4 baseline parameter file (fc_params/nidar_fc_load.params)."""
    params_path = os.path.join(settings.NIDAR_ROOT, "fc_params", "nidar_fc_load.params")
    if not os.path.isfile(params_path):
        return JSONResponse(
            status_code=404,
            content={"ok": False, "source": "SOURCE_UNAVAILABLE", "detail": f"File not found: {params_path}"},
        )
    params = _parse_px4_params_file(params_path)
    return {
        "ok": True,
        "source_type": "REPO_BASELINE_FILE",
        "source_file": "fc_params/nidar_fc_load.params",
        "firmware": "PX4 v1.16.2",
        "count": len(params),
        "params": params,
    }


@app.get("/api/px4/params/live")
async def get_px4_params_live() -> dict[str, Any]:
    """Return real MAVLink parameters received from PX4 over RadioLink."""
    radio = hw_provider.radio if hw_provider is not None else None
    if radio is None or not radio.connected:
        return {
            "ok": True,
            "connected": False,
            "expected_count": 0,
            "received_count": 0,
            "updated_at": 0.0,
            "params": [],
        }
    items = sorted(radio.params.values(), key=lambda p: p["name"])
    return {
        "ok": True,
        "connected": True,
        "expected_count": radio.param_count,
        "received_count": len(items),
        "updated_at": radio.param_updated_at,
        "params": [
            {
                **p,
                "group": p["name"].split("_", 1)[0] if "_" in p["name"] else "OTHER",
            }
            for p in items
        ],
    }


@app.post("/api/px4/params/refresh")
async def refresh_px4_params() -> Any:
    """Request full parameter list (PARAM_REQUEST_LIST) from connected PX4 FC."""
    radio = hw_provider.radio if hw_provider is not None else None
    if radio is None or not radio.connected:
        return JSONResponse(
            status_code=409,
            content={"ok": False, "detail": "No active MAVLink vehicle link. Connect SiK Radio / UDP first."},
        )
    ok, detail = await asyncio.get_running_loop().run_in_executor(None, radio.request_params)
    return JSONResponse(status_code=200 if ok else 409, content={"ok": ok, "detail": detail})


@app.post("/api/px4/params/set")
async def set_px4_param(body: dict[str, Any]) -> Any:
    """Write a single parameter (PARAM_SET) to connected PX4 FC."""
    name = str(body.get("name", "")).strip()
    if not name or len(name) > 16:
        return JSONResponse(status_code=400, content={"ok": False, "detail": "Parameter name must be 1..16 chars."})
    try:
        value = float(body["value"])
        param_type = int(body.get("type", 9))
    except (KeyError, TypeError, ValueError):
        return JSONResponse(status_code=400, content={"ok": False, "detail": "Numeric 'value' is required."})
    radio = hw_provider.radio if hw_provider is not None else None
    if radio is None or not radio.connected:
        return JSONResponse(
            status_code=409,
            content={"ok": False, "detail": "No active MAVLink vehicle link. Parameter write blocked."},
        )
    ok, detail = await asyncio.get_running_loop().run_in_executor(
        None, lambda: radio.set_param(name, value, param_type)
    )
    return JSONResponse(status_code=200 if ok else 504, content={"ok": ok, "detail": detail})


@app.post("/api/px4/calibrate")
async def trigger_px4_calibration(body: dict[str, Any]) -> Any:
    """Trigger PX4 MAV_CMD_PREFLIGHT_CALIBRATION on connected disarmed FC."""
    sensor = str(body.get("sensor", "")).strip().lower()
    if sensor not in ("gyro", "mag", "baro", "accel", "level", "airspeed"):
        return JSONResponse(
            status_code=400,
            content={"ok": False, "detail": f"Unsupported sensor '{sensor}'."},
        )
    radio = hw_provider.radio if hw_provider is not None else None
    if radio is None or not radio.connected:
        return JSONResponse(
            status_code=409,
            content={"ok": False, "detail": "No active MAVLink vehicle link. Connect FC to calibrate."},
        )
    ok, detail = await asyncio.get_running_loop().run_in_executor(None, lambda: radio.calibrate(sensor))
    return JSONResponse(status_code=200 if ok else 409, content={"ok": ok, "detail": detail})


# ─── GPS Status & Offline Tile Cache Proxy Endpoints ────────

@app.get("/api/gps/status")
async def get_gps_status() -> dict[str, Any]:
    """Return real MAVLink GPS fix metadata when connected (never synthetic)."""
    radio = hw_provider.radio if hw_provider is not None else None
    gps = radio.state.get("gps") if radio is not None and radio.connected else None
    if not gps:
        return {
            "ok": True,
            "connected": False,
            "fix_type": 0,
            "sats": 0,
            "hdop": None,
            "lat": None,
            "lon": None,
            "alt_msl": None,
            "alt_agl": None,
            "home_lat": None,
            "home_lon": None,
        }
    return {"ok": True, "connected": True, **gps}


@app.get("/api/tiles/stats")
async def get_tile_cache_stats() -> dict[str, Any]:
    from app.services.tile_cache import tile_cache_stats
    return {"ok": True, **tile_cache_stats()}


@app.get("/api/tiles/{layer}/{z}/{x}/{y}")
async def serve_cached_tile(layer: str, z: int, x: int, y: int) -> Any:
    """Serve cached satellite / street / dark / AWS Terrarium DEM terrain tiles."""
    from fastapi.responses import Response
    from app.services.tile_cache import fetch_cached_tile

    data, media_type, from_cache = await asyncio.get_running_loop().run_in_executor(
        None, lambda: fetch_cached_tile(layer, z, x, y)
    )
    if data is None:
        return JSONResponse(status_code=503, content={"ok": False, "detail": "Tile unavailable offline."})
    return Response(
        content=data,
        media_type=media_type,
        headers={
            "X-Tile-Cache": "HIT" if from_cache else "MISS",
            "Cache-Control": "public, max-age=604800",
        },
    )


# ─── Web UI (built frontend) ─────────────────────────────────
# scripts/setup_gcs.sh builds the React app into frontend/dist; serving it from here means one
# process and one port (http://localhost:8000) for the whole GCS. Registered last so every /api
# route above wins; unknown paths fall back to index.html for the client-side router.

if os.path.isdir(settings.FRONTEND_DIST):
    _DIST = os.path.realpath(settings.FRONTEND_DIST)

    @app.get("/{full_path:path}", include_in_schema=False)
    async def web_ui(full_path: str):
        if full_path.startswith("api/"):
            return JSONResponse(status_code=404, content={"detail": "Not Found"})
        candidate = os.path.realpath(os.path.join(_DIST, full_path))
        if full_path and candidate.startswith(_DIST + os.sep) and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(_DIST, "index.html"))
