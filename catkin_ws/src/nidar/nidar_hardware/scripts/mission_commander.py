#!/usr/bin/env python3
"""Onboard mission commander: the drone-side end of the operator's TAKEOFF / ABORT / LAND.

In the simulation nidar_bringup/scripts/test_takeoff.sh arms and switches to OFFBOARD itself. On
the real drone nothing may arm until an operator says so, and only once the autonomy stack is
verifiably up -- that is this node. hw_bringup.sh starts it after the stack is up, and:

  * TAKEOFF  checks the stack is ready (readiness() below, the Jetson guide's 6.2 list), reads
             EKF2_EV_CTRL back from PX4 once more, then flies the sequence test_takeoff.sh flies
             in SITL: AUTO.TAKEOFF -> arm (retries while EKF2 aligns) -> OFFBOARD. From there the
             mission tree (nidar_mission_bt) owns the vehicle: climb, door, FUEL, return, land.
  * ABORT    /mission/abort: the mission tree's safety branch brakes and lands where it is
             (latched for the flight).
  * HOLD / RESUME / RETURN  passed to the mission tree's /mission/operator/* services, which
             accept or refuse with a reason. Offered by the tree only while
             nidar.mission_bt.operator_commands.enabled is true (default false).
  * LAND     PX4 AUTO.LAND where the vehicle is (the mission tree is bypassed).

Commands arrive two ways:
  ROS      std_srvs/Trigger /nidar/cmd/{takeoff,abort,land}: scripts/jetson_onboard.sh takeoff on
           the Jetson, or rosservice call from the GCS laptop on the ROS link
  MAVLink  COMMAND_LONG MAV_CMD_USER_1 (param1: 1 takeoff, 2 abort, 3 land) from a GCS on the
           radio, forwarded by PX4 (MAV_0_FORWARD / MAV_1_FORWARD) and seen on MAVROS's
           /mavlink/from; answered with COMMAND_ACK on /mavlink/to. Off unless hardware.yaml
           commander.mavlink_commands is true (it costs a Python decode of every FC message).

It publishes /nidar/onboard/status (JSON, 2 Hz: topic ages, ready + reason, every check) and reports the
mission phase and readiness to a radio-only GCS as STATUSTEXT ("NIDAR ST <phase>",
"NIDAR RDY <0|1> <why>", "NIDAR SV <id> <grid> <conf> <x> <y>").
"""
import json
import math
import string
import struct
import threading
import time

import rospy

MAV_CMD_USER_1 = 31010
MSG_COMMAND_LONG = 76
MSG_COMMAND_ACK = 77
CRC_EXTRA_COMMAND_ACK = 143
MAV_RESULT_ACCEPTED, MAV_RESULT_TEMPORARILY_REJECTED, MAV_RESULT_DENIED = 0, 1, 2
ACTIONS = {1: 'takeoff', 2: 'abort', 3: 'land'}
TREE_ACTIONS = ('hold', 'resume', 'return')      # decided by the mission tree, ROS link only
EV_CTRL_FULL = 11       # EKF2_EV_CTRL a flight must take off with (relay_odometry.py restores it)


# ─── MAVLink bytes (no pymavlink needed onboard) ──────────────────────────────────────────────

TAKEOFF_MODES = ('AUTO.TAKEOFF', 'AUTO.LOITER')   # the only modes the takeoff sequence may leave


def x25_crc(data, crc=0xFFFF):
    for b in data:
        tmp = (b ^ (crc & 0xFF)) & 0xFF
        tmp = (tmp ^ (tmp << 4)) & 0xFF
        crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xFFFF
    return crc


def payload_from_ros(payload64, length):
    """mavros_msgs/Mavlink payload64 (little-endian uint64 words) -> payload bytes."""
    raw = struct.pack('<%dQ' % len(payload64), *payload64) if payload64 else b''
    return raw[:length]


def payload64_from_bytes(payload):
    padded = payload + b'\0' * ((-len(payload)) % 8)
    return list(struct.unpack('<%dQ' % (len(padded) // 8), padded)) if padded else []


def decode_command_long(payload):
    """COMMAND_LONG payload (possibly MAVLink2-truncated) -> dict."""
    p = payload + b'\0' * max(0, 33 - len(payload))
    f = struct.unpack_from('<7fHBBB', p)
    return {'params': f[:7], 'command': f[7], 'target_system': f[8], 'target_component': f[9],
            'confirmation': f[10]}


def encode_command_ack(command, result, target_system, target_component, sysid, compid, seq):
    """MAVLink2 COMMAND_ACK -> (payload, checksum). Payload trailing zeros trimmed (MAVLink2)."""
    payload = struct.pack('<HBBiBB', command, result, 0, 0, target_system, target_component)
    payload = payload.rstrip(b'\0') or b'\0'
    header = struct.pack('<BBBBBB', len(payload), 0, 0, seq & 0xFF, sysid, compid) + \
        struct.pack('<I', MSG_COMMAND_ACK)[:3]
    crc = x25_crc(header + payload + bytes([CRC_EXTRA_COMMAND_ACK]))
    return payload, crc


def grid_label(grid_x, grid_y):
    """Same convention as the GCS and nidar_map2d/grid_visualizer.py (row letter from y)."""
    if grid_x < 0 or grid_y < 0:
        return 'OFF'
    return '%s%d' % (string.ascii_uppercase[min(grid_y, 25)], grid_x + 1)


def readiness_checks(now, s, cfg):
    """[(id, label, ok, why)] from the latest onboard state s, every check evaluated. Pure, so it
    is unit tested; the GCS shows the whole list as its pre-flight checklist.

    The order is the order an operator fixes things in: link, sensors, estimator, stack, pad."""
    def age(key):
        t = s['seen'].get(key)
        return float('inf') if t is None else now - t

    lidar = s.get('lidar') or {}
    return [
        ('fcu', 'Flight controller', bool(s.get('mavros_connected')),
         'no flight controller (MAVROS not connected)'),
        ('disarmed', 'Disarmed', not s.get('armed'), 'already armed'),
        ('lidar', 'Mid-360 LiDAR + IMU',
         age('lidar') < 2.5 and lidar.get('lidar_hz', 0) >= 5 and lidar.get('imu_hz', 0) >= 100
         # livox_restamp's clock check (2026-11-02): bringup checks it once; a LiDAR power blip
         # afterwards can put the sensor back on its power-on clock. Absent (older node) = pass.
         and lidar.get('clock_ok') is not False,
         'no Mid-360 data, or its clock is off ROS time (/nidar/livox/status: %s)' % (lidar or 'silent')),
        # No flow gate: PX4 sends no OPTICAL_FLOW_RAD while the sensor sits on the pad below its
        # range (SITL, 2026-10-25), and the mission tree's flow cross-check abstains until flow
        # arrives in the air. tick() reports the flow's age in /nidar/onboard/status instead.
        ('range', 'Rangefinder', age('range') < 1.0,
         'no rangefinder (/tfmini/range; on the pad the TFmini must read above its 0.1 m '
         'minimum)'),
        ('fastlio', 'FAST-LIO odometry', age('fastlio') < 0.5, 'FAST-LIO not publishing odometry'),
        ('ev_ctrl', 'EKF2_EV_CTRL = %d' % EV_CTRL_FULL, s.get('ev_ctrl') == EV_CTRL_FULL,
         'EKF2_EV_CTRL is %s, not %d (relay restores it on the ground; after a vision cut '
         'restart the stack)' % (s.get('ev_ctrl'), EV_CTRL_FULL)),
        ('relay', 'Vision relay healthy',
         bool(s.get('localization_healthy', False)) and age('localization') < 2.0,
         'vision relay unhealthy (/localization/healthy)'),
        ('local_pose', 'PX4 local position', age('local_pose') < 0.5,
         'no PX4 local position (EKF2 not using vision?)'),
        ('guard', 'Guard setpoints', age('setpoint') < 0.5,
         'flight envelope guard not streaming setpoints'),
        ('mission', 'Mission tree running', age('mission') < 2.0,
         'mission tree not running (/edm/mission_state)'),
        ('phase', 'Mission tree in TAKEOFF', s.get('mission_phase') == 'TAKEOFF',
         'mission tree in %s, not TAKEOFF (a finished mission needs a stack restart)'
         % s.get('mission_phase')),
        ('fuel', 'FUEL planner', bool(s.get('fuel_alive', False)),
         'FUEL exploration planner not running'),
        ('pad', 'On the launch pad', bool(s.get('on_pad', False)),
         'vehicle not on the launch pad origin (|xy| < 1 m, z < 0.5 m)'),
        ('battery', 'Battery >= %d%%' % cfg['min_battery_pct'],
         s.get('battery_pct') is None or s['battery_pct'] >= cfg['min_battery_pct'],
         'battery %s%% below %d%%' % (s.get('battery_pct'), cfg['min_battery_pct'])),
    ]


EXTRA_LIMITS = {'timesync_rtt_ms': 20.0, 'jetson_temp_c': 85.0, 'jetson_mem_pct': 90.0,
                'jetson_disk_gb': 2.0}
# mavros_msgs/EstimatorStatus: what EKF2 must report on the pad without GPS, and must not.
EKF_NEEDED = ('attitude', 'velocity_horiz', 'velocity_vert', 'pos_horiz_rel')
EKF_BAD = ('accel_error', 'const_pos_mode')


def extra_checks(now, s, cfg):
    """The optional pre-arm checks (hardware.yaml commander.extra_checks), same tuples as
    readiness_checks(). Missing or old data fails: unknown is never reported as good."""
    lim = dict(EXTRA_LIMITS, **(cfg.get('extra_limits') or {}))

    def fresh(key, limit):
        t = s['seen'].get(key)
        return t is not None and now - t < limit
    ts, ekf, h = s.get('timesync'), s.get('ekf') or {}, s.get('health') or {}
    rtt = ts.get('rtt_ms') if ts and fresh('timesync', 3.0) else None
    if not fresh('ekf', 3.0):
        ekf_bad = 'no EKF2 estimator status'
    else:
        lost = [k for k in EKF_NEEDED if not ekf.get(k)] + [k for k in EKF_BAD if ekf.get(k)]
        ekf_bad = 'EKF2 reports: %s' % ', '.join(lost) if lost else ''
    if not fresh('health', 5.0):
        j_bad = 'no Jetson health data'
    else:
        t, m, d = h.get('temp_c'), h.get('mem_pct'), h.get('disk_free_gb')
        j_bad = '; '.join(x for x in (
            'temperature unknown' if t is None else
            '%.0f C over %.0f C' % (t, lim['jetson_temp_c']) if t > lim['jetson_temp_c'] else '',
            'memory unknown' if m is None else
            'memory %.0f%% over %.0f%%' % (m, lim['jetson_mem_pct']) if m > lim['jetson_mem_pct'] else '',
            'disk unknown' if d is None else
            '%.1f GB free under %.1f GB' % (d, lim['jetson_disk_gb']) if d < lim['jetson_disk_gb'] else '')
            if x)
    return [
        ('battery_known', 'Battery level known', s.get('battery_pct') is not None,
         'the FC reports no battery level'),
        ('timesync', 'Time sync with FC', rtt is not None and abs(rtt) <= lim['timesync_rtt_ms'],
         'no time sync status from the FC' if rtt is None else
         'time sync round trip %.1f ms over %.1f ms' % (rtt, lim['timesync_rtt_ms'])),
        ('ekf2', 'EKF2 estimator', not ekf_bad, ekf_bad),
        ('jetson', 'Jetson health', not j_bad, j_bad),
    ]


def extra_mode(value):
    """'off' | 'warn' | 'block'. YAML reads an unquoted off as False; anything unknown is off."""
    v = str(value).strip().lower()
    return v if v in ('warn', 'block') else 'off'


def readiness(now, s, cfg):
    """(ready, reason): the first failing check of readiness_checks(), or (True, '')."""
    checks = readiness_checks(now, s, cfg)
    if cfg.get('extra_checks') == 'block':
        checks = checks + extra_checks(now, s, cfg)
    for _id, _label, ok, why in checks:
        if not ok:
            return False, why
    return True, ''


class MissionCommander(object):
    def __init__(self):
        from geometry_msgs.msg import PoseStamped
        from mavros_msgs.msg import Mavlink, PositionTarget, State, StatusText
        from mavros_msgs.srv import CommandBool, ParamGet, SetMode
        from nav_msgs.msg import Odometry
        from sensor_msgs.msg import BatteryState, Range
        from std_msgs.msg import Bool, Int32, String
        from std_srvs.srv import Trigger, TriggerResponse

        self.Mavlink, self.StatusText, self.String, self.Bool = Mavlink, StatusText, String, Bool
        self.Trigger, self.TriggerResponse = Trigger, TriggerResponse
        self.SetMode, self.CommandBool, self.ParamGet = SetMode, CommandBool, ParamGet
        c = lambda k, d: rospy.get_param('/hardware/commander/' + k, d)  # noqa: E731
        self.cfg = {'min_battery_pct': int(c('min_battery_pct', 60)),
                    'offboard_delay_s': float(c('offboard_delay_s', 1.0)),
                    'arm_attempts': int(c('arm_attempts', 10)),
                    'extra_checks': extra_mode(c('extra_checks', 'off')),
                    'extra_limits': {k: float(v) for k, v in (c('extra_limits', {}) or {}).items()}}
        self.compid = int(rospy.get_param('/mavros/component_id', 240))
        self.sysid = int(rospy.get_param('/mavros/system_id', 1))
        self.lock = threading.Lock()
        self.s = {'seen': {}, 'armed': False, 'mavros_connected': False, 'mode': '',
                  'mission_phase': None, 'localization_healthy': False, 'battery_pct': None,
                  'fuel_alive': False, 'on_pad': False, 'ev_ctrl': None, 'lidar': None}
        self.busy = False            # a takeoff sequence is running
        self.reported_phase = None
        self.reported_ready = None
        self.ready_sent_at = 0.0
        self.survivor_cells = {}
        self.survivor_texts = {}     # id -> its last "NIDAR SV" line, repeated for a late radio GCS
        self.phase_sent_at = 0.0
        self.sv_sent_at = 0.0
        self.sv_next = 0
        self.seq = 0

        def seen(key):
            def cb(_msg):
                self.s['seen'][key] = time.time()
            return cb

        S = rospy.Subscriber
        S('/mavros/state', State, self.state_cb, queue_size=5)
        S('/mavros/local_position/pose', PoseStamped, self.pose_cb, queue_size=1)
        S('/mavros/battery', BatteryState, self.battery_cb, queue_size=1)
        S('/mavros/setpoint_raw/local', PositionTarget, seen('setpoint'), queue_size=1)
        S('/mavros/px4flow/raw/optical_flow_rad', rospy.AnyMsg, seen('flow'), queue_size=1)
        S('/Fast_LIO/odometry', Odometry, seen('fastlio'), queue_size=1)
        S('/localization/healthy', Bool, self.health_cb, queue_size=1)
        S('/localization/ev_ctrl', Int32, self.ev_ctrl_cb, queue_size=1)
        S('/tfmini/range', Range, seen('range'), queue_size=1)
        S('/edm/mission_state', String, self.mission_cb, queue_size=5)
        S('/nidar/livox/status', String, self.livox_cb, queue_size=1)
        S('/camera/camera_info', rospy.AnyMsg, seen('camera'), queue_size=1)
        S('/survivor_detector/detections', String, seen('detector'), queue_size=1)
        try:
            from nidar_msgs.msg import SurvivorArray
            S('/survivors', SurvivorArray, self.survivors_cb, queue_size=1)
        except ImportError:
            rospy.logwarn('[commander] nidar_msgs not built: survivors not reported over MAVLink')
        # /mavlink/from carries every message the FC sends (hundreds per second), decoded here in
        # Python only to catch MAV_CMD_USER_1. On the Orin this node shares a core with MAVROS and
        # the guard (cpu_repin_loop.sh jetson6), so the radio command path is opt-in until a radio
        # GCS sends it (hardware.yaml commander.mavlink_commands).
        self.mavlink_commands = bool(c('mavlink_commands', False))
        if self.mavlink_commands:
            S('/mavlink/from', Mavlink, self.mavlink_cb, queue_size=50)

        if self.cfg['extra_checks'] != 'off':
            from mavros_msgs.msg import EstimatorStatus, TimesyncStatus
            S('/mavros/timesync_status', TimesyncStatus, self.timesync_cb, queue_size=1)
            S('/mavros/estimator_status', EstimatorStatus, self.ekf_cb, queue_size=1)
            S('/nidar/onboard/health', String, self.jetson_cb, queue_size=1)

        self.pub_status = rospy.Publisher('/nidar/onboard/status', String, queue_size=1)
        self.pub_abort = rospy.Publisher('/mission/abort', Bool, queue_size=1, latch=True)
        self.pub_text = rospy.Publisher('/mavros/statustext/send', StatusText, queue_size=10)
        self.pub_mavlink = rospy.Publisher('/mavlink/to', Mavlink, queue_size=10)
        for name in ('takeoff', 'abort', 'land') + TREE_ACTIONS:
            rospy.Service('/nidar/cmd/%s' % name, Trigger, lambda _req, n=name: self._service(n))
        rospy.Timer(rospy.Duration(0.5), self.tick)
        rospy.loginfo('[commander] ready: /nidar/cmd/{takeoff,abort,land}%s',
                      ', MAV_CMD_USER_1 on component %d' % self.compid if self.mavlink_commands else '')

    # -- inputs --------------------------------------------------------------------------------

    def state_cb(self, msg):
        self.s.update(mavros_connected=msg.connected, armed=msg.armed, mode=msg.mode)

    def pose_cb(self, msg):
        self.s['seen']['local_pose'] = time.time()
        p = msg.pose.position
        # camera_init is planted on the pad: the mission tree requires the vehicle near its origin.
        self.s['on_pad'] = math.hypot(p.x, p.y) < 1.0 and p.z < 0.5

    def battery_cb(self, msg):
        if msg.percentage == msg.percentage and msg.percentage >= 0:   # not NaN
            self.s['battery_pct'] = round(100.0 * msg.percentage, 1)

    def health_cb(self, msg):
        self.s['seen']['localization'] = time.time()
        self.s['localization_healthy'] = bool(msg.data)

    def ev_ctrl_cb(self, msg):
        self.s['ev_ctrl'] = int(msg.data)

    def mission_cb(self, msg):
        self.s['seen']['mission'] = time.time()
        self.s['mission_phase'] = msg.data

    def timesync_cb(self, msg):
        self.s['seen']['timesync'] = time.time()
        self.s['timesync'] = {'rtt_ms': float(msg.round_trip_time_ms),
                              'offset_ms': msg.estimated_offset_ns / 1e6}

    def ekf_cb(self, msg):
        self.s['seen']['ekf'] = time.time()
        self.s['ekf'] = {k: bool(getattr(msg, k + '_status_flag')) for k in EKF_NEEDED + EKF_BAD}

    def jetson_cb(self, msg):
        try:
            self.s['health'] = json.loads(msg.data)
            self.s['seen']['health'] = time.time()
        except ValueError:
            pass

    def livox_cb(self, msg):
        try:
            self.s['lidar'] = json.loads(msg.data)
            self.s['seen']['lidar'] = time.time()
        except ValueError:
            pass

    def survivors_cb(self, msg):
        for sv in msg.survivors:
            label = grid_label(int(sv.grid_x), int(sv.grid_y))
            if self.survivor_cells.get(sv.id) == label:
                continue
            self.survivor_cells[sv.id] = label
            self.survivor_texts[sv.id] = 'NIDAR SV %d %s %.0f %.2f %.2f' % (
                sv.id, label, 100.0 * sv.confidence, sv.position.x, sv.position.y)
            self.text(self.survivor_texts[sv.id])

    def mavlink_cb(self, msg):
        if msg.msgid != MSG_COMMAND_LONG:
            return
        cmd = decode_command_long(payload_from_ros(msg.payload64, msg.len))
        if cmd['command'] != MAV_CMD_USER_1 or cmd['target_system'] not in (0, self.sysid) \
                or cmd['target_component'] not in (0, self.compid):
            return
        action = ACTIONS.get(int(round(cmd['params'][0])))
        if action is None:
            self.ack(msg, MAV_RESULT_DENIED)
            return
        ok, why = self.execute(action, via='MAVLink')
        self.ack(msg, MAV_RESULT_ACCEPTED if ok else MAV_RESULT_DENIED)
        if not ok:
            self.text('NIDAR %s refused: %s' % (action.upper(), why), severity=4)

    # -- outputs -------------------------------------------------------------------------------

    def text(self, text, severity=6):
        m = self.StatusText(severity=severity, text=text[:50])
        m.header.stamp = rospy.Time.now()
        self.pub_text.publish(m)

    def ack(self, msg, result):
        self.seq = (self.seq + 1) & 0xFF
        payload, crc = encode_command_ack(MAV_CMD_USER_1, result, msg.sysid, msg.compid,
                                          self.sysid, self.compid, self.seq)
        out = self.Mavlink(framing_status=self.Mavlink.FRAMING_OK, magic=self.Mavlink.MAVLINK_V20,
                           len=len(payload), incompat_flags=0, compat_flags=0, seq=self.seq,
                           sysid=self.sysid, compid=self.compid, msgid=MSG_COMMAND_ACK,
                           checksum=crc, payload64=payload64_from_bytes(payload))
        out.header.stamp = rospy.Time.now()
        self.pub_mavlink.publish(out)

    # -- commands ------------------------------------------------------------------------------

    def _service(self, action):
        ok, why = self.execute(action, via='ROS')
        return self.TriggerResponse(success=ok, message=why)

    def execute(self, action, via):
        rospy.logwarn('[commander] %s requested via %s', action.upper(), via)
        if action == 'takeoff':
            ready, why = readiness(time.time(), self.s, self.cfg)
            if ready:
                ready, why = self._ev_ctrl_confirmed()
            if not ready:
                rospy.logwarn('[commander] TAKEOFF refused: %s', why)
                return False, why
            with self.lock:
                if self.busy:
                    return False, 'takeoff already in progress'
                self.busy = True
            threading.Thread(target=self._takeoff_sequence, daemon=True).start()
            return True, 'takeoff sequence started (AUTO.TAKEOFF -> arm -> OFFBOARD)'
        if action == 'abort':
            if not self.s.get('armed'):
                return False, 'not flying'
            if self.pub_abort.get_num_connections() == 0:
                return False, 'mission tree not listening on /mission/abort: use LAND or the RC'
            self.pub_abort.publish(self.Bool(data=True))
            self.text('NIDAR ABORT: landing in place', severity=4)
            return True, 'abort sent: the mission tree brakes and lands in place'
        if action == 'land':
            return self._set_mode('AUTO.LAND')
        if action in TREE_ACTIONS:
            return self._ask_tree(action)
        return False, 'unknown action'

    def _ask_tree(self, action):
        srv = '/mission/operator/%s' % action
        try:
            rospy.wait_for_service(srv, timeout=1.0)
        except Exception:
            return False, ('the mission tree does not offer %s (operator_commands off, or the tree '
                           'is not running)' % action.upper())
        try:
            r = rospy.ServiceProxy(srv, self.Trigger)()
            return bool(r.success), r.message
        except Exception as e:
            return False, '%s failed: %s' % (action.upper(), e)

    def _ev_ctrl_confirmed(self):
        """Read EKF2_EV_CTRL from PX4 itself, not only the relay's report."""
        try:
            rospy.wait_for_service('/mavros/param/get', timeout=2.0)
            r = rospy.ServiceProxy('/mavros/param/get', self.ParamGet)(param_id='EKF2_EV_CTRL')
            if r.success and int(r.value.integer) == EV_CTRL_FULL:
                return True, ''
            return False, 'PX4 reports EKF2_EV_CTRL %s, not %d' % (
                int(r.value.integer) if r.success else 'unreadable', EV_CTRL_FULL)
        except Exception as e:
            return False, 'EKF2_EV_CTRL read failed: %s' % e

    def _set_mode(self, mode):
        try:
            rospy.wait_for_service('/mavros/set_mode', timeout=2.0)
            ok = rospy.ServiceProxy('/mavros/set_mode', self.SetMode)(custom_mode=mode).mode_sent
            return bool(ok), '%s %s' % (mode, 'sent' if ok else 'rejected by PX4')
        except Exception as e:
            return False, '%s failed: %s' % (mode, e)

    def _takeoff_sequence(self):
        """test_takeoff.sh's tested order: AUTO.TAKEOFF, arm, OFFBOARD."""
        try:
            self.text('NIDAR TAKEOFF: arming')
            ok, why = self._set_mode('AUTO.TAKEOFF')
            if not ok:
                self._takeoff_failed(why)
                return
            arm = rospy.ServiceProxy('/mavros/cmd/arming', self.CommandBool)
            for attempt in range(self.cfg['arm_attempts']):
                try:
                    arm(value=True)
                except Exception as e:
                    rospy.logwarn('[commander] arming call failed: %s', e)
                rospy.sleep(1.0)
                if self.s.get('armed'):
                    break
                rospy.logwarn('[commander] arming rejected (attempt %d, EKF2 aligning?)', attempt + 1)
            if not self.s.get('armed'):
                self._takeoff_failed('PX4 refused to arm (QGC/PX4 messages say why)')
                return
            rospy.sleep(self.cfg['offboard_delay_s'])
            # A pilot who moved the sticks during AUTO.TAKEOFF (COM_RC_OVERRIDE) has the vehicle:
            # never pull it back into OFFBOARD, and never land it from under them.
            if self.s.get('mode') not in TAKEOFF_MODES:
                self._takeoff_failed('pilot took over (mode %s); no mode will be requested'
                                     % self.s.get('mode'))
                return
            ok, why = self._set_mode('OFFBOARD')
            if not ok:
                # Armed in AUTO.TAKEOFF: PX4 climbs to MIS_TAKEOFF_ALT and holds. Land instead of
                # hovering with no mission in control.
                if self.s.get('mode') in TAKEOFF_MODES:
                    self._set_mode('AUTO.LAND')
                self._takeoff_failed('OFFBOARD rejected (%s): landing' % why)
                return
            rospy.logwarn('[commander] TAKEOFF: armed and in OFFBOARD; the mission tree has it')
            self.text('NIDAR TAKEOFF: OFFBOARD, mission running')
        finally:
            self.busy = False

    def _takeoff_failed(self, why):
        rospy.logerr('[commander] TAKEOFF failed: %s', why)
        self.text('NIDAR TAKEOFF FAILED: %s' % why, severity=3)

    # -- periodic ----------------------------------------------------------------------------

    def tick(self, _evt):
        now = time.time()
        self.s['fuel_alive'] = self._node_alive('/exploration_node')
        checks = readiness_checks(now, self.s, self.cfg)
        extra = []
        if self.cfg['extra_checks'] != 'off':
            extra = extra_checks(now, self.s, self.cfg)
            if self.cfg['extra_checks'] == 'block':
                checks, extra = checks + extra, []
        failed = [c for c in checks if not c[2]]
        ready, why = not failed, failed[0][3] if failed else ''
        ages = {k: round(now - t, 2) for k, t in self.s['seen'].items()}
        self.pub_status.publish(self.String(data=json.dumps({
            'ages': ages, 'ready': ready, 'reason': why, 'mission_phase': self.s.get('mission_phase'),
            'checks': [{'id': i, 'label': label, 'ok': bool(ok), 'detail': '' if ok else w}
                       for i, label, ok, w in checks] +
                      [{'id': i, 'label': label, 'ok': bool(ok), 'detail': '' if ok else w,
                        'level': 'warn'} for i, label, ok, w in extra],
            'armed': self.s.get('armed'), 'mode': self.s.get('mode'), 'ev_ctrl': self.s.get('ev_ctrl'),
            'battery_pct': self.s.get('battery_pct'), 'busy': self.busy})))

        phase = self.s.get('mission_phase')
        # A radio GCS that connects mid-flight learns the phase within 15 s and every survivor
        # within 10 s each (STATUSTEXT is sent only on change otherwise). About 5 bytes/s.
        if phase and (phase != self.reported_phase or now - self.phase_sent_at > 15):
            self.reported_phase, self.phase_sent_at = phase, now
            self.text('NIDAR ST %s' % phase)
        if self.survivor_texts and now - self.sv_sent_at > 10:
            ids = sorted(self.survivor_texts)
            self.sv_next = self.sv_next % len(ids)
            self.text(self.survivor_texts[ids[self.sv_next]])
            self.sv_next, self.sv_sent_at = self.sv_next + 1, now
        if not self.s.get('armed') and ((ready, why) != self.reported_ready or now - self.ready_sent_at > 30):
            self.reported_ready, self.ready_sent_at = (ready, why), now
            self.text('NIDAR RDY 1' if ready else 'NIDAR RDY 0 %s' % why)

    def _node_alive(self, name):
        try:
            import rosgraph
            state = rosgraph.Master(rospy.get_name()).getSystemState()
            return any(name in nodes for _topic, nodes in state[0])
        except Exception:
            return False


if __name__ == '__main__':
    rospy.init_node('mission_commander')
    MissionCommander()
    rospy.spin()
