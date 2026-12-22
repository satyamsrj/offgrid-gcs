<a name="readme-top"></a>

<p align="center">
  <a href="https://github.com/satyamsrj/offgrid-gcs"><img src="./assets/media/intro.gif" alt="OffGrid GCS 3D Drone Intro Sequence" width="100%"></a>
</p>

<h1 align="center">OffGrid GCS</h1>

<p align="center">
  <b>PX4-Based Ground Control Station for GPS-Denied, GPS-Enabled &amp; Simulated Autonomous Flight</b><br />
  Cross-platform Electron + React + FastAPI desktop &amp; web GCS with isolated <code>GPS-Denied</code> 3D LiDAR view (with 2D SLAM toggle), lazy-loaded <code>GPS-Enabled</code> MapLibre 3D Satellite + Terrain, interactive 3D Simulation Arena, <code>841</code> real PX4 parameters, firmware upload, and a unified <code>nsh&gt;</code> MAVLink console.
</p>

<p align="center">
  <a href="#quickstart--installation">
    <img src="https://img.shields.io/badge/PX4-v1.16.2%20%7C%20v1.14.3-66FCF1?style=flat&labelColor=1F2833" alt="PX4 Firmware">
  </a> |
  <a href="https://github.com/satyamsrj/offgrid-gcs/issues" target="_blank">
    <img src="https://img.shields.io/github/issues/satyamsrj/offgrid-gcs?style=flat&logo=github" alt="GitHub Issues">
  </a> |
  <a href="#quickstart--installation">
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-45A29E?style=flat&labelColor=1F2833" alt="Platform">
  </a> |
  <a href="#operating-modes">
    <img src="https://img.shields.io/badge/Telemetry-Zero%20Synthetic%20Default-2ea44f?style=flat" alt="Zero Synthetic Default">
  </a> |
  <a href="#quickstart--installation">
    Quickstart
  </a>
</p>

Switch cleanly between **indoor GPS-denied 3D LiDAR / SLAM** (`0` external map requests, air-gapped), **outdoor GPS-enabled 3D Satellite + Terrain** (MapLibre GL JS + Three.js with mission planning, survey grids, geofence &amp; QGC `.plan` export), and **3D Simulation Arena** (`Test Flight` quadcopter with interior maze walls)—with instant **Dark (`Black + White + Orange`)** and **Light (`Teal + White + Charcoal`)** themes toggled via the **Moon / Sun** icon in **Settings**.

<details open>
<summary><kbd>View Full-Width Live Feature GIFs</kbd></summary>

<br />

### GPS-Denied — 2D SLAM Floorplan ↔ Live 3D LiDAR View (`Orbit` / `Chase` / `Top`)
<p align="center">
  <img src="./assets/media/lidar_3d.gif" alt="GPS-Denied 2D Map to 3D LiDAR Toggle" width="100%">
</p>

### 3D Simulation Arena (`Test Flight` Drone + Interior Maze Walls)
<p align="center">
  <img src="./assets/media/sim_arena.gif" alt="Simulation 3D Arena Test Flight" width="100%">
</p>

### Vehicle Setup — PX4 Firmware Upload, Sensors, Actuators, ESCs &amp; Geofence
<p align="center">
  <img src="./assets/media/setup_firmware.gif" alt="Vehicle Setup Walkthrough" width="100%">
</p>

### PX4 Parameters Editor (`841` Real Params + Live Search &amp; Import/Export)
<p align="center">
  <img src="./assets/media/params_841.gif" alt="PX4 841 Real Parameters Editor" width="100%">
</p>

### Analyze — Telemetry Plots &amp; Unified `nsh>` MAVLink Console
<p align="center">
  <img src="./assets/media/analyze_nsh.gif" alt="Analyze Telemetry and Unified nsh Console" width="100%">
</p>

### Settings — 3 Isolated Modes (`GPS-Denied`, `GPS-Enabled`, `Simulation`)
<p align="center">
  <img src="./assets/media/settings_profiles.gif" alt="Settings 3 Isolated Modes" width="100%">
</p>

</details>

---

### Project Overview

**OffGrid GCS** is a standalone Ground Control Station built for autonomous indoor and outdoor PX4 drones. It pairs a **TypeScript / React / Electron** cockpit with a **Python / FastAPI** telemetry backend (`orjson` + binary `NMAP` WebSocket map frames) without bundling heavy ROS Noetic or Gazebo installs into the desktop shell.

When running in **GPS-Denied** mode, zero WebGL map code or external tile traffic is loaded (`React.lazy()` code-splitting). Switching to **GPS-Enabled** dynamically loads the **MapLibre GL JS + Three.js 3D Satellite + Terrain** viewport backed by a local disk-cached tile proxy (`/api/tiles/{layer}/{z}/{x}/{y}`) so viewed flight areas keep working offline in the field.

---

## Core Features of OffGrid GCS

- [Dual Dark / Light Theme System](./catkin_ws/src/nidar_gcs/frontend/src/hooks/useTheme.ts) — Instant **Sun / Moon** toggle inside **Settings** switching all views (`Fly`, `Plan`, `Setup`, `Params`, `Analyze`, `Settings`, and `Lidar3DView`) between **Dark (`#0A0A0A` / `#FFFFFF` / `#F97316`)** and **Light (`#F5F7F7` / `#262A2D` / `#0D9488`)**.
- [3D WebGL Obstacle &amp; Nature Intro Splash](./catkin_ws/src/nidar_gcs/desktop/splash.html) — Self-contained offline Three.js chase-cam intro in the **Black + White + Orange** dark theme flying around orange-edged translucent obstacles, pine trees, rocks, grass, and flowers before orbiting to top-down `OFFGRID GCS` reveal with a flashing 3-mode badge.
- [GPS-Denied 2D SLAM ↔ 3D LiDAR View](./catkin_ws/src/nidar_gcs/frontend/src/components/map/Lidar3DView.tsx) — Default 2D `OccupancyGridMap` (`/map_2d`) with a lazy-loaded Three.js `3D LiDAR` voxel/point-cloud view (`Orbit`, `Chase`, `Top` cameras, spinning drone rotors, altitude drop-line, and trail).
- [QGC-Aligned 6-Tab Cockpit](./catkin_ws/src/nidar_gcs/frontend/src/components/cockpit/TopBar.tsx) — Frameless 44 px window with **`Fly` → `Plan` → `Setup` → `Params` → `Analyze` → `Settings`** sequence, clickable `OFFGRID GCS` home logo, flight status pill, and `SlideToConfirm` safety guards.
- [Strict Dual-Mode Architecture](./catkin_ws/src/nidar_gcs/frontend/src/modes/) — Dedicated [`modes/gps_denied/`](./catkin_ws/src/nidar_gcs/frontend/src/modes/gps_denied/index.ts) and [`modes/gps_enabled/`](./catkin_ws/src/nidar_gcs/frontend/src/modes/gps_enabled/index.ts) modules isolating indoor SLAM features (e.g., Wall Clearance) from outdoor GNSS features.
- [Lazy-Loaded 3D Satellite + Terrain Map](./catkin_ws/src/nidar_gcs/frontend/src/components/Map3D/Map3DViewport.tsx) — MapLibre GL JS + Three.js 6-DOF quadcopter overlay, **`Sat 3D` / `Street` / `Dark`** layers, **`Orbit` / `Chase` / `Top`** camera modes, browser geolocation + manual `lat, lon` jump, and offline tile caching.
- [Interactive 3D Simulation Arena](./catkin_ws/src/nidar_gcs/frontend/src/components/simulation/Sim3DView.tsx) — 15×15 m indoor arena with 2.2 m perimeter and interior maze walls, natural drag-orbit, scroll-zoom, altitude drop-line, and built-in **`Test Flight`** loop (`[SIM TEST]`).
- [Full PX4 Vehicle Setup &amp; Calibration](./catkin_ws/src/nidar_gcs/frontend/src/components/cockpit/SetupView.tsx) — **Summary**, **Firmware** (`.px4`/`.apj`/`.bin` upload, SHA-256 verification, real USB/COM port scan), **Sensors** (`MAV_CMD_PREFLIGHT_CALIBRATION`), **Actuators** (M1–M4), **ESCs**, **Geofence**, **Radio / RC**, **Flight Modes**, **Power**, **Safety**, and **Airframe**.
- [841 Real PX4 Parameters Editor](./catkin_ws/src/nidar_gcs/frontend/src/components/cockpit/ParamsView.tsx) — Parses real `PARAM_DEFINE_*` definitions from vendored PX4 source + overlays all `41` team overrides from [`fc_params/nidar_fc_load.params`](./fc_params/nidar_fc_load.params), supporting per-profile edits, **Add / Override**, **Import `.params`**, **Export `.params`**, and live MAVLink `PARAM_SET`.
- [Unified PX4 `nsh>` MAVLink Console](./catkin_ws/src/nidar_gcs/frontend/src/components/cockpit/Px4Terminal.tsx) — Single-block terminal in **Analyze** supporting `help`, `ver all`, `status`, `commander status`, `ekf2 status`, `mavlink status`, `sensors status`, `dmesg`, `param show`, `param get`, `param set`, `cal`, and `clear`.
- [Offline Tile Cache Proxy](./catkin_ws/src/nidar_gcs/backend/app/services/tile_cache.py) — Caches satellite, street, dark, and AWS Terrarium RGB DEM terrain tiles locally under `backend/cache/tiles/` (`X-Tile-Cache: HIT / MISS`).

---

<a name="operating-modes"></a>
### Operating Modes

Switch modes inside **Settings → Environment** and click **`Update Environment`** to cleanly reload the active stack, map, setup sections, and parameters:

| Mode | Map Viewport | External Network | Wall Clearance | Primary Use Case |
| :--- | :--- | :---: | :---: | :--- |
| **`GPS-Denied`** | **3D LiDAR View** (default, with `2D Map` toggle) | None (`0` requests) | Shown | Indoor VIO / FAST-LIO2 3D LiDAR flight |
| **`GPS-Enabled`** | Lazy **MapLibre 3D Satellite + Terrain** | Tile cache proxy | Hidden | Outdoor GNSS flight &amp; mission planning |
| **`Simulation`** | **3D Simulation Arena** (`Test Flight` drone) | None | Shown | Indoor maze preview &amp; PX4 SITL testing |

---

### Repository Architecture

- [`catkin_ws/src/nidar_gcs/`](./catkin_ws/src/nidar_gcs): Primary GCS source — React/Vite/Tailwind `frontend/`, FastAPI/MAVLink `backend/`, and Electron `desktop/` shell.
- [`application/`](./application): Standalone packaged desktop application bundle (Windows `OffGrid GCS.exe` + Linux `AppImage`/`deb`) synced with `frontend/dist/`, `backend/`, and `desktop/`.
- [`fc_params/`](./fc_params): Physical flight controller baseline parameters ([`nidar_fc_load.params`](./fc_params/nidar_fc_load.params)).
- [`assets/media/`](./assets/media): Real recorded intro GIF, simulation GIF, cockpit tour GIF, and high-res screenshots used by this README.
- [`simulation/`](./simulation): Vendored PX4 Autopilot v1.14.3 tree (source of the `841` real parameter definitions) and PX4 v1.16.2 overlay.
- [`run.py`](./run.py) / [`run.sh`](./run.sh): Cross-platform master runner for simulation, web GCS, and hardware checks.

---

<a name="quickstart--installation"></a>
## Quickstart &amp; Installation

### 1. Clone the repository

```bash
git clone https://github.com/satyamsrj/offgrid-gcs.git
cd offgrid-gcs
```

### 2. Run as a Desktop App (Windows)

```powershell
# Run the prebuilt packaged executable:
.\application\dist\win-unpacked\"OffGrid GCS.exe"

# Or run from source in Electron:
cd application\desktop
npm install
npm run dev

# Rebuild Windows installer / unpacked app:
npm run dist:win
```

### 3. Run as a Desktop App (Linux — Ubuntu 20.04 / 22.04)

```bash
cd application/desktop
npm install
npm run dev

# Build AppImage & .deb:
npm run dist:linux
```

### 4. Run as a Local Web Server (`http://127.0.0.1:8000`)

```bash
python catkin_ws/src/nidar_gcs/backend/run.py --host 127.0.0.1 --port 8000
```

### 5. Run Backend Tests &amp; Frontend Build

```bash
# Backend unit tests (35 tests)
python -m unittest discover -s catkin_ws/src/nidar_gcs/backend/tests -v

# Frontend TypeScript check + production build
cd catkin_ws/src/nidar_gcs/frontend
npm install
npm run build
```

---

### Verification Snapshot

| Check | Result |
| :--- | :---: |
| Backend unit tests (`unittest discover`) | **`35 tests OK`** |
| Frontend build (`tsc -b && vite build`) | **`0` errors** (`Map3DViewport` lazy-split chunk) |
| Real PX4 parameter catalog (`/api/px4/params/catalog`) | **`841` params (`41` repo overrides)** |
| Offline tile cache proxy (`/api/tiles/satellite/2/2/1`) | **`MISS` → `HIT` verified** |
| Windows desktop package (`electron-builder --win`) | **Packaged under `application/dist/`** |

---

## Authors &amp; Contributors

- **Satyam Saroj** — [`github.com/satyamsrj`](https://github.com/satyamsrj)

<p align="center">
  <a href="https://github.com/satyamsrj/offgrid-gcs/graphs/contributors">
    <img src="https://contrib.rocks/image?repo=satyamsrj/offgrid-gcs" alt="OffGrid GCS Contributors" />
  </a>
</p>

<div align="right">

[![][back-to-top]](#readme-top)

</div>

---

Copyright © 2026 [Satyam Saroj](https://github.com/satyamsrj).

<!-- LINK GROUP -->

[back-to-top]: https://img.shields.io/badge/-BACK_TO_TOP-222628?style=flat-square
