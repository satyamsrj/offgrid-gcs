# OffGrid GCS — Agent Map & Rules (`offgridgcsnew`)

Clean, decoupled layout (`gcs/` outside `catkin_ws/`, ROS packages grouped under `nidar/`, `sim/`, `third_party/`, docs under `docs/`, desktop bundle generated into `build/desktop/` via `scripts/build_desktop.py`).

Read `docs/context/working_rules.md` and `docs/TASK_STATUS.md` before changing flight or onboard code.
GPS-denied work: phases and status in `docs/plans/gps_denied_phase_plan.xlsx`, tests (simulation, hands-on, flight) in
`docs/plans/gps_denied_test_plan.md`, background in `docs/plans/gps_denied_gcs_plan_2026-12-23.md`.

## Directory Ownership

| Path | Owns |
|---|---|
| `gcs/frontend/src/pages/Cockpit/` | Top-level cockpit shell & profile routing |
| `gcs/frontend/src/views/` | `FlyView`, `PlanView`, `GpsPlanView`, `SetupView`, `ParamsView`, `AnalyzeView`, `SettingsView` |
| `gcs/frontend/src/components/chrome/` | `TopBar`, `LeftRail`, `RightHudPanel`, `CameraPipCard`, `Px4Terminal` |
| `gcs/frontend/src/components/maps/` | `OccupancyGridMap` (2D), `Lidar3DView` (3D), `Map3DViewport` (GPS), `Sim3DView` (sim) |
| `gcs/frontend/src/components/modals/` | `ConnectDroneModal` |
| `gcs/frontend/src/components/shared/` | `SlideToConfirm`, `WallClearancePanel`, `ResizeDivider`, `AttitudeHUD`, `TelemetryCharts`, `EventTimeline` |
| `gcs/frontend/src/config/` | `cockpitTypes.ts` |
| `gcs/backend/app/` | FastAPI backend (`main.py`, `core/config.py`, `models/`, `services/`) |
| `gcs/bridge/gcs_ros_bridge.py` | ROS1 ↔ JSON-line child bridge (runs on laptop) |
| `gcs/desktop/` | Electron shell (`main.js`, `preload.js`, `splash.html`, `package.json`) |
| `catkin_ws/src/nidar/nidar_config/` | Source YAMLs (`mission_config.yaml`, `arena_grid.yaml`, `hardware.yaml`) + generators |
| `catkin_ws/src/nidar/nidar_hardware/` | Jetson drivers, `mission_commander.py`, `mavros_pluginlists_hw.yaml`, systemd |
| `catkin_ws/src/nidar/nidar_mission_bt/` | Active mission BT (`mission_bt_node.py`, `behaviours.py`, `cache.py`, `params.py`) |
| `catkin_ws/src/nidar/nidar_safety/` | `flight_envelope_guard.py`, `clearance.py` |
| `catkin_ws/src/nidar/nidar_platform/` | `relay_odometry.py` (`VisionGate`, `CutHeight`) |
| `catkin_ws/src/nidar/nidar_slam/` | `flow_velocity.py`, FAST-LIO overlays |
| `catkin_ws/src/nidar/nidar_map2d/` | `lidar_map_2d.py` (default `map_source:=lidar`), `map_2d_slicer.py` |
| `catkin_ws/src/nidar/nidar_perception/` | Survivor detector (leave camera stack untouched unless asked) |
| `catkin_ws/src/nidar/nidar_bringup/` | Launch orchestration (`hw_bringup.sh`, `test_takeoff.sh`, `mission_only.launch`) |
| `catkin_ws/src/sim/` | Sim-only ROS packages (`nidar_sim`, `nidar_livox_sim`, `velodyne_simulator`) |
| `catkin_ws/src/third_party/` | Upstream C++ forks (`FAST_LIO`, `ikd-Tree`, `livox_ros_driver2`, `fuel`) |
| `scripts/build_desktop.py` | Assembles Electron bundle into `build/desktop/` (replaces old `application/` mirror) |
| `docs/` | `context/`, `plans/`, `patches/` (rollback diffs), `TASK_STATUS.md` |
| `fc_params/nidar_fc_load.params` | Active FC load file (excludes user-owned failsafe/RC/radio/geofence/lens/hover params) |

## Key Entry Points

- **WebSocket & binary map (`NMAP`):** `gcs/backend/app/main.py` (`encode_binary_map_frame`, `/api/ws/hardware`, `/api/ws/hardware/map`, `/api/ws/map`)
- **Hardware link & MAVLink radio:** `gcs/backend/app/services/{hardware_service,radio_link,ros_link}.py`
- **Frontend WS & stores:** `gcs/frontend/src/hooks/{useHardwareBackend,useSimulationBackend}.ts`, `store/index.ts`, `types/index.ts`
- **Onboard status / pre-arm:** `catkin_ws/src/nidar/nidar_hardware/scripts/mission_commander.py`, `catkin_ws/src/nidar/nidar_mission_bt/scripts/mission_bt_node.py`

## Build & Test Commands

```powershell
# Frontend typecheck + build
Push-Location gcs/frontend; npm run build; Pop-Location

# Assemble desktop bundle into build/desktop/ (no committed duplicate mirror)
python scripts/build_desktop.py

# Backend unit tests
python -m pytest gcs/backend/tests/

# Onboard pure-Python tests (Windows subset)
python -m pytest catkin_ws/src/nidar/nidar_hardware/test/test_hw_nodes.py
```

Linux/Docker suites (`rospy` / `py_trees==2.2.3`): `catkin_ws/src/nidar/nidar_{safety,mission_bt,slam,map2d}/test/`.

## Hard Constraints

1. **Profile isolation:** `gps_denied` and `gps_enabled` both map to `source === 'hardware'`. Gate UI changes on `profile === 'gps_denied'`; backend/bridge changes are optional additive fields only.
2. **Shared onboard code:** `mission_commander.py`, `nidar_mission_bt`, and `flight_envelope_guard.py` also run in simulation (`HW_COMMANDER=1`). Gate onboard changes behind a config switch defaulting to current behavior.
3. **Zero synthetic data:** Missing/stale data displays `--` or `UNAVAILABLE`; never invent values.
4. **No unapproved commits/pushes**, **no FC param changes**, **no Jetson edits**, and **no camera work**.
5. **Config generators:** edit `mission_config.yaml` / `hardware.yaml`, then run `apply_mission_config.py` / `apply_hardware_config.py`; never hand-edit generated files.
6. **Models: plan only, never paid.** Use only models included in the user's Claude plan, for the main session and every agent. Never use a model or feature that is outside the plan or costs credits / money (usage credits, fast mode, paid API keys, pay-per-use services). If the plan limit is reached, stop and wait. (User's strict rule, 23 Dec 2026; it overrides any "delegate to model X" advice elsewhere.)
7. **Rollback patches** stay in `docs/patches/` (hidden in `.antigravityignore`).
