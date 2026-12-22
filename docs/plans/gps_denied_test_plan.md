# GPS-denied test plan: simulation, hands-on, flight (23 Dec 2026)

Covers phases 1 to 8 of `gps_denied_phase_plan.xlsx`. Work top to bottom. Do not start a section
until the one before it has passed. A failed step stops the sequence: switch that feature off,
fix it, repeat the step.

## 1. What is tested where

| Feature | Phase | Windows (done) | Simulation (A) | Hands-on, props off (B) | Flight (C) |
|---|---|---|---|---|---|
| Truthful buttons, checklist | 1 | yes | A2 | B1 | C1 |
| Area planner | 2 | yes | A2 | no | no |
| Log view, CSV, snapshot | 3 | yes | A2 | B2 | C1 |
| SLAM / FLOW / EKF2 status, drift banner | 4 | with made-up data | A2, A3 | B1, B2 | C1 |
| Extra pre-arm checks | 5 | logic only | A4 | B1 | C1 |
| Hold / Resume | 6 | tree tests only | A5 | B2 (refusals) | C2 |
| Return to pad | 7 | tree tests only | A6 | no | C2 |
| SLAM grip warning (C++) | 8 | **not compiled** | A0, A7 | B2 | C1 |
| Compressed map | 8 | logic only | A8 | B2 | C1 |

Simulation cannot prove: real LiDAR in a bare corridor, flow over a real floor, Jetson heat, real
Wi-Fi, vibration, or the RC takeover. Those are only in B and C.

## 2. Switches

Everything onboard is **off** unless you turn it on. Off means the behaviour from before this work.

| Switch | Turns on | Simulation | Real drone |
|---|---|---|---|
| Hold / Resume / Return | operator commands in the mission tree | `OPERATOR_COMMANDS=1` | `mission_config.yaml`, `mission_bt.operator_commands.enabled` |
| Extra checks | time sync, EKF2, Jetson health | `EXTRA_CHECKS=warn` or `block` | `hardware.yaml`, `commander.extra_checks` |
| SLAM grip | `/Fast_LIO/degeneracy` | `SLAM_DEGENERACY=true` | same variable on the Jetson |
| Compressed map | `/map_2d` compressed for the GCS | `COMPRESSED_MAP=true` | same variable on the Jetson |
| EKF2 ratios | numbers next to EKF2 GOOD | `OFFGRID_EKF_UDP=14550` where the GCS starts | same, on the laptop |

`OFFGRID_EKF_UDP` uses the QGroundControl port, so do not run both. Without it EKF2 still shows its status.

## A. Simulation (Linux)

### A0. Prepare, once

Nothing is committed. Bring the whole folder over (or commit it on a branch and pull it there). Keep it
on a Linux disk: a mounted Windows disk may not keep the execute bits.

```bash
bash scripts/linux_prepare.sh            # Windows line endings and execute bits
bash scripts/docker_dev_start.sh         # a shell inside the ROS container
```

Inside the container:

```bash
cd /home/developer/NIDAR
./run.sh build                           # PX4 1.16.2 and the workspace, when missing
(cd catkin_ws && catkin build)           # always: FAST-LIO has a C++ change
source catkin_ws/devel/setup.bash
for t in catkin_ws/src/nidar/nidar_{mission_bt,safety,slam,map2d,config,hardware}/test/test_*.py; do
  python3 "$t" > /tmp/t.log 2>&1 && echo "ok   $t" || { echo "FAIL $t"; tail -3 /tmp/t.log; }
done
gcs/scripts/setup_gcs.sh                 # GCS packages and web page (downloads)
```

| Check | Pass |
|---|---|
| `catkin build` | No error in `fast_lio` |
| Tests | Only failures you can explain. On Windows 11 failed, and they fail the same way without this work: missing simulator files, paths left by the folder move, and one generated world file that is out of date (`test_camera_mount`, `test_exploration_stall_validation`, `test_survivor_placement`, `test_vehicle_profiles`). Record what remains |

### How to run each simulation

Terminal 1, in the container, is the simulation. Terminal 2 (`docker exec -it ros_workspace bash`) is the GCS:

```bash
cd /home/developer/NIDAR && gcs/scripts/start_gcs.sh
```

Open `http://localhost:8000`, choose **GPS-denied** (not Simulation), CONNECT to `127.0.0.1`.
Stop a run with `./run.sh clean`. Bundles are saved in `logs/runs/`; the logs named below are in `/tmp`.

### A1. Everything off: nothing may have changed

```bash
HW_COMMANDER=1 scripts/test_takeoff.sh false
```

| Pass |
|---|
| Takeoff accepted, mission flown, landed on the pad, no contact |
| `rosservice list \| grep operator` and `rostopic list \| grep degeneracy` print nothing |
| Readiness still has exactly 14 checks |

Then fly 5 to 10 runs and compare contacts, coverage and pad error with your last accepted batch.
**Do not go on if they are worse.**

### A2. Operator path, all features on

```bash
HW_COMMANDER=gcs OPERATOR_COMMANDS=1 SLAM_DEGENERACY=true COMPRESSED_MAP=true EXTRA_CHECKS=warn \
  scripts/test_takeoff.sh false
```

| Step | Pass |
|---|---|
| Before takeoff | SLAM, FLOW and EKF2 show real values. A value with no source shows `--` |
| Takeoff without the checklist | Refused |
| Tick the 3 boxes, slide | One takeoff; the drone arms and enters OFFBOARD |
| Plan: apply an area | Shown on the Fly map as PLANNED; the flight does not change |
| Analyze: export CSV and snapshot | Values match `rostopic echo` |
| Whole flight | No false drift or SLAM warning. Write down any, with the time |

### A3. Data loss

Fly as in A2. Stop one source at a time with `rosnode kill <node>`, only in simulation.

| Stop | Pass |
|---|---|
| The flow node | Only FLOW becomes unavailable |
| The GCS bridge, or the network of a second laptop | Values go to `--`, NOT CONNECTED; the drone continues its mission |
| Restart it | Values return without a page reload |

### A4. Extra pre-arm checks

The A2 command, with a different `EXTRA_CHECKS`.

| Run with | Pass |
|---|---|
| `EXTRA_CHECKS=warn` | Extra rows show WARN or OK; takeoff is never refused because of them |
| `EXTRA_CHECKS=block`, then `rosnode kill /jetson_health` | Takeoff refused after 5 s with "no Jetson health data" |

The health values here are those of your computer, not of a Jetson.

### A5. Hold and Resume

| Step | Pass |
|---|---|
| Hold for 30 s while exploring | HOLDING appears only after the tree confirms it; drift under 0.3 m; no contact |
| Resume | Exploration continues; the map and survivors are kept |
| Hold, then wait | At 60 s it returns to the pad by itself |
| Hold, then Abort | Lands at once where it is |
| Hold until the mission clock or battery limit | The automatic return wins |
| Hold, then change to POSCTL | The hold ends; the tree does not take control back |
| Hold during takeoff, entry, return or landing | Refused, with the reason on screen |
| Stop the GCS during a hold | The hold still ends at 60 s |

### A6. Return to pad

Ten returns, from at least three places in the arena, including the far corner.

| Pass |
|---|
| 10 of 10 land on the pad, no contact, pad error no worse than automatic returns |
| Return pressed twice, or while already returning, changes nothing |

### A7. SLAM grip warning

| Step | Pass |
|---|---|
| `rostopic echo -n1 /Fast_LIO/degeneracy` | 8 numbers: weak and strong horizontal grip, weak direction x and y, vertical grip, matched points, match fraction (near 1 in the maze), limit |
| Scan time with the switch on and off | Difference under 1 ms |
| Localisation error, on and off | No difference beyond run-to-run spread |
| A run in a long bare corridor | WEAK appears before the drift is large |

### A8. Compressed map

| Step | Pass |
|---|---|
| Map on the GCS with the switch on and off | Same walls and free cells |
| `rostopic bw` on both map topics | The compressed one is clearly smaller; write both down |
| Kill the compressor in flight | The map comes back within about 12 s from the normal topic |

### A9. FUEL restart: the safety checks must come back

This change has no switch: it is always on. Fly as in A1, coverage under 90 %, and stop FUEL once while
the drone explores (only in simulation):

```bash
rosnode kill /exploration_node
```

| Step | Pass |
|---|---|
| Right after the kill | The drone holds one point, turns once in place, then explores again |
| `rostopic echo /mission/bt_status` after that | `fuel_restarts` 1, `fuel_recovering` false, `active` is `MonitorExploration` (not `RecoverFuel`) |
| Same topic, while the drone flies on | `crumbs` changes again as the drone moves |
| First minute after the restart | No false DRIFT TRIP or DWELL in the mission log. Write down any, with the time |
| Rest of the flight | Returns and lands on the pad, no contact |
| New flight: stop FUEL a second time | Returns home with "FUEL lost again" (one restart is allowed) |

Do this in at least 3 flights.

### Gate A

A1 to A9 passed, then a 10-run batch with the features you want on the drone: 0 contacts, no worse than A1.

## B. Hands-on, propellers removed

Needs your go-ahead for the Jetson: nothing has been installed there. Record the version, the config
and the FC parameters first. **No FC parameter is changed by this work.** Keep `extra_checks` at
`warn`: its limits (20 ms, 85 C, 90 %, 2 GB) are starting values, not measurements.

### B1. On the bench

| Step | Pass |
|---|---|
| Switches off | Same 14 checks as before |
| Each button | One command each; refusals give a reason |
| Unplug LiDAR, flow, then Wi-Fi | Only that item is lost; takeoff refused |
| `extra_checks: "warn"`, 30 min in the closed frame | Highest temperature, memory and time sync written down. **Set the limits from these** |
| Kill switch and RC takeover | Work with the GCS open and with it closed |

### B2. Carried by hand

Together with T3 of `first_flight_test_pipeline_2026-11-04.md`.

| Step | Pass |
|---|---|
| Carry round a 3 x 3 m square, back to the pad | GCS position within 0.1 m; no false warning |
| Face a long bare wall or corridor | SLAM goes WEAK |
| Flow over a plain dark floor | FLOW quality falls on screen |
| Walk out of Wi-Fi range and back | Clean loss and recovery; the map returns |
| Hold and Return | Refused, because it is not flying |

### Gate B

B1 and B2 passed, limits measured, rollback version ready. Only then consider `extra_checks: "block"`.

## C. Flight

Safety pilot on the RC with the kill switch, every flight. One new thing per flight; read the log before the next.

### C1. Tethered, operator commands OFF

T4, T4b and T5 step 1 of `first_flight_test_pipeline_2026-11-04.md` pass first.

| Step | Pass |
|---|---|
| GCS takeoff to 1.5 m, hover 20 s, land | Status correct for the whole flight; CSV matches the ULog |
| Abort / Land here | Lands where it is |

### C2. Tethered, operator commands ON

| Step | Pass |
|---|---|
| **RC takeover during Hold, first** | The pilot has control at once; the tree does not take it back |
| Hold 10 s, Resume | Position within 0.3 m |
| Let a hold run out | Returns to the pad |
| Return to pad from 2 m, then 5 m | Lands on the pad |
| Abort during Hold and during Return | Lands at once |

### C3. Free flight

Only after everything above and the whole team agrees. Start with the short mission of T5, not the full arena.

**Stop testing and switch the feature off after:** any contact, a hold drift over 0.3 m, a late RC
takeover, a wrong value on the GCS, or a warning that came too late.

## 3. Known limits

- The drift, dwell, stuck and plateau checks used to stop after one FUEL restart. Fixed on 23 Dec 2026
  and tested on Windows only. A9 must pass before any flight.
- The SLAM and flow warning levels come from the code's own limits, not from your recordings (8-T1 is open).
- On Windows 135 of the 155 safety-guard tests fail with stand-in ROS modules. The reason is not
  known. They must be run in A0.

## 4. Roll back

Set the switches to off and restart. That restores the earlier behaviour without a rebuild, except for the
FUEL restart fix (A9), which has no switch.
