import { lazy, memo, Suspense, useCallback, useEffect, useState } from 'react';
import { Braces, FileUp, Table, X } from 'lucide-react';
import { CameraView } from '@/components/camera/CameraView';
import { OccupancyGridMap } from '@/components/maps/OccupancyGridMap';
import { EventTimeline, SystemHealthRow, TelemetryCharts } from '@/components/shared';
import { ResizeDivider } from '@/components/shared/ResizeDivider';
import { Px4Terminal } from '@/components/chrome/Px4Terminal';
import { SensorRows, StatusRow } from '@/components/chrome/GpsDeniedStatus';
import { describeLog, LOG_LIMIT_BYTES, MAX_ROWS } from '@/config/gpsDeniedStatus';
import type { AnalyzeViewProps } from '@/views/AnalyzeView';

const LazyLidar3DView = lazy(() => import('@/components/maps/Lidar3DView'));

const WIDTHS_KEY = 'offgrid_gps_denied_log_widths_v1';
const DEFAULT_WIDTHS = { left: 300, right: 400 };
const LIMITS = { left: [220, 480], right: [280, 640] } as const;
const MIN_CENTRE = 260;

const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));

function loadWidths() {
  try {
    const w = JSON.parse(window.localStorage.getItem(WIDTHS_KEY) ?? '');
    if (Number.isFinite(w.left) && Number.isFinite(w.right)) return { left: clamp(w.left, LIMITS.left), right: clamp(w.right, LIMITS.right) };
  } catch { /* first visit, or damaged data */ }
  return DEFAULT_WIDTHS;
}

function save(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const BTN = 'flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[10px] font-mono font-semibold uppercase border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA] hover:bg-[#263240] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer';
const HEAD = 'text-[10px] font-mono font-bold uppercase tracking-widest text-muted mb-1';

type Loaded = { text: string | null; note: string };

export const GpsDeniedLogView = memo(function GpsDeniedLogView({
  profile, drone, clearance, health, events, map, trajectory, survivors, arena, priorArena,
  missionState, onboard, armed, diag, linked, recorder,
}: AnalyzeViewProps) {
  const [widths, setWidths] = useState(loadWidths);
  const [mapMode, setMapMode] = useState<'3d' | '2d'>('2d');
  const [tab, setTab] = useState<'data' | 'plots' | 'logs'>('data');
  const [log, setLog] = useState<Loaded | null>(null);
  const [rows, setRows] = useState(0);

  useEffect(() => {
    const update = () => setRows(recorder.count());
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [recorder]);

  useEffect(() => {
    try { window.localStorage.setItem(WIDTHS_KEY, JSON.stringify(widths)); } catch { /* private mode */ }
  }, [widths]);

  const resize = useCallback((side: 'left' | 'right', delta: number) => {
    setWidths((w) => {
      const other = side === 'left' ? w.right : w.left;
      const room = window.innerWidth - other - MIN_CENTRE;
      const next = Math.min(clamp(w[side] + delta, LIMITS[side]), Math.max(LIMITS[side][0], room));
      return next === w[side] ? w : { ...w, [side]: next };
    });
  }, []);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    file.slice(0, LOG_LIMIT_BYTES).arrayBuffer().then(
      (b) => setLog(describeLog(file.name, file.size, new Uint8Array(b))),
      () => setLog({ text: null, note: `${file.name} could not be read.` }),
    );
    setTab('logs');
  };

  const snapshot = () => save(`offgrid_snapshot_${stamp()}.json`, `${JSON.stringify({
    saved_utc: new Date().toISOString(), linked, armed: linked ? armed : null, mission_state: linked ? missionState : null,
    drone, clearance, health, onboard, diagnostics: diag, survivors,
    map: map ? map.meta : null, planned_area: priorArena, events: events.slice(0, 200),
  }, null, 2)}\n`, 'application/json');

  const n = (v: number | null | undefined, unit: string, nd = 2) => (linked && typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(nd)} ${unit}` : '--');
  const deg = (v: number | null) => n(v === null ? null : (v * 180) / Math.PI, '°', 1);
  const data: [string, string][] = [
    ['Position X', n(drone.position.x, 'm')], ['Position Y', n(drone.position.y, 'm')], ['Position Z', n(drone.position.z, 'm')],
    ['Velocity X', n(drone.velocity.x, 'm/s')], ['Velocity Y', n(drone.velocity.y, 'm/s')], ['Velocity Z', n(drone.velocity.z, 'm/s')],
    ['Roll', deg(drone.attitude.roll)], ['Pitch', deg(drone.attitude.pitch)], ['Yaw', deg(drone.attitude.yaw)],
    ['Battery', n(drone.battery.percentage, '%', 0)], ['Battery voltage', n(drone.battery.voltage, 'V', 1)], ['Battery current', n(drone.battery.current, 'A', 1)],
    ['Flight mode', linked ? drone.mode : '--'], ['Armed', linked ? (armed ? 'yes' : 'no') : '--'], ['Mission state', linked ? missionState : '--'],
    ['Mission tree phase', diag?.mission?.phase ?? '--'], ['Commander', onboard ? (onboard.ready ? 'READY' : onboard.reason || 'NOT READY') : '--'],
  ];
  const wall = linked && clearance?.fresh && clearance.d !== null ? clearance.d : null;
  const wallLevel = wall === null || !clearance ? 'unknown' : wall < clearance.hard ? 'bad' : wall < clearance.slow ? 'warn' : 'ok';

  return (
    <div className="flex-1 flex flex-col overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <span className="font-display text-[19px] font-extrabold uppercase tracking-[0.07em] text-[#66FCF1] leading-none">Telemetry · GPS-DENIED</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={BTN} onClick={snapshot}><Braces size={12} /> Export snapshot</button>
          <button
            type="button" className={BTN} disabled={rows === 0} title={`One row per second while connected, the last ${MAX_ROWS} rows`}
            onClick={() => save(`offgrid_telemetry_${stamp()}.csv`, recorder.csv(), 'text/csv')}
          >
            <Table size={12} /> Export telemetry ({rows})
          </button>
          <label className={BTN}>
            <FileUp size={12} /> Load log
            <input type="file" accept=".ulg,.csv,.log,.txt" className="hidden" onChange={onFile} />
          </label>
        </div>
      </div>

      <div className="flex-1 flex min-h-0 overflow-x-auto px-3 pb-3">
        <div className="shrink-0 flex flex-col gap-2 min-h-0 overflow-y-auto" style={{ width: widths.left }}>
          <div className="h-44 shrink-0 rounded-lg overflow-hidden border border-[#2D3A47]"><CameraView mode="hardware" compact className="w-full h-full" /></div>
          <div className="glass-panel rounded-lg p-3">
            <div className={HEAD}>Sensors</div>
            <SensorRows diag={linked ? diag : null} />
            <StatusRow label="Nearest wall" value={wall === null ? 'UNAVAILABLE' : `${wall.toFixed(2)} m`} level={wallLevel} />
            <StatusRow label="Battery" value={linked && drone.battery.percentage !== null ? `${drone.battery.percentage.toFixed(0)} %` : 'UNAVAILABLE'} level={linked && drone.battery.percentage !== null ? 'ok' : 'unknown'} />
          </div>
          <div className="glass-panel rounded-lg p-3">
            <div className={HEAD}>Links</div>
            {Object.values(health).map((s) => <SystemHealthRow key={s.name} subsystem={s} />)}
          </div>
        </div>

        <ResizeDivider direction="vertical" accentColor="#66FCF1" onResize={(d) => resize('left', d)} onReset={() => setWidths((w) => ({ ...w, left: DEFAULT_WIDTHS.left }))} />

        <div className="flex-1 relative rounded-lg overflow-hidden border border-[#2D3A47]" style={{ minWidth: MIN_CENTRE }}>
          {mapMode === '3d' ? (
            <Suspense fallback={<div className="w-full h-full flex items-center justify-center font-mono text-xs text-[#66FCF1]">Loading 3D LiDAR View...</div>}>
              <LazyLidar3DView drone={drone} map={map} trajectory={trajectory} arena={arena} priorArena={priorArena} survivors={survivors} className="w-full h-full" />
            </Suspense>
          ) : (
            <OccupancyGridMap
              map={map} droneX={linked ? drone.position.x : null} droneY={linked ? drone.position.y : null} droneYaw={linked ? drone.attitude.yaw : null}
              trajectory={trajectory} survivors={survivors} grid={arena?.grid ?? null} startPoint={arena?.entry} startLabel="ENTRY / EXIT"
              priorArena={priorArena} emptyHint="GPS-DENIED SLAM · Awaiting /map_2d from onboard Jetson." className="w-full h-full"
            />
          )}
          <div className="absolute top-3 left-3 z-20 flex rounded-md border p-0.5 text-[10px] font-mono font-bold" style={{ background: 'rgba(31, 40, 51, 0.92)', borderColor: '#2D3A47' }}>
            {(['3d', '2d'] as const).map((m) => (
              <button
                key={m} type="button" onClick={() => setMapMode(m)} className="px-2 py-0.5 rounded uppercase"
                style={{ background: mapMode === m ? 'rgba(102, 252, 241, 0.18)' : 'transparent', color: mapMode === m ? '#66FCF1' : '#8A99A8' }}
              >
                {m === '3d' ? '3D LiDAR' : '2D Map'}
              </button>
            ))}
          </div>
        </div>

        <ResizeDivider direction="vertical" accentColor="#66FCF1" onResize={(d) => resize('right', -d)} onReset={() => setWidths((w) => ({ ...w, right: DEFAULT_WIDTHS.right }))} />

        <div className="shrink-0 glass-panel rounded-lg flex flex-col min-h-0 overflow-hidden" style={{ width: widths.right }}>
          <div className="flex gap-1 p-1.5 border-b text-[10px] font-mono font-bold uppercase border-[#2D3A47] bg-[#141A22]" role="tablist">
            {([['data', 'All data'], ['plots', 'Plots'], ['logs', 'Logs / nsh>']] as const).map(([id, label]) => (
              <button
                key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className="flex-1 py-1 rounded"
                style={{ background: tab === id ? 'rgba(102, 252, 241, 0.18)' : 'transparent', color: tab === id ? '#66FCF1' : '#8A99A8' }}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'data' && (
            <div className="flex-1 min-h-0 overflow-y-auto p-3">
              {data.map(([k, v]) => <StatusRow key={k} label={k} value={v} level={v === '--' ? 'unknown' : 'ok'} />)}
            </div>
          )}
          {/* Kept mounted so the curves go on while another tab is open. */}
          <div className={tab === 'plots' ? 'flex-1 min-h-0' : 'hidden'}>
            <TelemetryCharts drone={drone} clearance={clearance} accent="#66FCF1" />
          </div>
          {tab === 'logs' && (
            <div className="flex-1 min-h-0 flex flex-col gap-2 p-2 overflow-y-auto">
              {log && (
                <div className="shrink-0 rounded border p-2 border-[#2D3A47]">
                  <div className="flex items-start justify-between gap-2 text-[10px] font-mono text-[#66FCF1]">
                    <span>{log.note}</span>
                    <button type="button" aria-label="Close the log" onClick={() => setLog(null)}><X size={12} /></button>
                  </div>
                  {log.text !== null && <pre className="mt-1 max-h-60 overflow-auto text-[9px] leading-relaxed text-[#9EA4AA]">{log.text}</pre>}
                </div>
              )}
              <div className="flex-1 min-h-[180px]"><EventTimeline events={events} maxHeight="100%" /></div>
              <Px4Terminal profile={profile} drone={drone} events={events} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
