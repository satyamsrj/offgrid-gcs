import test from 'node:test';
import assert from 'node:assert/strict';
import {
  banner, describeLog, holdButton, indicators, MAX_ROWS, pushSample, returnButton, toCsv,
  sensorRows, type Diag, type OperatorState, type Sample,
} from '../src/config/gpsDeniedStatus.ts';

const mission = (over: object = {}, age = 0.2): Diag['mission'] => ({
  phase: 'EXPLORATION', active: null, return_reason: null, safety_reason: null, relocalising: false,
  unsticking: false, fuel_recovering: false, lio_flow_err: 0, drift_m: 0.05, drift_win_err: 0.1,
  drift_thr: 0.5, age, ...over,
});
const op = (over: Partial<OperatorState> = {}): OperatorState => ({
  state: 'IDLE', held_s: null, max_hold_s: 60, on_timeout: 'return', can_hold: true, hold_block: '',
  can_return: true, return_block: '', last: '', ...over,
});
const slam = (level: 'full' | 'partial' | 'none' | null, age = 0.1) =>
  ({ level, weak_axis_deg: 90, info_min: 1, info_max: 2, points: 10, match_frac: 0.4, limit: 10, age });
const goodFlags = { attitude: true, velocity_horiz: true, velocity_vert: true, pos_horiz_rel: true, accel_error: false, const_pos_mode: false };
const levels = (d: Diag | null) => indicators(d).map((i) => i.level);

test('nothing received: every indicator unknown, no banner, no button', () => {
  for (const d of [null, {}]) {
    assert.deepEqual(levels(d), ['unknown', 'unknown', 'unknown']);
    assert.ok(indicators(d).every((i) => i.text === '--'));
    assert.equal(banner(d), null);
    assert.equal(holdButton(d).ok, false);
    assert.equal(returnButton(d).ok, false);
  }
});

test('good data is good, the same data gone old is unknown', () => {
  const at = (age: number): Diag => ({
    mission: mission({}, age), slam: slam('full', age), flow: { quality: 120, age }, ekf: { ...goodFlags, age } as unknown as Diag['ekf'],
  });
  assert.deepEqual(levels(at(0.1)), ['ok', 'ok', 'ok']);
  assert.deepEqual(levels(at(3.1)), ['unknown', 'unknown', 'unknown']);
  assert.deepEqual(levels(at(NaN)), ['unknown', 'unknown', 'unknown']);
});

test('null values are not good', () => {
  assert.equal(levels({ slam: slam(null) })[0], 'unknown');
  assert.equal(levels({ mission: mission({ drift_win_err: null }) })[0], 'unknown');
  assert.equal(levels({ flow: { quality: null, age: 0 } })[1], 'unknown');
  assert.equal(levels({ ekf: { ...goodFlags, attitude: null, age: 0 } as unknown as Diag['ekf'] })[2], 'unknown');
});

test('SLAM: drift, no grip, weak direction', () => {
  assert.equal(levels({ mission: mission({ relocalising: true }), slam: slam('full') })[0], 'bad');
  assert.equal(levels({ mission: mission({ drift_win_err: 0.6 }), slam: slam('full') })[0], 'bad');
  assert.equal(levels({ slam: slam('none') })[0], 'bad');
  assert.equal(levels({ slam: slam('partial') })[0], 'warn');
  assert.match(indicators({ slam: slam('partial') })[0].detail, /90°/);
});

test('EKF2 flags and ratios', () => {
  const e = (flags: object | null, ratios: object | null): Diag => ({
    ...(flags ? { ekf: { ...goodFlags, ...flags, age: 0 } as unknown as Diag['ekf'] } : {}),
    ...(ratios ? { ekf_ratios: { ...ratios, age: 0 } as unknown as Diag['ekf_ratios'] } : {}),
  });
  assert.equal(levels(e({ accel_error: true }, null))[2], 'bad');
  assert.equal(levels(e({ pos_horiz_rel: false }, { vel: 0.1 }))[2], 'bad');
  assert.equal(levels(e({}, { vel: 0.1, mag: 1.2 }))[2], 'bad');
  assert.equal(levels(e({}, { vel: 0.6 }))[2], 'warn');
  assert.equal(levels(e(null, { vel: null }))[2], 'unknown');
});

test('sensor card: missing and old values are UNAVAILABLE, one lost source changes one row', () => {
  assert.ok(sensorRows(null).every((r) => r.value === 'UNAVAILABLE' && r.level === 'unknown'));
  const d = (rangeAge: number): Diag => ({
    range: { m: 1.234, age: rangeAge }, localisation: { rejected: 0, age: 0 }, timesync: { rtt_ms: 2, offset_ms: 0, age: 0 },
    jetson: { temp_c: 60.4, cpu_pct: null, mem_pct: 40, disk_free_gb: null, age: 0 },
  });
  const v = (x: Diag) => Object.fromEntries(sensorRows(x).map((r) => [r.label, r.value]));
  assert.deepEqual([v(d(0)).Rangefinder, v(d(0))['Rejected positions'], v(d(0)).Jetson], ['1.23 m', '0', '60 °C · 40 % memory']);
  const lost = Object.entries(v(d(9))).filter(([k, x]) => x !== v(d(0))[k]);
  assert.deepEqual(lost, [['Rangefinder', 'UNAVAILABLE']]);
});

test('banner order', () => {
  const both = mission({ safety_reason: 'operator abort', return_reason: 'operator return', relocalising: true });
  assert.match(banner({ mission: both })!.text, /SAFETY LANDING: operator abort/);
  assert.match(banner({ mission: mission({ return_reason: 'mission budget' }) })!.text, /RETURNING TO PAD: mission budget/);
  assert.match(banner({ mission: mission({ operator: op({ state: 'HOLDING', held_s: 12 }) }) })!.text, /returns to the pad in 48 s/);
  assert.equal(banner({ mission: mission() }), null);
  assert.equal(banner({ mission: mission({ safety_reason: 'x' }, 9) }), null);
});

test('hold / resume / return follow the mission tree only', () => {
  const d = (o: Partial<OperatorState>): Diag => ({ mission: mission({ operator: op(o) }) });
  assert.equal(holdButton(d({})).ok, true);
  const no = holdButton(d({ can_hold: false, hold_block: 'the pilot has control' }));
  assert.equal(no.ok, false);
  assert.match(no.why, /pilot has control/);
  assert.deepEqual([holdButton(d({ state: 'HOLDING' })).mode, holdButton(d({ state: 'HOLDING' })).pending], ['resume', false]);
  assert.equal(holdButton(d({ state: 'HOLD_PENDING' })).pending, true);
  assert.equal(returnButton(d({ can_return: false, return_block: 'already returning' })).ok, false);
  assert.equal(holdButton({ mission: mission() }).ok, false);
});

test('recorder: 0, 1, 1800 and 1801 samples', () => {
  let rows: Sample[] = [];
  assert.equal(toCsv(['t', 'z'], rows), 't,z\r\n');
  for (let i = 0; i < MAX_ROWS + 1; i++) {
    rows = pushSample(rows, { t: i, z: i % 2 ? null : 1.5 });
    if (i === 0) assert.equal(rows.length, 1);
    if (i === MAX_ROWS - 1) assert.deepEqual([rows.length, rows[0].t], [MAX_ROWS, 0]);
  }
  assert.deepEqual([rows.length, rows[0].t, rows.at(-1)!.t], [MAX_ROWS, 1, MAX_ROWS]);
  const lines = toCsv(['t', 'z'], rows).trimEnd().split('\r\n');
  assert.deepEqual([lines.length, lines[1], lines[2]], [MAX_ROWS + 1, '1,', '2,1.5']);
});

test('CSV text is quoted and never a formula', () => {
  assert.equal(toCsv(['a', 'b', 'c'], [{ a: 'x,"y"', b: '=1+1', c: NaN }]), 'a,b,c\r\n"x,""y""",\'=1+1,\r\n');
});

test('logs: empty, text, large, binary', () => {
  const enc = new TextEncoder();
  assert.equal(describeLog('a.log', 0, new Uint8Array()).text, null);
  assert.equal(describeLog('a.log', 5, enc.encode('hello')).text, 'hello');
  assert.match(describeLog('a.log', 9e6, enc.encode('hello')).note, /first/);
  const ulg = describeLog('a.ulg', 100, new Uint8Array([0x55, 0x4c, 0x6f, 0x67, 1, 0x12, 0x35, 1]));
  assert.equal(ulg.text, null);
  assert.match(ulg.note, /cannot decode/);
  assert.equal(describeLog('a.txt', 3, new Uint8Array([65, 0, 66])).text, null);
});
