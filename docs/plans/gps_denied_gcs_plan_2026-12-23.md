# GPS-denied GCS: staged plan with a test gate per stage (23 Dec 2026)

Status: **built on Windows 23 Dec 2026, not yet simulated or flown.** Base commit `b1c79381`. Status per task:
`gps_denied_phase_plan.xlsx`. Tests to run next: `gps_denied_test_plan.md`.
It replaces the earlier draft ("OffGrid GCS - GPS-Denied Mode Implementation Plan"); section 2 lists
what the draft got wrong when checked against the code.

## 1. Scope rules

1. Only the `gps_denied` profile and its onboard stack change. `gps_enabled` and `simulation` stay as they are.
2. `gps_denied` and `gps_enabled` both map to `source === 'hardware'`, and the backend and bridge only know
   "hardware". So UI changes are gated on `profile === 'gps_denied'`, and backend / bridge changes are
   optional extra fields only.
3. The mission commander, mission tree and guard are also run by the simulation (`test_takeoff.sh`,
   `HW_COMMANDER=1`). Every onboard change needs a config switch whose default is today's behaviour.
4. Missing data shows `--` or `UNAVAILABLE`. Never a made-up value.
5. No FC parameter changes. No Jetson changes without a go-ahead. No camera work (working rule 8).
6. The two GCS copies (`catkin_ws/src/nidar_gcs`, `application/`) stay identical. They match today.

## 2. What the check found

### 2.1 Controls that say something they do not do (fix first)

| Control on hardware | What the operator is told | What happens | Where |
|---|---|---|---|
| **Hold** | "Position Hold requested: onboard commander maintains local VIO hover." | **Nothing is sent** | `LeftRail.tsx:170` |
| **RTO** | "RETURN TO ORIGIN", "brake/return/land sequence" | Sends `abort`: lands where it is | `LeftRail.tsx:142-147` |
| **Arm / Check** | Slide "ARM & TAKEOFF MISSION" | Shows a notice only | `TopBar.tsx:268-274` |
| **Disarm / Unlink** | Reads as disarm | Only closes the link; the drone keeps running | `TopBar.tsx` (`onDisconnectHw`) |
| Mode menu: Position Hold, Offboard, Manual | Reads as a mode switch | Shows a notice only | `TopBar.tsx:371-394` |
| Plan waypoints | Reads as a mission | Never sent: only takeoff / land / abort exist | `Cockpit/index.tsx:178` |

A false Hold is the most serious: an operator who presses it will believe the drone has stopped.

### 2.2 Corrections to the draft

| Draft said | What the code shows | Effect on the plan |
|---|---|---|
| Hold = commander publishes `/mission/hold` | Nothing subscribes to `/mission/hold`. The tree's only operator input is `/mission/abort` | Would have been a second false Hold. The work is in the mission tree |
| RTO needs a new free-space graph | The tree already has a `ReturnHome` branch (breadcrumbs, FUEL route home, align, land), started by clock, budget, plateau etc. (`behaviours.py` `ReturnRequired`) | Add one trigger: "operator return" |
| Slow drift is undetected | The tree has a drift monitor and publishes `drift_est`, `lio_flow_err`, `slip_err`, `relocalising`, `return_reason`, `safety_reason` on `/mission/bt_status`. The GCS uses none of it | Cheapest high-value feature: display it |
| No LiDAR degeneracy check in FAST-LIO | It already computes smallest / largest eigenvalue, condition and weak direction, and only logs them (`laserMapping.cpp:1341-1367`, `[LIODIAG]`) | Publish them; no new maths |
| Decode `cs_ev_*`, `cs_yaw_align`, `cs_opt_flow`, `cs_rng_stuck`, `time_slip` from `ESTIMATOR_STATUS` | PX4 sends only vel / pos / height / mag / hagl / tas ratios, two accuracies and `solution_status_flags` (`streams/ESTIMATOR_STATUS.hpp`, 1.14.3 source). No yaw ratio | These items **cannot** be shown or gated live. ULog only. Re-check on 1.16.2 |
| New TIMESYNC node | PX4 streams TIMESYNC at 10 Hz on onboard links, and the hardware MAVROS plugin list does not block it | Use MAVROS's own timesync status topic (confirm on the Jetson) |
| Compress the map on the backend WebSocket | The bridge runs **on the laptop**. The Wi-Fi leg is raw `/map_2d` from the Jetson; the WebSocket is laptop to browser | WebSocket zlib saves **no Wi-Fi**. Compress onboard |
| Map WebSocket builds a backlog | `_ws_map` already sends only the newest changed map | Nothing to do |
| Z-slice slider in `map_2d_slicer.py` | The live map comes from `lidar_map_2d.py` (`map_source` default `lidar`) | Wrong file |
| `jtop` socket for Jetson health | The container does not mount it (`jetson_onboard.sh:121`) | Read `/sys/class/thermal` and `/proc` |
| Add checks straight into `readiness_checks()` | The simulation runs the same commander, and its MAVROS blocks `timesync` | An always-on timesync check would refuse every such takeoff. Needs a switch |

### 2.3 Other gaps found

- Takeoff passes when the battery level is **unknown** (`mission_commander.py`, `battery` check: `None` passes).
- PX4 `AUTO.LAND` with no global position flew back to the pad, through walls, on **1.14**. On **1.16.2** it landed
  in place: 0.06, 0.09, 0.24 m (`px4_1162_migration_benchmark_2026-11-06.md:98`, simulation only). The GCS **Land**
  button uses it, so the first tethered test must confirm this on the real FC.
- The 2D map is about 329 x 360 cells: 118 kB per frame, about 0.95 Mbit/s raw at 1 Hz (calculated, not measured).

## 3. Features an autonomous GPS-denied GCS needs

| # | Feature | Today | Stage |
|---|---|---|---|
| 1 | Every control does what it says | **No** | 1 |
| 2 | Localisation trust: drift, LIO vs flow, relocalising, vision relay rejects | Onboard, not shown | 2, 3 |
| 3 | Flow and rangefinder health | Not shown | 2, 3 |
| 4 | EKF2 innovation ratios | Not read | 2, 3 |
| 5 | Why the drone is returning or landing | Onboard, not shown as a state | 2, 3 |
| 6 | Pre-arm checklist | 14 checks | 4 (extended) |
| 7 | Onboard computer health | Missing | 4 |
| 8 | Hold / Resume | **False** | 5 |
| 9 | Operator return to pad | **False** | 6 |
| 10 | LiDAR degeneracy warning (corridors) | Logged only | 7 |
| 11 | Map that survives weak Wi-Fi | Raw over Wi-Fi | 8 |
| 12 | Abort, Land, hold-to-E-stop, wall clearance, 2D / 3D map, survivors, phases | Built | keep |

## 4. Stages

Work on one stage at a time. A stage is finished only when its gate passes and the evidence is in `TASK_STATUS.md`.

**Common gate (every stage):** backend tests and hardware tests pass; `tsc` and `vite build` are clean; both GCS copies
have equal hashes; `gps_enabled` and `simulation` screenshots are unchanged; the diff is reviewed for ungated branches.

### Stage 0 - Test base
- **Build:** a test-only ROS stub so more suites run on Windows; `py_trees==2.2.3` (the Docker version) in a separate
  dev environment; frontend logic tests on Node's built-in runner (no new package); a hash check for the two copies;
  a recorded `/mission/bt_status`, onboard-status and map sample for replay.
- **Test:** all suites in section 5 run or have a named place where they run.
- **Gate:** baseline numbers recorded before any feature code.

### Stage 1 - Truthful controls (UI only)
- **Build (`gps_denied` only):** Hold disabled, "not available yet"; RTO renamed "Abort: land here"; Arm / Check opens
  the Checks tab; "Disarm / Unlink" becomes "Unlink"; the mode menu shows the mode and offers only Land; Plan waypoints
  marked "sketch only, not sent".
- **Test:** for each button, the request sent (or not sent) matches its text; browser click-through in all three profiles.
- **Gate:** no `gps_denied` control claims an action that is not sent.

### Stage 2 - Diagnostics feed (read-only)
- **Build:** the bridge adds an optional `diagnostics` block from `/mission/bt_status`, the flow message (quality),
  `/tfmini/range`, `/localization/rejected_count` and MAVROS timesync. EKF2 ratios come from the MAVLink that MAVROS
  already forwards to the laptop (`gcs_url`, UDP 14550), so no extra Jetson load. Every value has an age.
- **Test:** parser tests for good, missing, stale, NaN and malformed input; payload without the topics equals today's;
  replay of the recorded sample.
- **Gate:** unplugging any one source turns only that item `UNAVAILABLE`.
- **Check on the Jetson first (read-only):** topic names and rates. **Risk:** QGroundControl also uses port 14550.

### Stage 3 - Status strip and localisation banner
- **Build (`gps_denied` only):** `SLAM`, `FLOW`, `EKF2` pills with a detail popover, added to the existing pills; a banner
  for drift, relocalising, and the tree's return / safety reason. Limits come from the tree's own values (`drift_thr`).
- **Test:** state tables (healthy, warning, fault, stale, missing); screenshots in dark and light themes; replay of a
  recorded drift run.
- **Gate:** a drift event in the replay is visible within 1 s; missing data never shows green.

### Stage 4 - Pre-arm gate and Jetson health
- **Build:** a 1 Hz health node (temperature, RAM, disk, CPU; ignores the -256 C idle zones); new checks for timesync,
  EKF2 ratios, Jetson and **unknown battery**; an operator sign-off (optics clean, standoff, area clear). Switch in
  `hardware.yaml`, default off. New checks **warn** first and block only after bench data sets the limits.
- **Test:** each check passes, fails and goes missing; switch off gives exactly today's 14 checks; one simulated takeoff
  with `HW_COMMANDER=1` still accepted.
- **Gate:** bench run on the Jetson, props off: 30 minutes with no false failure; health node CPU recorded.

### Stage 5 - Real Hold / Resume (mission tree)
- **Build:** `/nidar/cmd/hold` and `/resume` -> tree. The hold runs **inside** `MonitorExploration`, as the drift hold and
  back-off already do. A separate tree branch would restart `NormalMission` from its first step on resume. First version:
  exploration phase only, refused with a reason elsewhere.
- **Safety rules:** abort, safety landing, clock / budget return and pilot takeover all beat Hold; the mission clock keeps
  running; Hold has a time limit; the button shows HOLDING only after the tree confirms it.
- **Test:** tree unit tests for each rule, plus link loss during hold and a double press; then simulation: hold 30 s and
  resume, abort during hold, budget return during hold.
- **Gate:** all tree tests pass on Linux; position held within 0.3 m in simulation; a 10-run batch no worse than the
  current baseline in contacts and coverage. Not enabled on hardware before Stage 9.

### Stage 6 - Operator return to pad
- **Build:** `/nidar/cmd/return` sets `return_reason = 'operator return'` with the same hand-over as the clock reserve.
  RTO then becomes a true "Return to pad", separate from Abort.
- **Test:** tree tests (while exploring, FUEL lost, already returning, pilot in control); simulated returns from 3 places.
- **Gate:** 10 of 10 simulated returns land on the pad with no hard contact.

### Stage 7 - LiDAR degeneracy warning
- **Build:** FAST-LIO publishes the values it already computes; the `SLAM` pill shows full / partial / none and the weak
  direction. Observation only: no speed cap in this stage.
- **Test:** set limits from existing `[LIODIAG]` logs of good and drifting runs; check the published values equal the log.
- **Gate:** warns in known bad runs, quiet in good runs, no change in localisation error or scan time.

### Stage 8 - Map over weak Wi-Fi
- **Build:** a small onboard node publishes the map compressed; the bridge uses it when present and otherwise uses
  `/map_2d` as now.
- **Test:** compressed map equals raw map cell for cell; bandwidth measured before and after on recorded maps; Wi-Fi drop
  and reconnect.
- **Gate:** at least 80 % less map traffic measured; recovery within 3 s.

### Stage 9 - Hardware acceptance
Follows `first_flight_test_pipeline_2026-11-04.md` (T1 bench, T3 carried by hand, T4 / T4b tethered). New items: Land in
place on the real FC, Hold / Resume, operator return, pilot takeover during Hold, Wi-Fi loss during Hold.
Simulation results do not replace this stage.

### Later, or dropped
- **Later, after flights:** go-to-point, exploration box, camera streaming, 3D point cloud, log replay, battery-swap resume.
- **Dropped:** free-space graph (the tree already returns home), WebSocket zlib (wrong link), `jtop`, `cs_*` flags live.
- **Needs its own approval:** `ODOMETRY` relay change, link signing, anything that touches FC parameters.

## 5. Baseline on this Windows PC (23 Dec 2026)

| Suite | Result | Where it must run |
|---|---|---|
| GCS backend | 35 passed | here |
| Hardware nodes | 27 passed, 1 skipped | here |
| Frontend `tsc`, `vite build` | clean | here |
| Clearance / relay / flow / 2D map | 140 / 19 / 4 / 5 passed, with a temporary ROS stub | here after Stage 0 |
| Flight envelope guard | 20 passed, 135 failed **with the stub**. Not evidence of a guard bug; cause not investigated | Linux container |
| Mission tree | 6 passed, 23 files cannot load (`py_trees` missing) | here after Stage 0, and Linux |
| Simulation, Jetson, FC | not run | Linux / hardware |

## 6. Decisions needed

1. **Order:** start with Stages 0 and 1. *Recommended.*
2. **`gps_enabled` has the same false Hold and RTO.** The scope rule leaves them in place. *Recommended: allow the Stage 1
   text fixes there too.*
3. **Default map view:** 2D or 3D. *Recommended: 2D. The 3D view is given no point cloud today.*
4. **New pre-arm checks:** warn first, block later. *Recommended.*
5. **Stages 5-7 change flight code.** Each needs its own go-ahead and a simulation batch.
