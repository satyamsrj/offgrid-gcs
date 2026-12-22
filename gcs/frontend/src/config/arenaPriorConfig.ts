/**
 * Prior-arena description for the GPS-denied planner: schema, YAML / JSON text, strict parser with
 * line numbers, validator, and the geometry the map overlays and the grid-select tool share.
 *
 * Frames: `world` is the local arena frame (metres, +X east, +Y north). The arena box, the entry
 * and the grid are written BEFORE the arena yaw, which turns them about the arena centre
 * (originX, originY). The launch pad and the approach heading are plain world values.
 *
 * A prior is a drawing aid of the GCS. Nothing on the drone reads it.
 */
import type { ArenaInfo } from '@/store';
import type { OccupancyGrid } from '@/types';

export type EntryWall = 'south' | 'north' | 'east' | 'west';
export type CodeFormat = 'yaml' | 'json';

export interface ArenaPriorConfig {
  arenaName: string;
  lengthX: number;
  breadthY: number;
  heightZ: number;
  floorZ: number;
  cruiseZ: number;
  ceilingZ: number;
  originX: number;
  originY: number;
  arenaYawDeg: number;          // -180..180
  entryWall: EntryWall;
  entryOffsetM: number;         // along the wall from its middle, + = east / north
  entryWidthM: number;
  approachHeadingDeg: number;   // world heading, 0..360, +X = 0, +Y = 90
  cellSize: number;
  cellsX: number;
  cellsY: number;
  padX: number;
  padY: number;
  wallMarginM: number;
}

/** `line` is 1-based in the edited text; null when the problem has no single line. */
export interface ConfigIssue {
  line: number | null;
  message: string;
}

export interface ParseResult {
  config: ArenaPriorConfig | null;   // null when there is any error
  errors: ConfigIssue[];
  warnings: ConfigIssue[];
}

export interface Pt { x: number; y: number }

export const ENTRY_WALLS: EntryWall[] = ['south', 'north', 'east', 'west'];
export const PAD_STANDOFF_M = 1.0;   // grid select puts the pad this far outside the entry
const NAME_RE = /^[a-z][a-z0-9_]{0,47}$/;
const DEG = Math.PI / 180;

/** Template used until the backend arena is known. Not a measurement of any real arena. */
export const TEMPLATE_PRIOR: ArenaPriorConfig = {
  arenaName: 'custom_arena',
  lengthX: 15, breadthY: 15, heightZ: 3,
  floorZ: 0.3, cruiseZ: 1.5, ceilingZ: 1.9,
  originX: 0, originY: 0, arenaYawDeg: 0,
  entryWall: 'south', entryOffsetM: 0, entryWidthM: 1.9, approachHeadingDeg: 90,
  cellSize: 2, cellsX: 7, cellsY: 7,
  padX: 0, padY: -8.5,
  wallMarginM: 0.2,
};

// ─── Small maths ──────────────────────────────────────────────

const r3 = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? 0 : r;            // no "-0"
};
export const normYaw = (deg: number) => {
  const d = r3(((deg + 180) % 360 + 360) % 360 - 180);
  return d === -180 ? 180 : d;
};
export const normHeading = (deg: number) => r3((deg % 360 + 360) % 360) % 360;
const near = (a: number, b: number, eps = 0.0015) => Math.abs(a - b) <= eps;

export function cellCount(length: number, cell: number): number {
  if (!(cell > 0) || !(length > 0)) return 1;
  return Math.max(1, Math.floor(length / cell + 1e-6));
}

const isNS = (w: EntryWall) => w === 'south' || w === 'north';
export const wallLength = (c: ArenaPriorConfig, w: EntryWall = c.entryWall) => (isNS(w) ? c.lengthX : c.breadthY);

/** Heading that flies straight in through `wall`. */
export function inwardHeading(wall: EntryWall, yawDeg: number): number {
  const base = { south: 90, north: 270, east: 180, west: 0 }[wall];
  return normHeading(base + yawDeg);
}

// ─── Geometry (world frame) ───────────────────────────────────

/** Arena-frame offset from the centre -> world. */
export function toWorld(c: ArenaPriorConfig, lx: number, ly: number): Pt {
  const a = c.arenaYawDeg * DEG, cs = Math.cos(a), sn = Math.sin(a);
  return { x: c.originX + lx * cs - ly * sn, y: c.originY + lx * sn + ly * cs };
}
export function toLocal(c: ArenaPriorConfig, p: Pt): Pt {
  const a = c.arenaYawDeg * DEG, cs = Math.cos(a), sn = Math.sin(a);
  const dx = p.x - c.originX, dy = p.y - c.originY;
  return { x: dx * cs + dy * sn, y: -dx * sn + dy * cs };
}

/** SW, SE, NE, NW (before yaw), turned into the world. */
export function arenaCorners(c: ArenaPriorConfig): Pt[] {
  const l = c.lengthX / 2, b = c.breadthY / 2;
  return [toWorld(c, -l, -b), toWorld(c, l, -b), toWorld(c, l, b), toWorld(c, -l, b)];
}

function wallPointLocal(c: ArenaPriorConfig, along: number, out = 0): Pt {
  const l = c.lengthX / 2, b = c.breadthY / 2;
  switch (c.entryWall) {
    case 'south': return { x: along, y: -b - out };
    case 'north': return { x: along, y: b + out };
    case 'east': return { x: l + out, y: along };
    case 'west': return { x: -l - out, y: along };
  }
}

/** Entry opening: its centre and two jambs, plus a point `out` metres outside the wall. */
export function entryGeometry(c: ArenaPriorConfig, out = PAD_STANDOFF_M) {
  const w = (along: number, o = 0) => {
    const p = wallPointLocal(c, along, o);
    return toWorld(c, p.x, p.y);
  };
  const h = c.entryWidthM / 2;
  return {
    center: w(c.entryOffsetM),
    a: w(c.entryOffsetM - h),
    b: w(c.entryOffsetM + h),
    outside: w(c.entryOffsetM, out),
  };
}

export const rotateHandle = (c: ArenaPriorConfig): Pt => toWorld(c, 0, c.breadthY / 2 + 1.5);
export const gridOrigin = (c: ArenaPriorConfig): Pt => ({
  x: r3(c.originX - (c.cellsX * c.cellSize) / 2),
  y: r3(c.originY - (c.cellsY * c.cellSize) / 2),
});

/**
 * An all-unknown (-1) grid to draw a prior on while there is no live map. Fixed about the world
 * origin, so an edit does not move the view; it only grows, in 10 m steps.
 */
export function planningCanvas(c: ArenaPriorConfig): OccupancyGrid {
  const reach = Math.max(...arenaCorners(c).flatMap((p) => [Math.abs(p.x), Math.abs(p.y)]), Math.abs(c.padX), Math.abs(c.padY));
  const half = Math.max(20, Math.ceil((reach + 4) / 10) * 10);
  const n = 80;
  return {
    meta: { width: n, height: n, resolution: (2 * half) / n, originX: -half, originY: -half },
    data: new Int8Array(n * n).fill(-1),
    timestamp: 0,
  };
}

export function describePrior(c: ArenaPriorConfig): string {
  const n = (v: number) => String(r3(v));
  return `${n(c.lengthX)} × ${n(c.breadthY)} × ${n(c.heightZ)} m · ${n(c.lengthX * c.breadthY)} m² · `
    + `${n(c.arenaYawDeg)}° · ${c.cellsX}×${c.cellsY} cells`;
}

// ─── Grid-select edits (pure: config + pointer position -> config) ──

function clampOffset(c: ArenaPriorConfig, offset: number): number {
  // Rounded down to whole mm: rounding up would push the entry past the wall end.
  const lim = Math.floor(Math.max(0, wallLength(c) / 2 - c.entryWidthM / 2) * 1000 + 1e-6) / 1000;
  return r3(Math.max(-lim, Math.min(lim, offset)));
}

function refit(c: ArenaPriorConfig): ArenaPriorConfig {
  const next = { ...c, cellsX: cellCount(c.lengthX, c.cellSize), cellsY: cellCount(c.breadthY, c.cellSize) };
  return { ...next, entryOffsetM: clampOffset(next, next.entryOffsetM) };
}

/** A new north-aligned box between two dragged points, snapped to the cell size. */
export function boxFromDrag(c: ArenaPriorConfig, p: Pt, q: Pt): ArenaPriorConfig | null {
  const s = c.cellSize;
  const snap = (v: number) => Math.round(v / s) * s;
  const x0 = snap(Math.min(p.x, q.x)), x1 = snap(Math.max(p.x, q.x));
  const y0 = snap(Math.min(p.y, q.y)), y1 = snap(Math.max(p.y, q.y));
  if (x1 - x0 < s - 1e-9 || y1 - y0 < s - 1e-9) return null;
  const box = refit({
    ...c,
    lengthX: r3(x1 - x0), breadthY: r3(y1 - y0),
    originX: r3((x0 + x1) / 2), originY: r3((y0 + y1) / 2),
    arenaYawDeg: 0,
  });
  return placeEntry(box, box.entryWall, box.entryOffsetM);
}

/** Move one corner (index as in arenaCorners); the opposite corner stays where it is. */
export function resizeCorner(c: ArenaPriorConfig, corner: number, p: Pt): ArenaPriorConfig {
  const s = c.cellSize;
  const sx = corner === 1 || corner === 2 ? 1 : -1;
  const sy = corner >= 2 ? 1 : -1;
  const l = toLocal(c, p);
  const fx = (-sx * c.lengthX) / 2, fy = (-sy * c.breadthY) / 2;   // the fixed corner
  const len = Math.max(1, Math.round((sx * (l.x - fx)) / s)) * s;
  const bre = Math.max(1, Math.round((sy * (l.y - fy)) / s)) * s;
  const centre = toWorld(c, fx + (sx * len) / 2, fy + (sy * bre) / 2);
  const before = entryGeometry(c).center;
  const next = refit({
    ...c, lengthX: r3(len), breadthY: r3(bre), originX: r3(centre.x), originY: r3(centre.y),
  });
  const after = entryGeometry(next).center;   // the pad keeps its place relative to the entry
  return { ...next, padX: r3(c.padX + after.x - before.x), padY: r3(c.padY + after.y - before.y) };
}

export function setYaw(c: ArenaPriorConfig, yawDeg: number): ArenaPriorConfig {
  const yaw = normYaw(yawDeg);
  const delta = yaw - c.arenaYawDeg;
  const pad = toLocal(c, { x: c.padX, y: c.padY });
  const next = { ...c, arenaYawDeg: yaw, approachHeadingDeg: normHeading(c.approachHeadingDeg + delta) };
  const p = toWorld(next, pad.x, pad.y);
  return { ...next, padX: r3(p.x), padY: r3(p.y) };
}

/** Turn the arena so its rotation handle points at `p`, in 5 degree steps. */
export function rotateTo(c: ArenaPriorConfig, p: Pt): ArenaPriorConfig {
  const deg = Math.atan2(p.y - c.originY, p.x - c.originX) / DEG - 90;
  return setYaw(c, Math.round(deg / 5) * 5);
}

/** The wall within `tol` metres of `p`, and how far along it from the middle. */
export function pickWall(c: ArenaPriorConfig, p: Pt, tol: number): { wall: EntryWall; offset: number } | null {
  const l = toLocal(c, p);
  const hx = c.lengthX / 2, hy = c.breadthY / 2;
  const cand: { wall: EntryWall; d: number; offset: number; half: number }[] = [
    { wall: 'south', d: Math.abs(l.y + hy), offset: l.x, half: hx },
    { wall: 'north', d: Math.abs(l.y - hy), offset: l.x, half: hx },
    { wall: 'east', d: Math.abs(l.x - hx), offset: l.y, half: hy },
    { wall: 'west', d: Math.abs(l.x + hx), offset: l.y, half: hy },
  ];
  const best = cand
    .filter((k) => k.d <= tol && Math.abs(k.offset) <= k.half + tol)
    .sort((a, b) => a.d - b.d)[0];
  return best ? { wall: best.wall, offset: best.offset } : null;
}

/** Put the entry on a wall, face the approach inwards and set the pad just outside it. */
export function placeEntry(c: ArenaPriorConfig, wall: EntryWall, offset: number): ArenaPriorConfig {
  const next: ArenaPriorConfig = { ...c, entryWall: wall, approachHeadingDeg: inwardHeading(wall, c.arenaYawDeg) };
  next.entryOffsetM = clampOffset(next, Math.round(offset * 10) / 10);
  const pad = entryGeometry(next).outside;
  return { ...next, padX: r3(pad.x), padY: r3(pad.y) };
}

// ─── Defaults from the backend arena ──────────────────────────

/** Config from GET /api/simulation/arena. `assumed` names what the backend did not provide. */
export function priorFromArenaInfo(info: ArenaInfo): { config: ArenaPriorConfig; assumed: string[] } {
  const T = TEMPLATE_PRIOR;
  const assumed: string[] = [];
  const have = <V,>(v: V | null | undefined, fallback: V, what: string): V => {
    if (v === null || v === undefined) { assumed.push(what); return fallback; }
    return v;
  };
  const b = info.bounds;
  const e = info.entry_detail;
  const lengthX = r3(b.x_max - b.x_min), breadthY = r3(b.y_max - b.y_min);
  const cx = r3((b.x_min + b.x_max) / 2), cy = r3((b.y_min + b.y_max) / 2);
  const dist: Record<EntryWall, number> = {
    south: Math.abs(info.entry.y - b.y_min), north: Math.abs(info.entry.y - b.y_max),
    east: Math.abs(info.entry.x - b.x_max), west: Math.abs(info.entry.x - b.x_min),
  };
  const nearest = [...ENTRY_WALLS].sort((p, q) => dist[p] - dist[q])[0];
  const wall = ENTRY_WALLS.includes(e?.wall as EntryWall) ? (e!.wall as EntryWall) : nearest;
  const slug = info.name.toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 48);
  const grid = info.grid as ArenaInfo['grid'] | undefined;
  const cellSize = have(grid?.cellSize, T.cellSize, 'grid');
  const config: ArenaPriorConfig = {
    ...T,
    arenaName: slug || T.arenaName,
    lengthX, breadthY, originX: cx, originY: cy, arenaYawDeg: 0,
    heightZ: have(info.wall_height, T.heightZ, 'height'),
    cruiseZ: have(info.cruise_altitude, T.cruiseZ, 'cruise'),
    entryWall: wall,
    entryOffsetM: r3(isNS(wall) ? info.entry.x - cx : info.entry.y - cy),
    entryWidthM: have(e?.width, T.entryWidthM, 'entry width'),
    approachHeadingDeg: normHeading(e?.approach_heading_deg ?? inwardHeading(wall, 0)),
    cellSize,
    cellsX: grid?.cellsX ?? cellCount(lengthX, cellSize),
    cellsY: grid?.cellsY ?? cellCount(breadthY, cellSize),
    padX: r3(info.launch_pad.x), padY: r3(info.launch_pad.y),
  };
  assumed.push('floor', 'ceiling', 'margin');   // no arena endpoint field for these
  return { config, assumed };
}

// ─── Validation ───────────────────────────────────────────────

type FieldIssue = { field: keyof ArenaPriorConfig; message: string };

export function validatePrior(c: ArenaPriorConfig): { errors: FieldIssue[]; warnings: FieldIssue[] } {
  const errors: FieldIssue[] = [];
  const warnings: FieldIssue[] = [];
  const err = (field: keyof ArenaPriorConfig, message: string) => errors.push({ field, message });
  const range = (field: keyof ArenaPriorConfig, label: string, lo: number, hi: number, unit = ' m') => {
    const v = c[field] as number;
    if (typeof v !== 'number' || !Number.isFinite(v)) { err(field, `${label} must be a number`); return false; }
    if (v < lo || v > hi) { err(field, `${label} must be ${lo} to ${hi}${unit}`); return false; }
    return true;
  };

  if (!NAME_RE.test(c.arenaName)) {
    err('arenaName', 'name must start with a letter and use only a-z, 0-9 and _ (48 characters at most)');
  }
  const okL = range('lengthX', 'length', 1, 200);
  const okB = range('breadthY', 'breadth', 1, 200);
  const okH = range('heightZ', 'height', 0.5, 30);
  range('originX', 'origin X', -1000, 1000);
  range('originY', 'origin Y', -1000, 1000);
  range('arenaYawDeg', 'arena yaw', -180, 180, '°');
  range('approachHeadingDeg', 'approach heading', 0, 360, '°');
  range('padX', 'launch pad X', -1000, 1000);
  range('padY', 'launch pad Y', -1000, 1000);
  if (!ENTRY_WALLS.includes(c.entryWall)) err('entryWall', 'entry wall must be south, north, east or west');

  const okF = range('floorZ', 'floor', 0, 30);
  const okC = range('cruiseZ', 'cruise', 0, 30);
  const okT = range('ceilingZ', 'ceiling', 0, 30);
  if (okF && okC && c.cruiseZ <= c.floorZ) err('cruiseZ', 'cruise must be above the floor limit');
  if (okC && okT && c.ceilingZ <= c.cruiseZ) err('ceilingZ', 'ceiling must be above cruise');
  if (okT && okH && c.ceilingZ > c.heightZ) err('ceilingZ', 'ceiling must not be above the wall height');

  if (range('entryWidthM', 'entry width', 0.1, 200) && okL && okB && ENTRY_WALLS.includes(c.entryWall)) {
    const len = wallLength(c);
    if (c.entryWidthM > len) err('entryWidthM', `entry is wider than the ${c.entryWall} wall (${r3(len)} m)`);
    else if (!Number.isFinite(c.entryOffsetM)) err('entryOffsetM', 'entry offset must be a number');
    else if (Math.abs(c.entryOffsetM) + c.entryWidthM / 2 > len / 2 + 1e-6) {
      err('entryOffsetM', `entry runs past the end of the ${c.entryWall} wall`);
    }
  }
  if (range('wallMarginM', 'wall margin', 0, 10) && okL && okB && 2 * c.wallMarginM >= Math.min(c.lengthX, c.breadthY)) {
    err('wallMarginM', 'wall margin leaves no room inside the arena');
  }
  if (range('cellSize', 'cell size', 0.1, 50)) {
    for (const [f, label, len, ok] of [
      ['cellsX', 'cells X', c.lengthX, okL], ['cellsY', 'cells Y', c.breadthY, okB],
    ] as const) {
      const v = c[f];
      if (!Number.isInteger(v) || v < 1 || v > 200) err(f, `${label} must be a whole number, 1 to 200`);
      else if (ok && v * c.cellSize > len + 1e-6) err(f, `${label} × cell size (${r3(v * c.cellSize)} m) is larger than the arena (${r3(len)} m)`);
    }
  }

  if (errors.length === 0) {
    if (c.arenaYawDeg !== 0) {
      warnings.push({ field: 'arenaYawDeg', message: 'arena is rotated: mission_config.yaml bounds are axis-aligned, so this cannot be copied there as it is' });
    }
    const diff = (c.approachHeadingDeg - inwardHeading(c.entryWall, c.arenaYawDeg)) * DEG;
    if (Math.cos(diff) < 0.17) warnings.push({ field: 'approachHeadingDeg', message: 'approach heading does not lead in through the entry' });
    const pad = toLocal(c, { x: c.padX, y: c.padY });
    if (Math.abs(pad.x) < c.lengthX / 2 && Math.abs(pad.y) < c.breadthY / 2) {
      warnings.push({ field: 'padX', message: 'launch pad is inside the arena' });
    }
  }
  return { errors, warnings };
}

// ─── Text output ──────────────────────────────────────────────

function toTree(c: ArenaPriorConfig) {
  const l = c.lengthX / 2, b = c.breadthY / 2;
  const x0 = r3(c.originX - l), x1 = r3(c.originX + l), y0 = r3(c.originY - b), y1 = r3(c.originY + b);
  const line = { south: y0, north: y1, east: x1, west: x0 }[c.entryWall];
  const center = isNS(c.entryWall)
    ? { x: r3(c.originX + c.entryOffsetM), y: line }
    : { x: line, y: r3(c.originY + c.entryOffsetM) };
  const g = gridOrigin(c);
  return {
    nidar: {
      arena: { active: c.arenaName },
      arenas: {
        [c.arenaName]: {
          model_pose: {
            x: r3(c.originX), y: r3(c.originY), z: 0, roll: 0, pitch: 0,
            yaw: Math.round(c.arenaYawDeg * DEG * 1e6) / 1e6 || 0,
          },
          bounds: { x_min: x0, x_max: x1, y_min: y0, y_max: y1 },
          wall_height: r3(c.heightZ),
          entry: { wall: c.entryWall, line, center, width: r3(c.entryWidthM), approach_heading_deg: r3(c.approachHeadingDeg) },
        },
      },
      launch_pad: { center: { x: r3(c.padX), y: r3(c.padY) } },
    },
    arena_grid: { origin_x: g.x, origin_y: g.y, cell_size: r3(c.cellSize), cells_x: c.cellsX, cells_y: c.cellsY },
    flight_envelope: { z_slice_min: r3(c.floorZ), z_slice_max: r3(c.ceilingZ), z_cruise: r3(c.cruiseZ), margin_m: r3(c.wallMarginM) },
  };
}

const INT_KEYS = new Set(['cells_x', 'cells_y']);
const FLOW_KEYS = new Set(['model_pose', 'bounds', 'center']);
const yamlScalar = (k: string, v: unknown) =>
  typeof v === 'number' && Number.isInteger(v) && !INT_KEYS.has(k) ? v.toFixed(1) : String(v);

function yamlBlock(node: Record<string, unknown>, indent: string): string {
  return Object.entries(node).map(([k, v]) => {
    if (v === null || typeof v !== 'object') return `${indent}${k}: ${yamlScalar(k, v)}\n`;
    const m = v as Record<string, unknown>;
    if (FLOW_KEYS.has(k)) {
      return `${indent}${k}: { ${Object.entries(m).map(([kk, vv]) => `${kk}: ${yamlScalar(kk, vv)}`).join(', ')} }\n`;
    }
    return `${indent}${k}:\n${yamlBlock(m, indent + '  ')}`;
  }).join('');
}

export function toYaml(c: ArenaPriorConfig): string {
  const head = '# OffGrid GCS prior-arena draft. The drone does not load this file.\n'
    + (c.arenaYawDeg !== 0
      ? '# Rotated: bounds, entry and grid are before model_pose.yaw (rad) about the arena centre.\n'
      : '');
  return head + yamlBlock(toTree(c), '');
}
export const toJson = (c: ArenaPriorConfig) => `${JSON.stringify(toTree(c), null, 2)}\n`;
export const toCode = (c: ArenaPriorConfig, f: CodeFormat) => (f === 'yaml' ? toYaml(c) : toJson(c));

// ─── Text input ───────────────────────────────────────────────
// Only the subset this file format needs: nested mappings (block or { flow }), scalars, comments.
// Anything else (lists, anchors, tabs, multi-line strings) is refused with its line, not guessed.

type Scalar = string | number | boolean | null;
interface MapNode { kind: 'map'; line: number; entries: Map<string, Node> }
interface ScalarNode { kind: 'scalar'; line: number; value: Scalar }
type Node = MapNode | ScalarNode;

class SyntaxIssue extends Error {
  line: number;
  constructor(line: number, message: string) { super(message); this.line = line; }
}

const NUM_RE = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;
const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function plainScalar(raw: string, line: number): Scalar {
  const t = raw.trim();
  if (t === '' || t === '~' || t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (NUM_RE.test(t)) return Number(t);
  if (/^[-[\]&*!|>%@`]/.test(t)) throw new SyntaxIssue(line, `"${t.slice(0, 24)}" is not supported here`);
  if (t.includes(': ')) throw new SyntaxIssue(line, 'only one "key: value" is allowed per line');
  return t;
}

function setKey(map: MapNode, key: string, node: Node, line: number) {
  if (map.entries.has(key)) throw new SyntaxIssue(line, `"${key}" is given twice`);
  map.entries.set(key, node);
}

/** Flow mapping / JSON value, spanning lines. Tracks the line of every value. */
class FlowReader {
  s: string;
  i = 0;
  line: number;
  constructor(s: string, line: number) { this.s = s; this.line = line; }

  ws() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) {
      if (this.s[this.i] === '\n') this.line++;
      this.i++;
    }
  }
  quoted(): string {
    const q = this.s[this.i], from = this.i++;
    while (this.i < this.s.length && this.s[this.i] !== q) {
      if (this.s[this.i] === '\n') break;
      if (q === '"' && this.s[this.i] === '\\') this.i++;
      this.i++;
    }
    if (this.s[this.i] !== q) throw new SyntaxIssue(this.line, 'closing quote is missing');
    this.i++;
    const body = this.s.slice(from + 1, this.i - 1);
    if (q === "'") return body;
    try { return JSON.parse(`"${body}"`) as string; } catch { throw new SyntaxIssue(this.line, 'bad escape in quoted text'); }
  }
  bare(stop: RegExp): string {
    const from = this.i;
    while (this.i < this.s.length && !stop.test(this.s[this.i])) this.i++;
    return this.s.slice(from, this.i).trim();
  }
  value(): Node {
    this.ws();
    const line = this.line, ch = this.s[this.i];
    if (ch === '{') return this.map();
    if (ch === '[') throw new SyntaxIssue(line, 'lists are not used in this file');
    if (ch === '"' || ch === "'") return { kind: 'scalar', line, value: this.quoted() };
    return { kind: 'scalar', line, value: plainScalar(this.bare(/[,}\n]/), line) };
  }
  map(): MapNode {
    const node: MapNode = { kind: 'map', line: this.line, entries: new Map() };
    this.i++;
    for (;;) {
      this.ws();
      if (this.i >= this.s.length) throw new SyntaxIssue(this.line, 'closing "}" is missing');
      if (this.s[this.i] === '}') { this.i++; return node; }
      const line = this.line;
      const key = /["']/.test(this.s[this.i]) ? this.quoted() : this.bare(/[:,}\n]/);
      this.ws();
      if (this.s[this.i] !== ':') throw new SyntaxIssue(line, `":" is missing after "${key}"`);
      if (!KEY_RE.test(key)) throw new SyntaxIssue(line, `"${key}" is not a valid key`);
      this.i++;
      setKey(node, key, this.value(), line);
      this.ws();
      if (this.s[this.i] === ',') this.i++;
      else if (this.i >= this.s.length) throw new SyntaxIssue(this.line, 'closing "}" is missing');
      else if (this.s[this.i] !== '}') throw new SyntaxIssue(this.line, '"," or "}" expected');
    }
  }
}

function stripComment(line: string): string {
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === q) q = ''; }
    else if (ch === '"' || ch === "'") q = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function readYaml(text: string): MapNode {
  const root: MapNode = { kind: 'map', line: 1, entries: new Map() };
  // indent -1 = not known yet, fixed by the first child line
  const stack: { indent: number; node: MapNode; parentIndent: number }[] = [{ indent: 0, node: root, parentIndent: -1 }];
  text.split(/\r?\n/).forEach((rawLine, i) => {
    const line = i + 1;
    const body = stripComment(rawLine).trimEnd();
    if (body.trim() === '' || body === '---') return;
    const lead = body.match(/^\s*/)![0];
    if (lead.includes('\t')) throw new SyntaxIssue(line, 'use spaces, not tabs, to indent');
    const indent = lead.length;
    let top = stack[stack.length - 1];
    if (top.indent === -1) {
      if (indent > top.parentIndent) top.indent = indent;
      else stack.pop();
    }
    while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
    top = stack[stack.length - 1];
    if (indent !== top.indent) throw new SyntaxIssue(line, 'indentation does not match the lines above');
    const m = body.slice(indent).match(/^(?:"([^"]*)"|'([^']*)'|([^\s:#{}[\],&*]+))\s*:(?:\s+(.*))?$/);
    if (!m) throw new SyntaxIssue(line, body.trim().startsWith('-') ? 'lists are not used in this file' : '"key: value" expected');
    const key = m[1] ?? m[2] ?? m[3];
    if (!KEY_RE.test(key)) throw new SyntaxIssue(line, `"${key}" is not a valid key`);
    const rest = (m[4] ?? '').trim();
    if (rest === '') {
      const node: MapNode = { kind: 'map', line, entries: new Map() };
      setKey(top.node, key, node, line);
      stack.push({ indent: -1, node, parentIndent: indent });
      return;
    }
    if (/^[{["']/.test(rest)) {
      const fr = new FlowReader(rest, line);
      const node = fr.value();
      if (fr.s.slice(fr.i).trim() !== '') throw new SyntaxIssue(line, 'unexpected text after the value');
      setKey(top.node, key, node, line);
      return;
    }
    setKey(top.node, key, { kind: 'scalar', line, value: plainScalar(rest, line) }, line);
  });
  return root;
}

function readJson(text: string): MapNode {
  const lastLine = text.trimEnd().split('\n').length;
  try {
    const v: unknown = JSON.parse(text);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new SyntaxIssue(1, 'a { ... } object is expected');
  } catch (e) {
    if (e instanceof SyntaxIssue) throw e;
    const msg = e instanceof Error ? e.message : 'not valid JSON';
    const at = msg.match(/line (\d+)/), pos = msg.match(/position (\d+)/);
    const line = at ? Number(at[1]) : pos ? text.slice(0, Number(pos[1])).split('\n').length : lastLine;
    throw new SyntaxIssue(line, msg.replace(/^JSON\.parse: /, '').replace(/ in JSON at position.*$/, ''));
  }
  return new FlowReader(text, 1).value() as MapNode;
}

/** Text -> config. Any syntax, type or range problem gives config = null and the exact line. */
export function parsePrior(text: string, format: CodeFormat): ParseResult {
  const errors: ConfigIssue[] = [];
  const warnings: ConfigIssue[] = [];
  let root: MapNode;
  try {
    root = format === 'yaml' ? readYaml(text) : readJson(text);
  } catch (e) {
    if (e instanceof SyntaxIssue) return { config: null, errors: [{ line: e.line, message: e.message }], warnings };
    throw e;
  }

  const used = new Set<Node>();
  const find = (path: string[]): { node: Node | null; at: number | null } => {
    let node: Node = root;
    let at: number | null = null;
    for (const k of path) {
      if (node.kind !== 'map') return { node: null, at };
      const next: Node | undefined = node.entries.get(k);
      if (!next) return { node: null, at };
      node = next;
      at = node.line;
      used.add(node);
    }
    return { node, at };
  };
  const lines = new Map<keyof ArenaPriorConfig, number | null>();
  const num = (path: string[], field?: keyof ArenaPriorConfig, optional?: number): number => {
    const { node, at } = find(path);
    const label = path.slice(-2).join('.');
    if (field) lines.set(field, at);
    if (!node) {
      if (optional !== undefined) return optional;
      errors.push({ line: at, message: `${label} is missing` });
      return NaN;
    }
    if (node.kind !== 'scalar' || typeof node.value !== 'number' || !Number.isFinite(node.value)) {
      errors.push({ line: node.line, message: `${label} must be a number` });
      return NaN;
    }
    return node.value;
  };
  const str = (path: string[], field?: keyof ArenaPriorConfig): string | null => {
    const { node, at } = find(path);
    if (field) lines.set(field, at);
    if (!node || node.kind !== 'scalar' || typeof node.value !== 'string') {
      errors.push({ line: node?.line ?? at, message: `${path.slice(-2).join('.')} ${node ? 'must be text' : 'is missing'}` });
      return null;
    }
    return node.value;
  };
  const rewritten = (path: string[], given: number, want: number) => {
    if (Number.isFinite(given) && Number.isFinite(want) && !near(given, want)) {
      warnings.push({ line: find(path).at, message: `${path.slice(-2).join('.')} follows from the bounds: ${r3(want)} is used, not ${r3(given)}` });
    }
  };

  const active = str(['nidar', 'arena', 'active'], 'arenaName');
  if (active === null) return { config: null, errors, warnings };
  const A = ['nidar', 'arenas', active];
  if (!find(A).node) {
    errors.push({ line: lines.get('arenaName') ?? null, message: `nidar.arenas has no "${active}"` });
    return { config: null, errors, warnings };
  }
  const x0 = num([...A, 'bounds', 'x_min'], 'originX'), x1 = num([...A, 'bounds', 'x_max'], 'lengthX');
  const y0 = num([...A, 'bounds', 'y_min'], 'originY'), y1 = num([...A, 'bounds', 'y_max'], 'breadthY');
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  if (x1 <= x0) errors.push({ line: lines.get('lengthX') ?? null, message: 'bounds.x_max must be larger than x_min' });
  if (y1 <= y0) errors.push({ line: lines.get('breadthY') ?? null, message: 'bounds.y_max must be larger than y_min' });

  const heightZ = num([...A, 'wall_height'], 'heightZ');
  const yaw = num([...A, 'model_pose', 'yaw'], 'arenaYawDeg', 0);
  if (Math.abs(yaw) > Math.PI + 1e-3) {
    errors.push({ line: lines.get('arenaYawDeg') ?? null, message: 'model_pose.yaw is in radians, -3.1416 to 3.1416' });
  }
  rewritten([...A, 'model_pose', 'x'], num([...A, 'model_pose', 'x'], undefined, r3(cx)), cx);
  rewritten([...A, 'model_pose', 'y'], num([...A, 'model_pose', 'y'], undefined, r3(cy)), cy);
  for (const k of ['z', 'roll', 'pitch']) {
    if (num([...A, 'model_pose', k], undefined, 0) !== 0) {
      errors.push({ line: find([...A, 'model_pose', k]).at, message: `model_pose.${k} must be 0: only yaw is supported` });
    }
  }

  const wall = str([...A, 'entry', 'wall'], 'entryWall') as EntryWall | null;
  if (wall !== null && !ENTRY_WALLS.includes(wall)) {
    errors.push({ line: lines.get('entryWall') ?? null, message: 'entry.wall must be south, north, east or west' });
  }
  const ns = wall === 'south' || wall === 'north';
  const wallLine = { south: y0, north: y1, east: x1, west: x0 }[wall ?? 'south'] ?? NaN;
  const ex = num([...A, 'entry', 'center', 'x'], ns ? 'entryOffsetM' : undefined);
  const ey = num([...A, 'entry', 'center', 'y'], ns ? undefined : 'entryOffsetM');
  rewritten([...A, 'entry', 'line'], num([...A, 'entry', 'line'], undefined, wallLine), wallLine);
  rewritten([...A, 'entry', 'center', ns ? 'y' : 'x'], ns ? ey : ex, wallLine);

  const config: ArenaPriorConfig = {
    arenaName: active,
    lengthX: r3(x1 - x0), breadthY: r3(y1 - y0), heightZ: r3(heightZ),
    originX: r3(cx), originY: r3(cy), arenaYawDeg: normYaw(yaw / DEG),
    entryWall: wall ?? 'south',
    entryOffsetM: r3(ns ? ex - cx : ey - cy),
    entryWidthM: r3(num([...A, 'entry', 'width'], 'entryWidthM')),
    approachHeadingDeg: r3(num([...A, 'entry', 'approach_heading_deg'], 'approachHeadingDeg')),
    cellSize: r3(num(['arena_grid', 'cell_size'], 'cellSize')),
    cellsX: num(['arena_grid', 'cells_x'], 'cellsX'),
    cellsY: num(['arena_grid', 'cells_y'], 'cellsY'),
    floorZ: r3(num(['flight_envelope', 'z_slice_min'], 'floorZ')),
    ceilingZ: r3(num(['flight_envelope', 'z_slice_max'], 'ceilingZ')),
    cruiseZ: r3(num(['flight_envelope', 'z_cruise'], 'cruiseZ')),
    wallMarginM: r3(num(['flight_envelope', 'margin_m'], 'wallMarginM')),
    padX: 0, padY: 0,
  };
  const PAD = ['nidar', 'launch_pad', 'center'];
  if (find(PAD).node) {
    config.padX = r3(num([...PAD, 'x'], 'padX'));
    config.padY = r3(num([...PAD, 'y'], 'padY'));
  } else if (errors.length === 0) {
    const pad = entryGeometry(config).outside;
    config.padX = r3(pad.x);
    config.padY = r3(pad.y);
    warnings.push({ line: null, message: `no launch_pad given: placed ${PAD_STANDOFF_M} m outside the entry` });
  }

  if (errors.length === 0) {
    const g = gridOrigin(config);
    rewritten(['arena_grid', 'origin_x'], num(['arena_grid', 'origin_x'], undefined, g.x), g.x);
    rewritten(['arena_grid', 'origin_y'], num(['arena_grid', 'origin_y'], undefined, g.y), g.y);
    const v = validatePrior(config);
    v.errors.forEach((e) => errors.push({ line: lines.get(e.field) ?? null, message: e.message }));
    v.warnings.forEach((w) => warnings.push({ line: lines.get(w.field) ?? null, message: w.message }));
  }
  const dropped = (node: Node, path: string) => {
    if (node.kind !== 'map') return;
    node.entries.forEach((child, k) => {
      if (used.has(child)) dropped(child, `${path}${k}.`);
      else warnings.push({ line: child.line, message: `${path}${k} is not used here and will be dropped` });
    });
  };
  dropped(root, '');
  return { config: errors.length ? null : config, errors, warnings };
}

// ─── Storage ──────────────────────────────────────────────────

/** Read back a config saved by the GCS; anything missing or invalid counts as "none". */
export function loadStoredPrior(raw: string | null): ArenaPriorConfig | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== 'object') return null;
    const c = Object.fromEntries(Object.keys(TEMPLATE_PRIOR).map((k) => [k, v[k]])) as unknown as ArenaPriorConfig;
    if (typeof c.arenaName !== 'string') return null;
    return validatePrior(c).errors.length === 0 ? c : null;
  } catch {
    return null;
  }
}
