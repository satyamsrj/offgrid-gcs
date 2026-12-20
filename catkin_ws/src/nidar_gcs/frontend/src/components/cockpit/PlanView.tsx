import { lazy, memo, Suspense, useMemo } from 'react';
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts';
import { Crosshair, Download, Plus, Trash2, Upload, Waypoints } from 'lucide-react';
import { OccupancyGridMap } from '@/components/map/OccupancyGridMap';
import { Sim3DView } from '@/components/simulation/Sim3DView';
import type { LocalMissionPlan, OperatingProfile } from './cockpitTypes';
import type { ArenaInfo } from '@/store';
import type { DroneState, OccupancyGrid, Survivor, TrajectoryPoint } from '@/types';

const LazyMap3DViewport = lazy(() => import('@/components/Map3D/Map3DViewport'));

interface PlanViewProps {
  profile: OperatingProfile;
  arena: ArenaInfo | null;
  map: OccupancyGrid | null;
  drone: DroneState;
  trajectory: TrajectoryPoint[];
  survivors: Survivor[];
  plan: LocalMissionPlan;
  onAddWaypoint: (x: number, y: number, z?: number, note?: string) => void;
  onUpdateWaypoint: (id: number, patch: { z?: number; note?: string }) => void;
  onRemoveWaypoint: (id: number) => void;
  onClearWaypoints: () => void;
  onSetCustomOrigin: (origin: { x: number; y: number } | null) => void;
  onReplacePlan: (next: LocalMissionPlan) => void;
}

export const PlanView = memo(function PlanView({
  profile,
  arena,
  map,
  drone,
  trajectory,
  survivors,
  plan,
  onAddWaypoint,
  onUpdateWaypoint,
  onRemoveWaypoint,
  onClearWaypoints,
  onSetCustomOrigin,
  onReplacePlan,
}: PlanViewProps) {
  const totalDistance = useMemo(() => {
    let dist = 0;
    for (let i = 1; i < plan.waypoints.length; i++) {
      const a = plan.waypoints[i - 1];
      const b = plan.waypoints[i];
      dist += Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 1.2) - (a.z ?? 1.2));
    }
    return dist;
  }, [plan.waypoints]);

  const profileData = useMemo(
    () =>
      plan.waypoints.map((w, idx) => ({
        name: `W${idx + 1}`,
        alt: Number((w.z ?? 1.2).toFixed(2)),
        coord: `(${w.x.toFixed(1)}, ${w.y.toFixed(1)})`,
      })),
    [plan.waypoints]
  );

  const exportPlan = () => {
    const blob = new Blob([JSON.stringify({ arena: arena?.name ?? 'arena', ...plan }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `offgrid_plan_${arena?.name ?? 'arena'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importPlan = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed.waypoints)) {
          onReplacePlan({ waypoints: parsed.waypoints, customOrigin: parsed.customOrigin ?? null });
        }
      } catch {
        /* ignore invalid JSON */
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="flex-1 flex overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      {/* Left Interactive Map (matched strictly to active profile) */}
      <div className="flex-1 relative overflow-hidden border-r" style={{ borderColor: '#2D3A47' }}>
        {profile === 'gps_enabled' ? (
          <Suspense
            fallback={
              <div className="w-full h-full flex items-center justify-center font-mono text-xs text-[#66FCF1]" style={{ background: '#0B0C10' }}>
                Loading 3D Satellite Plan Map...
              </div>
            }
          >
            <LazyMap3DViewport key={`plan-sat-${profile}`} drone={drone} className="w-full h-full" />
          </Suspense>
        ) : profile === 'simulation' ? (
          <Sim3DView
            key={`plan-arena-${profile}`}
            mode="arena"
            drone={drone}
            map={map}
            trajectory={trajectory}
            arena={arena}
            survivors={survivors}
            plannedWaypoints={plan.waypoints}
            className="w-full h-full"
          />
        ) : (
          <>
            <div className="glass-panel absolute top-3 left-3 z-20 px-3 py-1.5 rounded-lg flex items-center gap-2 text-[10px] font-mono">
              <Waypoints size={13} color="#66FCF1" />
              <span className="text-[#C5C6C7] font-semibold uppercase tracking-wider">Click Map to Add Waypoint</span>
            </div>
            <OccupancyGridMap
              key={`plan-2d-${profile}`}
              map={map}
              droneX={drone.position.x}
              droneY={drone.position.y}
          droneYaw={drone.attitude.yaw}
          trajectory={trajectory}
          survivors={survivors}
          grid={arena?.grid ?? null}
          startPoint={arena?.entry ?? { x: 0, y: 0 }}
          startLabel="ENTRY / EXIT"
          plannedWaypoints={plan.waypoints}
          customOrigin={plan.customOrigin}
          toolbarTopClass="top-3 right-3"
          onMapClick={(pt) => onAddWaypoint(pt.x, pt.y, 1.2, pt.cellLabel ? `Cell ${pt.cellLabel}` : undefined)}
          emptyHint="GPS-DENIED · Awaiting /map_2d"
          className="w-full h-full"
        />
          </>
        )}
      </div>

      {/* Right Mission List + Geofence + Altitude Profile */}
      <div className="w-[380px] flex flex-col overflow-hidden" style={{ background: '#1F2833' }}>
        <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
          <div>
            <div className="text-xs font-mono font-bold tracking-wider uppercase text-[#C5C6C7]">
              LOCAL NED WAYPOINT PLAN
            </div>
            <div className="text-[10px] font-mono text-muted">
              Arena: {arena?.name ?? 'arena_01'} · Bounds [{arena?.bounds.x_min ?? -7.5}..{arena?.bounds.x_max ?? 7.5}] m
            </div>
          </div>
          <div className="flex items-center gap-1">
            <label className="p-1.5 rounded border border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA] hover:text-text cursor-pointer" title="Import JSON plan">
              <Upload size={13} />
              <input type="file" accept=".json" className="hidden" onChange={importPlan} />
            </label>
            <button type="button" onClick={exportPlan} className="p-1.5 rounded border border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA] hover:text-text" title="Export JSON plan">
              <Download size={13} />
            </button>
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="grid grid-cols-3 gap-px border-b font-mono" style={{ borderColor: '#2D3A47', background: '#2D3A47' }}>
          <div className="p-2.5 bg-[#1F2833]">
            <div className="text-[9px] text-muted uppercase">WAYPOINTS</div>
            <div className="text-sm font-bold text-[#C5C6C7] tabular-nums">{plan.waypoints.length}</div>
          </div>
          <div className="p-2.5 bg-[#1F2833]">
            <div className="text-[9px] text-muted uppercase">PATH DIST</div>
            <div className="text-sm font-bold text-[#66FCF1] tabular-nums">{totalDistance.toFixed(1)} m</div>
          </div>
          <div className="p-2.5 bg-[#1F2833]">
            <div className="text-[9px] text-muted uppercase">ORIGIN</div>
            <div className="text-[10px] font-bold text-[#C5C6C7] truncate tabular-nums">
              {plan.customOrigin ? `${plan.customOrigin.x},${plan.customOrigin.y}` : 'DEFAULT'}
            </div>
          </div>
        </div>

        {/* Waypoint List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {plan.waypoints.length === 0 ? (
            <div className="p-4 rounded-lg border border-dashed text-center text-[10px] font-mono text-muted space-y-2" style={{ borderColor: '#3E5161', background: '#141A22' }}>
              <p>No local waypoints queued yet.</p>
              <button
                type="button"
                onClick={() => onAddWaypoint(arena?.entry.x ?? 0, arena?.entry.y ?? 0, 1.2, 'Entry')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border font-semibold text-[#66FCF1]"
                style={{ borderColor: 'rgba(102, 252, 241,0.4)', background: 'rgba(102, 252, 241,0.10)' }}
              >
                <Plus size={12} /> Add Arena Entry Waypoint
              </button>
            </div>
          ) : (
            plan.waypoints.map((wp, idx) => (
              <div
                key={wp.id}
                className="p-2.5 rounded-lg border flex items-center justify-between gap-2 text-[10px] font-mono"
                style={{ borderColor: '#2D3A47', background: '#141A22' }}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-6 h-6 rounded-full flex items-center justify-center font-bold shrink-0" style={{ background: 'rgba(102, 252, 241,0.12)', color: '#66FCF1' }}>
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[#C5C6C7] font-semibold tabular-nums">
                      X {wp.x.toFixed(1)} · Y {wp.y.toFixed(1)} m
                    </div>
                    <div className="text-[9px] text-muted truncate">{wp.note || 'Local NED Point'}</div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <label className="text-[9px] text-muted flex items-center gap-1">
                    Z:
                    <input
                      type="number"
                      step={0.1}
                      min={0.3}
                      max={4.5}
                      value={wp.z}
                      onChange={(e) => onUpdateWaypoint(wp.id, { z: Number(e.target.value) || 1.2 })}
                      className="w-12 px-1 py-0.5 rounded bg-[#1F2833] border border-[#3E5161] text-[#C5C6C7] text-right tabular-nums"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => onRemoveWaypoint(wp.id)}
                    className="p-1 text-muted hover:text-[#EF4444] transition-colors"
                    title="Delete waypoint"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Altitude Profile Chart */}
        {profileData.length > 0 && (
          <div className="h-36 p-3 border-t" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
            <div className="text-[9px] font-mono uppercase tracking-wider text-muted mb-1">ALTITUDE PROFILE (M)</div>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={profileData} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
                <CartesianGrid stroke="#2D3A47" strokeDasharray="3 3" />
                <XAxis dataKey="name" stroke="#7C848D" tick={{ fill: '#7C848D', fontSize: 9 }} />
                <YAxis stroke="#7C848D" tick={{ fill: '#7C848D', fontSize: 9 }} domain={[0, 4]} />
                <Tooltip contentStyle={{ background: '#1F2833', border: '1px solid #3E5161', fontSize: 10 }} />
                <Area type="monotone" dataKey="alt" stroke="#66FCF1" fill="rgba(102, 252, 241,0.18)" isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Footer Actions */}
        <div className="p-3 border-t flex items-center gap-2" style={{ borderColor: '#2D3A47', background: '#1F2833' }}>
          {plan.customOrigin && (
            <button
              type="button"
              onClick={() => onSetCustomOrigin(null)}
              className="flex-1 py-1.5 rounded border text-[10px] font-mono uppercase text-[#9EA4AA] hover:text-[#C5C6C7] flex items-center justify-center gap-1"
              style={{ borderColor: '#3E5161', background: '#141A22' }}
            >
              <Crosshair size={11} /> Reset Origin
            </button>
          )}
          <button
            type="button"
            disabled={plan.waypoints.length === 0}
            onClick={onClearWaypoints}
            className="flex-1 py-1.5 rounded border text-[10px] font-mono font-bold uppercase text-[#EF4444] disabled:opacity-35"
            style={{ borderColor: 'rgba(220,38,38,0.35)', background: 'rgba(220,38,38,0.08)' }}
          >
            Clear Mission
          </button>
        </div>
      </div>
    </div>
  );
});
