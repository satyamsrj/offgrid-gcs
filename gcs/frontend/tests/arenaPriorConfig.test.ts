// Run in the frontend folder:  node --test tests/arenaPriorConfig.test.ts   (Node 22.18+ / 24)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ENTRY_WALLS, TEMPLATE_PRIOR, arenaCorners, boxFromDrag, cellCount, entryGeometry, inwardHeading, loadStoredPrior,
  normHeading, normYaw, parsePrior, pickWall, placeEntry, priorFromArenaInfo, resizeCorner, rotateTo,
  setYaw, toCode, toJson, toYaml, validatePrior,
  type ArenaPriorConfig,
} from '../src/config/arenaPriorConfig.ts';

const cfg = (p: Partial<ArenaPriorConfig> = {}): ArenaPriorConfig => ({ ...TEMPLATE_PRIOR, ...p });
const close = (a: number, b: number, eps = 0.002) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const lineOf = (text: string, part: string) => text.split('\n').findIndex((l) => l.includes(part)) + 1;

// The layout in the plan, unchanged (it has no launch_pad).
const PLAN_SAMPLE = `nidar:
  arena:
    active: custom_arena
  arenas:
    custom_arena:
      model_pose: { x: 0.0, y: 0.0, z: 0.0, roll: 0.0, pitch: 0.0, yaw: 0.0 }
      bounds: { x_min: -7.5, x_max: 7.5, y_min: -7.5, y_max: 7.5 }
      wall_height: 3.0
      entry:
        wall: south
        line: -7.5
        center: { x: 0.0, y: -7.5 }
        width: 1.9
        approach_heading_deg: 90.0
arena_grid:
  origin_x: -7.0
  origin_y: -7.0
  cell_size: 2.0
  cells_x: 7
  cells_y: 7
flight_envelope:
  z_slice_min: 0.3
  z_slice_max: 1.9
  z_cruise: 1.5
  margin_m: 0.2
`;

test('the plan sample parses to the template', () => {
  const r = parsePrior(PLAN_SAMPLE, 'yaml');
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.config, TEMPLATE_PRIOR);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0].message, /launch_pad/);
});

test('generated YAML keeps the plan layout', () => {
  const out = toYaml(TEMPLATE_PRIOR).split('\n').filter((l) => !l.startsWith('#'));
  const want = PLAN_SAMPLE.split('\n');
  const pad = out.findIndex((l) => l === '  launch_pad:');
  assert.equal(out[pad + 1], '    center: { x: 0.0, y: -8.5 }');
  out.splice(pad, 2);
  assert.deepEqual(out, want);
});

test('YAML and JSON round trip, all walls and several yaws', () => {
  for (const entryWall of ['south', 'north', 'east', 'west'] as const) {
    for (const arenaYawDeg of [0, 5, -35, 90, 180, 123.456]) {
      const c = cfg({
        arenaName: 'hall_2', lengthX: 21.35, breadthY: 12.4, heightZ: 2.54, originX: 3.215, originY: -4.1,
        arenaYawDeg, entryWall, entryOffsetM: -1.25, entryWidthM: 1.1,
        approachHeadingDeg: inwardHeading(entryWall, arenaYawDeg),
        cellSize: 1.5, cellsX: 14, cellsY: 8, padX: -6.93, padY: -12.5, floorZ: 0.4, cruiseZ: 1.45, ceilingZ: 2.1,
      });
      for (const f of ['yaml', 'json'] as const) {
        const r = parsePrior(toCode(c, f), f);
        assert.deepEqual(r.errors, [], `${f} ${entryWall} ${arenaYawDeg}`);
        for (const k of Object.keys(c) as (keyof ArenaPriorConfig)[]) {
          if (typeof c[k] === 'number') close(r.config![k] as number, c[k] as number);
          else assert.equal(r.config![k], c[k]);
        }
      }
    }
  }
});

test('syntax errors name the line', () => {
  const y = toYaml(TEMPLATE_PRIOR);
  const cases: [string, string, string, RegExp][] = [
    ['wall_height: 3.0', 'wall_height 3.0', 'wall_height', /key: value/],
    ['wall_height: 3.0', '\twall_height: 3.0', 'wall_height', /tabs/],
    ['wall_height: 3.0', ' wall_height: 3.0', 'wall_height', /indentation/],
    ['y_max: 7.5 }', 'y_max: 7.5', 'bounds', /"}" is missing/],
    ['cells_x: 7', 'cells_x: 7\n  cells_x: 8', 'cells_x: 8', /given twice/],
    ['cells_x: 7', '- 7', '- 7', /lists/],
    ['wall_height: 3.0', 'wall_height: [3.0]', 'wall_height', /lists/],
    ['wall_height: 3.0', 'wall_height: &h 3.0', 'wall_height', /not supported/],
  ];
  for (const [from, to, at, re] of cases) {
    const text = y.replace(from, to);
    const r = parsePrior(text, 'yaml');
    assert.equal(r.config, null, to);
    assert.equal(r.errors[0].line, lineOf(text, at), to);
    assert.match(r.errors[0].message, re, to);
  }
});

test('type and range errors name the line', () => {
  const cases: [string, string, RegExp][] = [
    ['wall_height: 3.0', 'wall_height: high', /must be a number/],
    ['wall_height: 3.0', 'wall_height:', /must be a number/],
    ['wall_height: 3.0', 'wall_height: 99', /height must be/],
    ['wall: south', 'wall: left', /south, north, east or west/],
    ['z_cruise: 1.5', 'z_cruise: 2.5', /above cruise/],
    ['cells_x: 7', 'cells_x: 7.5', /whole number/],
    ['cells_y: 7', 'cells_y: 9', /larger than the arena/],
    ['width: 1.9', 'width: 40', /wider than/],
    ['yaw: 0.0', 'yaw: 90.0', /radians/],
    ['roll: 0.0', 'roll: 0.2', /only yaw/],
    ['x_min: -7.5', 'x_min: 8.5', /larger than x_min/],
  ];
  for (const f of ['yaml', 'json'] as const) {
    for (const [from, to, re] of cases) {
      if (f === 'json' && to === 'wall_height:') continue;
      const conv = (s: string) => (f === 'yaml' ? s : s
        .replace(/^(\w+)/, '"$1"')
        .replace(/: (south|left|high)$/, ': "$1"')
        .replace(/(-?\d+)\.0$/, '$1'));
      const src = toCode(TEMPLATE_PRIOR, f);
      assert.ok(src.includes(conv(from)), `${f}: ${conv(from)}`);
      const text = src.replace(conv(from), conv(to));
      const r = parsePrior(text, f);
      assert.equal(r.config, null, `${f}: ${to}`);
      const hit = r.errors.find((e) => re.test(e.message));
      assert.ok(hit, `${f}: ${to} -> ${JSON.stringify(r.errors)}`);
      assert.ok(hit.line !== null && hit.line >= 1, `${f}: ${to} has no line`);
    }
  }
  const text = toYaml(TEMPLATE_PRIOR).replace('wall_height: 3.0', 'wall_height: 99');
  assert.equal(parsePrior(text, 'yaml').errors[0].line, lineOf(text, 'wall_height'));
});

test('missing keys and unknown arena are errors, extra keys are warnings', () => {
  const y = toYaml(TEMPLATE_PRIOR);
  assert.match(parsePrior(y.replace(/ +width: 1.9\n/, ''), 'yaml').errors[0].message, /entry.width is missing/);
  assert.match(parsePrior(y.replace('active: custom_arena', 'active: other'), 'yaml').errors[0].message, /no "other"/);
  assert.match(parsePrior('', 'yaml').errors[0].message, /missing/);
  const extra = y.replace('wall_height: 3.0', 'mesh_scale: 0.001\n      wall_height: 3.0');
  const r = parsePrior(extra, 'yaml');
  assert.deepEqual(r.config, TEMPLATE_PRIOR);
  assert.equal(r.warnings[0].line, lineOf(extra, 'mesh_scale'));
});

test('moving the bounds in the text wins over the values that follow from them', () => {
  const text = toYaml(TEMPLATE_PRIOR).replace('y_min: -7.5', 'y_min: -9.5');
  const r = parsePrior(text, 'yaml');
  assert.deepEqual(r.errors, []);
  assert.equal(r.config!.breadthY, 17);
  assert.equal(r.config!.originY, -1);
  assert.ok(r.warnings.some((w) => w.line === lineOf(text, 'line: -7.5') && /entry.line/.test(w.message)));
});

test('bad JSON gives a line', () => {
  const text = toJson(TEMPLATE_PRIOR).replace('"wall_height": 3,', '"wall_height": 3');
  const r = parsePrior(text, 'json');
  assert.equal(r.config, null);
  close(r.errors[0].line!, lineOf(text, '"wall_height"'), 1);
  assert.equal(parsePrior('[1]', 'json').config, null);
  assert.equal(parsePrior('{', 'json').config, null);
});

test('angles and cells', () => {
  assert.equal(normYaw(190), -170);
  assert.equal(normYaw(-180), 180);
  assert.equal(normYaw(180), 180);
  assert.equal(normHeading(-90), 270);
  assert.equal(normHeading(360), 0);
  assert.equal(inwardHeading('south', 0), 90);
  assert.equal(inwardHeading('west', -10), 350);
  assert.equal(cellCount(15, 2), 7);
  assert.equal(cellCount(0.3, 0.1), 3);
});

test('drag box snaps to the cell size', () => {
  const c = boxFromDrag(TEMPLATE_PRIOR, { x: 7.8, y: 9.1 }, { x: -4.3, y: -0.4 })!;
  assert.deepEqual([c.lengthX, c.breadthY, c.originX, c.originY], [12, 10, 2, 5]);
  assert.deepEqual([c.cellsX, c.cellsY], [6, 5]);
  assert.deepEqual([c.padX, c.padY], [2, -1]);
  assert.deepEqual(validatePrior(c).errors, []);
  assert.equal(boxFromDrag(TEMPLATE_PRIOR, { x: 0, y: 0 }, { x: 0.4, y: 9 }), null);
});

test('resizing a corner keeps the opposite corner, also when rotated', () => {
  for (const yaw of [0, 30, -125]) {
    const c = setYaw(cfg({ lengthX: 14, breadthY: 10, cellsY: 5, padY: -6 }), yaw);
    for (let i = 0; i < 4; i++) {
      const before = arenaCorners(c);
      const target = { x: before[i].x * 1.5, y: before[i].y * 1.5 };
      const n = resizeCorner(c, i, target);
      const after = arenaCorners(n);
      const opp = (i + 2) % 4;
      close(after[opp].x, before[opp].x); close(after[opp].y, before[opp].y);
      assert.ok(n.lengthX > c.lengthX && n.breadthY > c.breadthY);
      assert.deepEqual(validatePrior(n).errors, []);
      const e = entryGeometry(n);
      close(Math.hypot(n.padX - e.center.x, n.padY - e.center.y), 1, 0.01);
    }
  }
});

test('rotating turns the heading and the pad with the arena', () => {
  const c = rotateTo(TEMPLATE_PRIOR, { x: -10, y: 0.2 });
  assert.equal(c.arenaYawDeg, 90);
  assert.equal(c.approachHeadingDeg, 180);
  close(c.padX, 8.5); close(c.padY, 0);
  assert.equal(setYaw(c, 0).approachHeadingDeg, 90);
  close(setYaw(c, 0).padY, -8.5);
});

test('clicking a wall picks it and sets entry, heading and pad', () => {
  assert.equal(pickWall(TEMPLATE_PRIOR, { x: 0, y: 0 }, 0.5), null);
  const hit = pickWall(TEMPLATE_PRIOR, { x: 7.7, y: 3.04 }, 0.5)!;
  assert.equal(hit.wall, 'east');
  const c = placeEntry(TEMPLATE_PRIOR, hit.wall, hit.offset);
  assert.deepEqual([c.entryWall, c.entryOffsetM, c.approachHeadingDeg, c.padX, c.padY], ['east', 3, 180, 8.5, 3]);
  assert.equal(placeEntry(TEMPLATE_PRIOR, 'south', 99).entryOffsetM, 6.55);   // stays inside the wall
});

test('defaults come from the backend arena and name what it lacks', () => {
  const info = {
    name: 'maze15', bounds: { x_min: -7.5, x_max: 7.5, y_min: -7.5, y_max: 7.5 },
    entry: { x: -6.93, y: -7.5 }, launch_pad: { x: -6.93, y: -8.5 },
    grid: { originX: -7, originY: -7, cellSize: 2, cellsX: 7, cellsY: 7 },
  };
  const a = priorFromArenaInfo(info);
  assert.equal(a.config.arenaName, 'maze15');
  assert.deepEqual([a.config.entryWall, a.config.entryOffsetM, a.config.padX, a.config.padY], ['south', -6.93, -6.93, -8.5]);
  assert.ok(a.assumed.includes('height') && a.assumed.includes('entry width'));
  const b = priorFromArenaInfo({
    ...info, wall_height: 2.6, cruise_altitude: 1.5, entry_detail: { wall: 'south', width: 0.86, approach_heading_deg: 90 },
  });
  assert.equal(b.config.heightZ, 2.6);
  assert.equal(b.config.entryWidthM, 0.86);
  assert.deepEqual(b.assumed, ['floor', 'ceiling', 'margin']);
  assert.deepEqual(validatePrior(b.config).errors, []);
});

test('stored configs are checked on the way in', () => {
  assert.deepEqual(loadStoredPrior(JSON.stringify(TEMPLATE_PRIOR)), TEMPLATE_PRIOR);
  assert.equal(loadStoredPrior(null), null);
  assert.equal(loadStoredPrior('{oops'), null);
  assert.equal(loadStoredPrior('{}'), null);
  assert.equal(loadStoredPrior(JSON.stringify({ ...TEMPLATE_PRIOR, lengthX: 'wide' })), null);
  assert.equal(loadStoredPrior(JSON.stringify({ ...TEMPLATE_PRIOR, padX: null })), null);
});

test('a drawn or resized box always keeps its entry inside the wall, for any entry width', () => {
  for (const w of [1.039, 1.9, 0.777, 0.1]) {
    for (const wall of ENTRY_WALLS) {
      const c = placeEntry({ ...TEMPLATE_PRIOR, entryWidthM: w }, wall, 99);
      assert.deepEqual(validatePrior(c).errors, []);
      const box = boxFromDrag(c, { x: 0, y: 0 }, { x: 4, y: 4 })!;
      assert.deepEqual(validatePrior(box).errors, [], `${wall} ${w}`);
      assert.deepEqual(validatePrior(resizeCorner(c, 2, { x: -4, y: -4 })).errors, [], `${wall} ${w}`);
    }
  }
});
