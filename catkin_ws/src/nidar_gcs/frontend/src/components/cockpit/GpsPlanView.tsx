import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
import {
  Download, Grid3x3, Home, MousePointer, Pentagon, ShieldAlert, Trash2, Upload, Waypoints,
} from 'lucide-react';
import type { DroneState } from '@/types';
import type { GpsPlanTool, GpsPlanWaypointOverlay } from '@/components/Map3D/Map3DViewport';

const LazyMap3DViewport = lazy(() => import('@/components/Map3D/Map3DViewport'));

type MavCmd = 'TAKEOFF' | 'WAYPOINT' | 'LOITER' | 'RTL' | 'LAND';

interface GpsWaypoint extends GpsPlanWaypointOverlay {
  cmd: MavCmd;
}

interface GpsPlanState {
  home: [number, number] | null; // [lon, lat]
  waypoints: GpsWaypoint[];
  surveyPolygon: [number, number][]; // [lon, lat]
  geofencePolygon: [number, number][]; // [lon, lat]
  defaultAlt: number;
  lineSpacing: number;
  cruiseSpeed: number;
}

const STORAGE_KEY = 'offgrid_gps_plan_v1';

const CMD_ID: Record<MavCmd, number> = {
  WAYPOINT: 16,
  LOITER: 17,
  RTL: 20,
  LAND: 21,
  TAKEOFF: 22,
};

function loadState(): GpsPlanState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<GpsPlanState>;
      return {
        home: Array.isArray(p.home) && p.home.length === 2 ? [p.home[0], p.home[1]] : null,
        waypoints: Array.isArray(p.waypoints) ? p.waypoints : [],
        surveyPolygon: Array.isArray(p.surveyPolygon) ? p.surveyPolygon : [],
        geofencePolygon: Array.isArray(p.geofencePolygon) ? p.geofencePolygon : [],
        defaultAlt: Number(p.defaultAlt) > 0 ? Number(p.defaultAlt) : 30,
        lineSpacing: Number(p.lineSpacing) >= 5 ? Number(p.lineSpacing) : 15,
        cruiseSpeed: Number(p.cruiseSpeed) >= 1 ? Number(p.cruiseSpeed) : 6,
      };
    }
  } catch {
    /* ignore */
  }
  return {
    home: null,
    waypoints: [],
    surveyPolygon: [],
    geofencePolygon: [],
    defaultAlt: 30,
    lineSpacing: 15,
    cruiseSpeed: 6,
  };
}

function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function polygonAreaM2(poly: [number, number][]): number {
  if (poly.length < 3) return 0;
  const lat0 = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const pts = poly.map(([lon, lat]) => [lon * mPerDegLon, lat * mPerDegLat]);
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const j = (i + 1) % pts.length;
    area += pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1];
  }
  return Math.abs(area) * 0.5;
}

/** Generate a lawnmower survey grid clipped inside a [lon, lat] polygon. */
function generateSurveyGrid(
  poly: [number, number][],
  spacingM: number,
  altM: number
): GpsWaypoint[] {
  if (poly.length < 3 || spacingM < 3) return [];
  const lat0 = poly.reduce((s, p) => s + p[1], 0) / poly.length;
  const mPerDegLat = 111320;
  const mPerDegLon = 111320 * Math.cos((lat0 * Math.PI) / 180);

  const xy = poly.map(([lon, lat]) => [(lon - poly[0][0]) * mPerDegLon, (lat - poly[0][1]) * mPerDegLat] as [number, number]);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of xy) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const out: GpsWaypoint[] = [];
  let rowIdx = 0;
  const baseId = Date.now();
  for (let y = minY + spacingM * 0.5; y <= maxY - spacingM * 0.1; y += spacingM) {
    const xs: number[] = [];
    for (let i = 0; i < xy.length; i++) {
      const [x1, y1] = xy[i];
      const [x2, y2] = xy[(i + 1) % xy.length];
      if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
        xs.push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
      }
    }
    xs.sort((a, b) => a - b);
    if (xs.length >= 2) {
      const xStart = xs[0];
      const xEnd = xs[xs.length - 1];
      const pair: [number, number] = rowIdx % 2 === 0 ? [xStart, xEnd] : [xEnd, xStart];
      for (const x of pair) {
        out.push({
          id: baseId + out.length,
          lat: Number((poly[0][1] + y / mPerDegLat).toFixed(7)),
          lon: Number((poly[0][0] + x / mPerDegLon).toFixed(7)),
          alt: altM,
          cmd: out.length === 0 ? 'TAKEOFF' : 'WAYPOINT',
        });
      }
      rowIdx++;
    }
  }
  return out;
}

interface GpsPlanViewProps {
  drone: DroneState;
}

export const GpsPlanView = memo(function GpsPlanView({ drone }: GpsPlanViewProps) {
  const [state, setState] = useState<GpsPlanState>(loadState);
  const [tool, setTool] = useState<GpsPlanTool>('waypoint');

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }, [state]);

  const handleMapClick = useCallback(
    (lat: number, lon: number) => {
      const rLat = Number(lat.toFixed(7));
      const rLon = Number(lon.toFixed(7));
      setState((prev) => {
        if (tool === 'home') {
          return { ...prev, home: [rLon, rLat] };
        }
        if (tool === 'survey') {
          return { ...prev, surveyPolygon: [...prev.surveyPolygon, [rLon, rLat]] };
        }
        if (tool === 'geofence') {
          return { ...prev, geofencePolygon: [...prev.geofencePolygon, [rLon, rLat]] };
        }
        if (tool === 'waypoint') {
          const cmd: MavCmd = prev.waypoints.length === 0 ? 'TAKEOFF' : 'WAYPOINT';
          return {
            ...prev,
            waypoints: [
              ...prev.waypoints,
              { id: Date.now() + prev.waypoints.length, lat: rLat, lon: rLon, alt: prev.defaultAlt, cmd },
            ],
          };
        }
        return prev;
      });
    },
    [tool]
  );

  const totalDistM = useMemo(() => {
    let d = 0;
    for (let i = 1; i < state.waypoints.length; i++) {
      const a = state.waypoints[i - 1];
      const b = state.waypoints[i];
      d += haversineM(a.lat, a.lon, b.lat, b.lon);
    }
    return d;
  }, [state.waypoints]);

  const areaM2 = useMemo(() => polygonAreaM2(state.surveyPolygon), [state.surveyPolygon]);
  const etaSec = state.cruiseSpeed > 0 ? totalDistM / state.cruiseSpeed : 0;

  const altData = useMemo(
    () => state.waypoints.map((w, i) => ({ name: w.cmd === 'TAKEOFF' ? 'T' : `W${i + 1}`, alt: w.alt })),
    [state.waypoints]
  );

  const runGenerateGrid = () => {
    const generated = generateSurveyGrid(state.surveyPolygon, state.lineSpacing, state.defaultAlt);
    if (generated.length > 0) {
      setState((prev) => ({ ...prev, waypoints: generated }));
    }
  };

  const exportQgcPlan = () => {
    const homeLat = state.home?.[1] ?? state.waypoints[0]?.lat ?? 0;
    const homeLon = state.home?.[0] ?? state.waypoints[0]?.lon ?? 0;
    const qgcPlan = {
      fileType: 'Plan',
      groundStation: 'OffGrid GCS',
      version: 1,
      geoFence: {
        circles: [],
        polygons:
          state.geofencePolygon.length >= 3
            ? [{ inclusion: true, polygon: state.geofencePolygon.map(([lon, lat]) => [lat, lon]), version: 1 }]
            : [],
        version: 2,
      },
      mission: {
        cruiseSpeed: state.cruiseSpeed,
        firmwareType: 12, // PX4
        hoverSpeed: 4,
        plannedHomePosition: [homeLat, homeLon, 0],
        vehicleType: 2, // Multi-rotor
        version: 2,
        items: state.waypoints.map((w, idx) => ({
          autoContinue: true,
          command: CMD_ID[w.cmd],
          doJumpId: idx + 1,
          frame: 3, // MAV_FRAME_GLOBAL_RELATIVE_ALT
          params: [0, 0, 0, null, w.lat, w.lon, w.alt],
          type: 'SimpleItem',
        })),
      },
      rallyPoints: { points: [], version: 2 },
    };
    const blob = new Blob([JSON.stringify(qgcPlan, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'offgrid_mission.plan';
    a.click();
    URL.revokeObjectURL(url);
  };

  const importQgcPlan = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        const items = parsed?.mission?.items;
        if (!Array.isArray(items)) return;
        const wps: GpsWaypoint[] = items
          .filter((it: { params?: number[] }) => Array.isArray(it.params) && it.params.length >= 7)
          .map((it: { command: number; params: number[] }, idx: number) => {
            const cmd: MavCmd =
              it.command === 22 ? 'TAKEOFF' : it.command === 20 ? 'RTL' : it.command === 21 ? 'LAND' : it.command === 17 ? 'LOITER' : 'WAYPOINT';
            return {
              id: Date.now() + idx,
              lat: Number(it.params[4]),
              lon: Number(it.params[5]),
              alt: Number(it.params[6]) || 30,
              cmd,
            };
          });
        const fencePoly = parsed?.geoFence?.polygons?.[0]?.polygon;
        setState((prev) => ({
          ...prev,
          waypoints: wps,
          geofencePolygon: Array.isArray(fencePoly)
            ? fencePoly.map((p: [number, number]) => [p[1], p[0]] as [number, number])
            : prev.geofencePolygon,
        }));
      } catch {
        /* ignore invalid plan file */
      }
    };
    reader.readAsText(file);
  };

  const toolItems: { id: GpsPlanTool; label: string; Icon: typeof Waypoints }[] = [
    { id: 'pan', label: 'Pan', Icon: MousePointer },
    { id: 'waypoint', label: 'Waypoint', Icon: Waypoints },
    { id: 'survey', label: 'Survey Area', Icon: Pentagon },
    { id: 'geofence', label: 'Geofence', Icon: ShieldAlert },
    { id: 'home', label: 'Set Home', Icon: Home },
  ];

  return (
    <div className="flex-1 flex overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      {/* Left Satellite Map + Drawing Toolbar */}
      <div className="flex-1 relative overflow-hidden border-r" style={{ borderColor: '#2D3A47' }}>
        <div
          className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1 p-1 rounded-lg border"
          style={{ background: 'rgba(11, 12, 16, 0.9)', borderColor: '#2D3A47', backdropFilter: 'blur(6px)' }}
        >
          {toolItems.map(({ id, label, Icon }) => {
            const active = tool === id;
            const accent = id === 'geofence' ? '#F59E0B' : '#66FCF1';
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTool(id)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[10px] font-mono font-bold uppercase transition-colors"
                style={{
                  background: active ? `${accent}24` : 'transparent',
                  color: active ? accent : '#C5C6C7',
                  border: active ? `1px solid ${accent}88` : '1px solid transparent',
                }}
              >
                <Icon size={12} />
                {label}
              </button>
            );
          })}
        </div>

        <Suspense
          fallback={
            <div className="w-full h-full flex items-center justify-center font-mono text-xs text-[#66FCF1]" style={{ background: '#0B0C10' }}>
              Loading 3D Satellite Plan Map...
            </div>
          }
        >
          <LazyMap3DViewport
            drone={drone}
            planTool={tool}
            planWaypoints={state.waypoints}
            surveyPolygon={state.surveyPolygon}
            geofencePolygon={state.geofencePolygon}
            homeLngLat={state.home}
            onPlanMapClick={handleMapClick}
            className="w-full h-full"
          />
        </Suspense>
      </div>

      {/* Right GPS Mission Planner Panel */}
      <div className="w-[390px] flex flex-col overflow-hidden" style={{ background: '#1F2833' }}>
        <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
          <div>
            <div className="text-xs font-mono font-bold tracking-wider uppercase text-[#66FCF1]">
              GPS MISSION PLAN
            </div>
            <div className="text-[10px] font-mono text-muted">
              WGS84 · QGC `.plan` Compatible · {tool.toUpperCase()} MODE
            </div>
          </div>
          <div className="flex items-center gap-1">
            <label className="p-1.5 rounded border border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA] hover:text-text cursor-pointer" title="Import QGC .plan">
              <Upload size={13} />
              <input type="file" accept=".plan,.json" className="hidden" onChange={importQgcPlan} />
            </label>
            <button type="button" onClick={exportQgcPlan} className="p-1.5 rounded border border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA] hover:text-text" title="Export QGC .plan">
              <Download size={13} />
            </button>
          </div>
        </div>

        {/* Metrics */}
        <div className="grid grid-cols-4 gap-px border-b font-mono" style={{ borderColor: '#2D3A47', background: '#2D3A47' }}>
          <div className="p-2 bg-[#1F2833]">
            <div className="text-[8px] text-muted uppercase">WPS</div>
            <div className="text-xs font-bold text-[#C5C6C7] tabular-nums">{state.waypoints.length}</div>
          </div>
          <div className="p-2 bg-[#1F2833]">
            <div className="text-[8px] text-muted uppercase">DIST</div>
            <div className="text-xs font-bold text-[#66FCF1] tabular-nums">
              {totalDistM >= 1000 ? `${(totalDistM / 1000).toFixed(2)} km` : `${totalDistM.toFixed(0)} m`}
            </div>
          </div>
          <div className="p-2 bg-[#1F2833]">
            <div className="text-[8px] text-muted uppercase">AREA</div>
            <div className="text-xs font-bold text-[#34D399] tabular-nums">
              {areaM2 >= 10000 ? `${(areaM2 / 10000).toFixed(2)} ha` : `${areaM2.toFixed(0)} m²`}
            </div>
          </div>
          <div className="p-2 bg-[#1F2833]">
            <div className="text-[8px] text-muted uppercase">ETA</div>
            <div className="text-xs font-bold text-[#C5C6C7] tabular-nums">
              {etaSec >= 60 ? `${Math.floor(etaSec / 60)}m ${Math.round(etaSec % 60)}s` : `${Math.round(etaSec)}s`}
            </div>
          </div>
        </div>

        {/* Survey Grid Builder Controls */}
        <div className="p-3 border-b space-y-2" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
          <div className="grid grid-cols-3 gap-2 text-[9px] font-mono">
            <label className="text-muted">
              ALT (m)
              <input
                type="number"
                min={5}
                max={120}
                value={state.defaultAlt}
                onChange={(e) => setState((p) => ({ ...p, defaultAlt: Number(e.target.value) || 30 }))}
                className="mt-1 w-full px-1.5 py-1 rounded bg-[#1F2833] border border-[#3E5161] text-[#C5C6C7] tabular-nums"
              />
            </label>
            <label className="text-muted">
              SPACING (m)
              <input
                type="number"
                min={5}
                max={80}
                value={state.lineSpacing}
                onChange={(e) => setState((p) => ({ ...p, lineSpacing: Number(e.target.value) || 15 }))}
                className="mt-1 w-full px-1.5 py-1 rounded bg-[#1F2833] border border-[#3E5161] text-[#C5C6C7] tabular-nums"
              />
            </label>
            <label className="text-muted">
              SPEED (m/s)
              <input
                type="number"
                min={1}
                max={20}
                value={state.cruiseSpeed}
                onChange={(e) => setState((p) => ({ ...p, cruiseSpeed: Number(e.target.value) || 6 }))}
                className="mt-1 w-full px-1.5 py-1 rounded bg-[#1F2833] border border-[#3E5161] text-[#C5C6C7] tabular-nums"
              />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={state.surveyPolygon.length < 3}
              onClick={runGenerateGrid}
              className="flex-1 py-1.5 rounded border text-[10px] font-mono font-bold uppercase flex items-center justify-center gap-1.5 disabled:opacity-35"
              style={{ borderColor: '#66FCF1', background: 'rgba(102,252,241,0.14)', color: '#66FCF1' }}
            >
              <Grid3x3 size={12} /> Generate Survey Grid ({state.surveyPolygon.length} pts)
            </button>
          </div>
        </div>

        {/* Waypoint List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
          {state.waypoints.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed text-center text-[10px] font-mono text-muted space-y-1" style={{ borderColor: '#3E5161', background: '#141A22' }}>
              <p className="text-[#C5C6C7] font-semibold">Click the satellite map to build a mission.</p>
              <p>Use <span className="text-[#66FCF1]">Waypoint</span> for direct points, or <span className="text-[#66FCF1]">Survey Area</span> (3+ corners) + <span className="text-[#66FCF1]">Generate Survey Grid</span>.</p>
            </div>
          ) : (
            state.waypoints.map((wp, idx) => (
              <div
                key={wp.id}
                className="p-2 rounded-lg border flex items-center justify-between gap-2 text-[10px] font-mono"
                style={{ borderColor: '#2D3A47', background: '#141A22' }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-5 h-5 rounded-full flex items-center justify-center font-bold shrink-0 text-[9px]"
                    style={{
                      background: wp.cmd === 'RTL' || wp.cmd === 'LAND' ? 'rgba(245,158,11,0.15)' : 'rgba(102,252,241,0.12)',
                      color: wp.cmd === 'RTL' || wp.cmd === 'LAND' ? '#F59E0B' : '#66FCF1',
                    }}
                  >
                    {wp.cmd === 'TAKEOFF' ? 'T' : idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[#C5C6C7] font-semibold tabular-nums truncate">
                      {wp.lat.toFixed(5)}, {wp.lon.toFixed(5)}
                    </div>
                    <select
                      value={wp.cmd}
                      onChange={(e) =>
                        setState((p) => ({
                          ...p,
                          waypoints: p.waypoints.map((w) => (w.id === wp.id ? { ...w, cmd: e.target.value as MavCmd } : w)),
                        }))
                      }
                      className="mt-0.5 bg-[#1F2833] border border-[#2D3A47] rounded px-1 py-0.5 text-[9px] text-[#66FCF1]"
                    >
                      <option value="TAKEOFF">TAKEOFF</option>
                      <option value="WAYPOINT">WAYPOINT</option>
                      <option value="LOITER">LOITER</option>
                      <option value="RTL">RTL</option>
                      <option value="LAND">LAND</option>
                    </select>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={wp.alt}
                    onChange={(e) =>
                      setState((p) => ({
                        ...p,
                        waypoints: p.waypoints.map((w) => (w.id === wp.id ? { ...w, alt: Number(e.target.value) || 30 } : w)),
                      }))
                    }
                    className="w-12 px-1 py-0.5 rounded bg-[#1F2833] border border-[#3E5161] text-[#C5C6C7] text-right tabular-nums"
                  />
                  <span className="text-[8px] text-muted">m</span>
                  <button
                    type="button"
                    onClick={() => setState((p) => ({ ...p, waypoints: p.waypoints.filter((w) => w.id !== wp.id) }))}
                    className="p-1 text-muted hover:text-[#EF4444]"
                    title="Delete waypoint"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Altitude Profile Chart */}
        {altData.length > 0 && (
          <div className="h-32 p-3 border-t" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
            <div className="text-[9px] font-mono uppercase tracking-wider text-muted mb-1">ALTITUDE PROFILE (M AGL)</div>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={altData} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#2D3A47" strokeDasharray="3 3" />
                <XAxis dataKey="name" stroke="#7C848D" tick={{ fill: '#7C848D', fontSize: 9 }} />
                <YAxis stroke="#7C848D" tick={{ fill: '#7C848D', fontSize: 9 }} />
                <Tooltip contentStyle={{ background: '#1F2833', border: '1px solid #3E5161', fontSize: 10 }} />
                <Area type="monotone" dataKey="alt" stroke="#66FCF1" fill="rgba(102, 252, 241,0.18)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Clear Buttons */}
        <div className="p-2.5 border-t grid grid-cols-3 gap-1.5" style={{ borderColor: '#2D3A47', background: '#1F2833' }}>
          <button
            type="button"
            disabled={state.surveyPolygon.length === 0}
            onClick={() => setState((p) => ({ ...p, surveyPolygon: [] }))}
            className="py-1.5 rounded border text-[9px] font-mono uppercase text-[#C5C6C7] disabled:opacity-35"
            style={{ borderColor: '#3E5161', background: '#141A22' }}
          >
            Clear Area
          </button>
          <button
            type="button"
            disabled={state.geofencePolygon.length === 0}
            onClick={() => setState((p) => ({ ...p, geofencePolygon: [] }))}
            className="py-1.5 rounded border text-[9px] font-mono uppercase text-[#F59E0B] disabled:opacity-35"
            style={{ borderColor: 'rgba(245,158,11,0.35)', background: 'rgba(245,158,11,0.08)' }}
          >
            Clear Fence
          </button>
          <button
            type="button"
            disabled={state.waypoints.length === 0}
            onClick={() => setState((p) => ({ ...p, waypoints: [] }))}
            className="py-1.5 rounded border text-[9px] font-mono font-bold uppercase text-[#EF4444] disabled:opacity-35"
            style={{ borderColor: 'rgba(220,38,38,0.35)', background: 'rgba(220,38,38,0.08)' }}
          >
            Clear Plan
          </button>
        </div>
      </div>
    </div>
  );
});
