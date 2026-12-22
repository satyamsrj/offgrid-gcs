"""Optional diagnostics for the GCS: pure parsing, no ROS import, used by gcs_ros_bridge.py.

Every block carries the age of its own source. A source never heard is left out; a value that is
missing, not a number or malformed is None. Nothing here invents a value.
"""
import json
import math
import zlib


def num(v, nd=3):
    """v as a rounded float, or None for anything that is not a finite number."""
    if isinstance(v, bool) or v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return round(f, nd) if math.isfinite(f) else None


def flag(v):
    return v if isinstance(v, bool) else None


def text(v):
    return v if isinstance(v, str) and v else None


def parse_json(raw):
    try:
        d = json.loads(raw)
    except (TypeError, ValueError):
        return None
    return d if isinstance(d, dict) else None


def mission(raw):
    """/mission/bt_status (nidar_mission_bt)."""
    d = parse_json(raw)
    if d is None:
        return None
    est = d.get('drift_est')
    est = [num(v) for v in est[:2]] if isinstance(est, list) and len(est) >= 2 else [None, None]
    out = {'phase': text(d.get('phase')), 'active': text(d.get('active')),
           'return_reason': text(d.get('return_reason')), 'safety_reason': text(d.get('safety_reason')),
           'relocalising': flag(d.get('relocalising')), 'unsticking': flag(d.get('unsticking')),
           'fuel_recovering': flag(d.get('fuel_recovering')),
           'lio_flow_err': num(d.get('lio_flow_err')),
           'drift_m': None if None in est else round(math.hypot(*est), 3),
           'drift_win_err': num(d.get('drift_win_err')), 'drift_thr': num(d.get('drift_thr'))}
    op = d.get('operator')
    if isinstance(op, dict):            # only while operator_commands is switched on
        out['operator'] = {
            'state': text(op.get('state')), 'held_s': num(op.get('held_s'), 1),
            'max_hold_s': num(op.get('max_hold_s'), 1), 'on_timeout': text(op.get('on_timeout')),
            'can_hold': op.get('can_hold') is True, 'hold_block': text(op.get('hold_block')) or '',
            'can_return': op.get('can_return') is True,
            'return_block': text(op.get('return_block')) or '', 'last': text(op.get('last')) or ''}
    return out


def slam(data):
    """/Fast_LIO/degeneracy: grip of the LiDAR in the horizontal plane.

    level: full (both directions held), partial (one weak direction) or none. The limit comes with
    the message: it is FAST-LIO's own flow gate limit, not a tuned warning limit."""
    if data is None or len(data) < 8:
        return None
    v = [num(x) for x in data[:8]]
    lo, hi, wx, wy, zz, pts, frac, lim = v
    level = None
    if None not in (lo, hi, lim) and lim > 0:
        level = 'none' if hi < lim else 'partial' if lo < lim else 'full'
    heading = None
    if level == 'partial' and None not in (wx, wy):
        heading = round(math.degrees(math.atan2(wy, wx)) % 180.0, 0)
    return {'level': level, 'weak_axis_deg': heading, 'info_min': lo, 'info_max': hi,
            'info_z': zz, 'points': None if pts is None else int(pts), 'match_frac': frac,
            'limit': lim}


def health(raw):
    """/nidar/onboard/health (nidar_hardware jetson_health.py)."""
    d = parse_json(raw)
    if d is None:
        return None
    return {k: num(d.get(k), 1) for k in ('temp_c', 'cpu_pct', 'mem_pct', 'disk_free_gb')}


EKF_FLAGS = ('attitude', 'velocity_horiz', 'velocity_vert', 'pos_horiz_rel', 'pos_vert_agl',
             'const_pos_mode', 'accel_error')


def ekf(msg):
    """/mavros/estimator_status -> its flags by name."""
    return {k: flag(getattr(msg, k + '_status_flag', None)) for k in EKF_FLAGS}


class Diagnostics(object):
    """Latest value and arrival time per source."""

    def __init__(self):
        self.items = {}

    def put(self, key, value, now):
        if value is not None:
            self.items[key] = (value, now)

    def snapshot(self, now):
        """{key: {..., 'age': s}}, or None when no source was ever heard (the bridge then sends
        exactly the message it always sent)."""
        items = dict(self.items)
        if not items:
            return None
        return {k: dict(v, age=round(max(0.0, now - t), 2)) for k, (v, t) in items.items()}


def unpack_map(label, body):
    """(header dict, bytes of int8 cells) of map_compressor.py's message; ValueError if damaged."""
    head = parse_json(label)
    if head is None or head.get('v') != 1:
        raise ValueError('unknown compressed map header')
    w, h = head.get('width'), head.get('height')
    if not (isinstance(w, int) and isinstance(h, int) and 0 < w <= 20000 and 0 < h <= 20000):
        raise ValueError('bad map size %r x %r' % (w, h))
    try:
        d = zlib.decompressobj()
        raw = d.decompress(bytes(body), w * h + 1)
    except zlib.error as e:
        raise ValueError('damaged map data: %s' % e)
    if len(raw) != w * h:
        raise ValueError('map data does not match its size')
    return head, raw
