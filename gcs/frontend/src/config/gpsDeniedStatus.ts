// GPS-denied status rules, button rules and the telemetry recorder. Pure functions, no React:
// tested by tests/gpsDeniedStatus.test.ts. Rule for all of them: a value that is missing or old is
// "unknown", never good.

type N = number | null;
type Aged<T> = T & { age: number };

export interface OperatorState {
  state: 'IDLE' | 'HOLD_PENDING' | 'HOLDING' | null;
  held_s: N;
  max_hold_s: N;
  on_timeout: string | null;
  can_hold: boolean;
  hold_block: string;
  can_return: boolean;
  return_block: string;
  last: string;
}

/** The optional `diag` block of the hardware state (gcs/bridge/bridge_diag.py). */
export interface Diag {
  mission?: Aged<{
    phase: string | null; active: string | null;
    return_reason: string | null; safety_reason: string | null;
    relocalising: boolean | null; unsticking: boolean | null; fuel_recovering: boolean | null;
    lio_flow_err: N; drift_m: N; drift_win_err: N; drift_thr: N;
    operator?: OperatorState;
  }>;
  slam?: Aged<{ level: 'full' | 'partial' | 'none' | null; weak_axis_deg: N; info_min: N; info_max: N; points: N; match_frac: N; limit: N }>;
  flow?: Aged<{ quality: N }>;
  range?: Aged<{ m: N }>;
  localisation?: Aged<{ rejected: N }>;
  timesync?: Aged<{ rtt_ms: N; offset_ms: N }>;
  jetson?: Aged<{ temp_c: N; cpu_pct: N; mem_pct: N; disk_free_gb: N }>;
  ekf?: Aged<Record<string, boolean | null>>;
  ekf_ratios?: Aged<Record<string, N>>;
}

export type Level = 'ok' | 'warn' | 'bad' | 'unknown';
export interface Indicator { id: 'SLAM' | 'FLOW' | 'EKF2'; level: Level; text: string; detail: string }

export const FRESH_S = 3;
const FLOW_QUALITY_MIN = 50;       // nidar_slam flow_velocity.py quality_min: below it flow is not used
const EKF_NEEDED = ['attitude', 'velocity_horiz', 'velocity_vert', 'pos_horiz_rel'];
const EKF_BAD = ['accel_error', 'const_pos_mode'];

export function fresh<T extends { age: number }>(b: T | undefined | null, limit = FRESH_S): T | null {
  return b && Number.isFinite(b.age) && b.age >= 0 && b.age < limit ? b : null;
}

function slamIndicator(d: Diag | null): Indicator {
  const id = 'SLAM' as const;
  const m = fresh(d?.mission);
  const s = fresh(d?.slam);
  const drift = m?.drift_m === null || m?.drift_m === undefined ? '' : ` Drift estimate ${m.drift_m.toFixed(2)} m.`;
  if (m?.relocalising) return { id, level: 'bad', text: 'DRIFT', detail: `The mission tree is backing off after a localisation slip.${drift}` };
  if (s?.level === 'none') return { id, level: 'bad', text: 'NO GRIP', detail: `The LiDAR holds the position in no horizontal direction.${drift}` };
  if (m && m.drift_win_err !== null && m.drift_thr !== null && m.drift_win_err > m.drift_thr) {
    return { id, level: 'bad', text: 'DRIFT', detail: `LiDAR and optical flow disagree by ${m.drift_win_err.toFixed(2)} m (limit ${m.drift_thr.toFixed(2)} m).${drift}` };
  }
  if (s?.level === 'partial') {
    const axis = s.weak_axis_deg === null ? '' : ` along ${s.weak_axis_deg.toFixed(0)}°`;
    return { id, level: 'warn', text: 'WEAK', detail: `The LiDAR has little grip${axis}.${drift}` };
  }
  if (s?.level === 'full') return { id, level: 'ok', text: 'GOOD', detail: `The LiDAR holds the position in both horizontal directions.${drift}` };
  if (m && m.drift_win_err !== null && m.drift_thr !== null) {
    return { id, level: 'ok', text: 'NO DRIFT', detail: `No slip detected against optical flow. LiDAR grip is not reported.${drift}` };
  }
  return { id, level: 'unknown', text: '--', detail: 'UNAVAILABLE: the drone sends no SLAM quality.' };
}

function flowIndicator(d: Diag | null): Indicator {
  const id = 'FLOW' as const;
  const q = fresh(d?.flow, 1.5)?.quality;
  if (q === null || q === undefined) return { id, level: 'unknown', text: '--', detail: 'UNAVAILABLE: no optical flow. This is normal while the drone stands on the pad.' };
  return q >= FLOW_QUALITY_MIN
    ? { id, level: 'ok', text: String(q), detail: `Optical flow quality ${q} of 255.` }
    : { id, level: 'warn', text: String(q), detail: `Optical flow quality ${q} is below ${FLOW_QUALITY_MIN}: it is not used.` };
}

function ekfIndicator(d: Diag | null): Indicator {
  const id = 'EKF2' as const;
  const flags = fresh(d?.ekf);
  const ratios = fresh(d?.ekf_ratios);
  const rs = ratios
    ? Object.entries(ratios).filter((e): e is [string, number] => e[0] !== 'age' && typeof e[1] === 'number')
    : [];
  const worst = rs.length ? rs.reduce((a, b) => (b[1] > a[1] ? b : a)) : null;
  const w = worst ? ` Highest test ratio: ${worst[0]} ${worst[1].toFixed(2)}.` : '';
  const f = flags as Record<string, boolean | number | null> | null;
  const lost = f ? [...EKF_NEEDED.filter((k) => f[k] === false), ...EKF_BAD.filter((k) => f[k] === true)] : [];
  if (lost.length) return { id, level: 'bad', text: 'BAD', detail: `EKF2 reports: ${lost.join(', ')}.${w}` };
  if (worst && worst[1] > 1) return { id, level: 'bad', text: worst[1].toFixed(2), detail: `EKF2 rejects ${worst[0]}.${w}` };
  if (worst && worst[1] > 0.5) return { id, level: 'warn', text: worst[1].toFixed(2), detail: w.trim() };
  if (f && EKF_NEEDED.every((k) => f[k] === true)) return { id, level: 'ok', text: 'GOOD', detail: `All needed EKF2 estimates are valid.${w}` };
  if (worst) return { id, level: 'ok', text: worst[1].toFixed(2), detail: w.trim() };
  return { id, level: 'unknown', text: '--', detail: 'UNAVAILABLE: no EKF2 status.' };
}

export const indicators = (d: Diag | null): Indicator[] => [slamIndicator(d), flowIndicator(d), ekfIndicator(d)];

/** One line for the operator, the most serious first; null when there is nothing to say. */
export function banner(d: Diag | null): { level: 'warn' | 'bad'; text: string } | null {
  const m = fresh(d?.mission);
  if (m?.safety_reason) return { level: 'bad', text: `SAFETY LANDING: ${m.safety_reason}` };
  const slam = slamIndicator(d);
  if (slam.level === 'bad') return { level: 'bad', text: `SLAM ${slam.text}: ${slam.detail}` };
  if (m?.return_reason) return { level: 'warn', text: `RETURNING TO PAD: ${m.return_reason}` };
  if (m?.fuel_recovering) return { level: 'warn', text: 'PLANNER RESTART: the drone holds its position' };
  if (m?.unsticking) return { level: 'warn', text: 'BACKING OFF: the planner was stuck' };
  const op = m?.operator;
  if (op?.state === 'HOLDING') {
    const left = op.held_s !== null && op.max_hold_s !== null ? Math.max(0, Math.round(op.max_hold_s - op.held_s)) : null;
    const then = op.on_timeout === 'resume' ? 'resumes' : 'returns to the pad';
    return { level: 'warn', text: `HOLDING${left === null ? '' : ` · ${then} in ${left} s`}` };
  }
  return null;
}

// ─── Sensor card ────────────────────────────────────────────────────────────

export interface Row { label: string; value: string; level: Level }

/** Numbers from the diagnostics block. No warning colours for limits that were never measured. */
export function sensorRows(d: Diag | null): Row[] {
  const row = (label: string, value: string | null): Row =>
    value === null ? { label, value: 'UNAVAILABLE', level: 'unknown' } : { label, value, level: 'ok' };
  const n = (v: N | undefined, nd: number, unit: string) => (v === null || v === undefined ? null : `${v.toFixed(nd)} ${unit}`);
  const r = fresh(d?.range, 1.5);
  const l = fresh(d?.localisation);
  const t = fresh(d?.timesync);
  const j = fresh(d?.jetson);
  const jet = j ? [n(j.temp_c, 0, '°C'), n(j.cpu_pct, 0, '% CPU'), n(j.mem_pct, 0, '% memory'), n(j.disk_free_gb, 0, 'GB free')].filter(Boolean) : [];
  const [slam, flow, ekf] = indicators(d);
  const ind = (i: Indicator, label: string): Row => ({ label, value: i.level === 'unknown' ? 'UNAVAILABLE' : i.text, level: i.level });
  return [
    ind(slam, 'SLAM'),
    row('Rejected positions', l && l.rejected !== null ? String(l.rejected) : null),
    ind(flow, 'Optical flow'),
    row('Rangefinder', n(r?.m, 2, 'm')),
    ind(ekf, 'EKF2'),
    row('Jetson', jet.length ? jet.join(' · ') : null),
    row('Time sync round trip', n(t?.rtt_ms, 1, 'ms')),
  ];
}

// ─── Buttons ────────────────────────────────────────────────────────────────

export interface Allowed { ok: boolean; why: string }
const NO_OPERATOR = 'the drone has not offered this command (switched off on the drone, or no data from the mission tree)';

export function operatorOf(d: Diag | null): OperatorState | null {
  return fresh(d?.mission)?.operator ?? null;
}

export function holdButton(d: Diag | null): Allowed & { mode: 'hold' | 'resume'; pending: boolean } {
  const op = operatorOf(d);
  if (!op) return { ok: false, why: `Hold is not available: ${NO_OPERATOR}.`, mode: 'hold', pending: false };
  if (op.state === 'HOLDING' || op.state === 'HOLD_PENDING') {
    return { ok: true, why: 'Hand the drone back to the explorer', mode: 'resume', pending: op.state === 'HOLD_PENDING' };
  }
  return op.can_hold
    ? { ok: true, why: 'Stop and hold this position', mode: 'hold', pending: false }
    : { ok: false, why: `Hold is not available: ${op.hold_block || 'refused by the mission tree'}.`, mode: 'hold', pending: false };
}

export function returnButton(d: Diag | null): Allowed {
  const op = operatorOf(d);
  if (!op) return { ok: false, why: `Return is not available: ${NO_OPERATOR}.` };
  return op.can_return
    ? { ok: true, why: 'Fly back to the pad and land there' }
    : { ok: false, why: `Return is not available: ${op.return_block || 'refused by the mission tree'}.` };
}

export const OPERATOR_CHECKS = [
  { id: 'optics', label: 'LiDAR, flow lens and rangefinder are clean' },
  { id: 'distance', label: 'Everyone is at a safe distance' },
  { id: 'area', label: 'The area and the way through the door are clear' },
] as const;

// ─── Telemetry recorder (1 sample per second, CSV) ──────────────────────────

export const MAX_ROWS = 1800;
export type Sample = Record<string, string | number | null>;

/** The oldest row falls out at the limit. */
export function pushSample(rows: Sample[], s: Sample, max = MAX_ROWS): Sample[] {
  const next = rows.length >= max ? rows.slice(rows.length - max + 1) : rows.slice();
  next.push(s);
  return next;
}

/** Missing values are empty cells. Text that a spreadsheet would run as a formula is made harmless. */
export function toCsv(columns: string[], rows: Sample[]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v))) return '';
    if (typeof v === 'number') return String(v);
    const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\r\n') + '\r\n';
}

// ─── Log files ──────────────────────────────────────────────────────────────

export const LOG_LIMIT_BYTES = 2 * 1024 * 1024;

/** What a loaded log file is. A .ulg (or any binary file) is named, never shown as decoded. */
export function describeLog(name: string, size: number, head: Uint8Array): { text: string | null; note: string } {
  const kb = `${(size / 1024).toFixed(1)} kB`;
  if (size === 0) return { text: null, note: `${name} is empty.` };
  const ulog = head.length >= 7 && [0x55, 0x4c, 0x6f, 0x67, 0x01, 0x12, 0x35].every((b, i) => head[i] === b);
  if (ulog || /\.ulg$/i.test(name)) return { text: null, note: `${name} (${kb}) is a binary PX4 log. This screen cannot decode it: open it in PX4 Flight Review or PlotJuggler.` };
  if (head.subarray(0, 4096).includes(0)) return { text: null, note: `${name} (${kb}) is a binary file and is not shown.` };
  const text = new TextDecoder('utf-8').decode(head);
  return { text, note: size > head.length ? `${name} (${kb}): the first ${(head.length / 1024).toFixed(0)} kB are shown.` : `${name} (${kb})` };
}
