import { operatorChecksDone, type OperatorChecks } from '@/components/chrome/GpsDeniedStatus';
import type { ArenaPriorConfig } from '@/config/arenaPriorConfig';
import type { Diag } from '@/config/gpsDeniedStatus';
import type { OnboardAction } from '@/store';
import { lazy, memo, Suspense, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronUp, ChevronDown, Crosshair, MapPin, Navigation, Terminal, X } from 'lucide-react';
import { OccupancyGridMap, type MapCoordEvent } from '@/components/maps/OccupancyGridMap';
import { Sim3DView } from '@/components/maps/Sim3DView';
import { CameraView } from '@/components/camera/CameraView';

const LazyMap3DViewport = lazy(() => import('@/components/maps/Map3DViewport'));
const LazyLidar3DView = lazy(() => import('@/components/maps/Lidar3DView'));
import { EventTimeline, SlideToConfirm, type PendingConfirmation } from '@/components/shared';
import { LeftRail } from '@/components/chrome/LeftRail';
import { CameraPipCard } from '@/components/chrome/CameraPipCard';
import { RightHudPanel } from '@/components/chrome/RightHudPanel';
import type { DataSource, LocalMissionPlan, OperatingProfile } from '@/config/cockpitTypes';
import type {
  AutonomyInfo, DroneState, MissionEvent, MissionPhase, MissionState,
  NextWaypoint, OccupancyGrid, Survivor, SystemHealth, TrajectoryPoint, WallClearance,
} from '@/types';
import type { ArenaInfo, OnboardStatus } from '@/store';
import type { useAirMouse } from '@/hooks/useAirMouse';

interface FlyViewProps {
  profile: OperatingProfile;
  source: DataSource;
  canSwitchSource: boolean;
  onToggleSource: () => void;
  drone: DroneState;
  map: OccupancyGrid | null;
  trajectory: TrajectoryPoint[];
  survivors: Survivor[];
  arena: ArenaInfo | null;
  nextWaypoint: NextWaypoint | null;
  missionState: MissionState;
  missionPhases: MissionPhase[];
  missionTimer: number;
  autonomy: AutonomyInfo;
  health: SystemHealth;
  clearance: WallClearance | null;
  clearanceMin: number | null;
  events: MissionEvent[];
  simState: string;
  simAvailable: boolean;
  hwConnected: boolean;
  armed: boolean;
  onboard: OnboardStatus | null;
  plan: LocalMissionPlan;
  onAddWaypoint: (x: number, y: number, z?: number, note?: string) => void;
  onSetCustomOrigin: (origin: { x: number; y: number } | null) => void;
  onClearTrail: () => void;
  onOpenConnect: () => void;
  pendingConfirm: PendingConfirmation | null;
  onRequestConfirm: (c: PendingConfirmation) => void;
  onCancelConfirm: () => void;
  onSimControl: (action: 'start' | 'pause' | 'reset') => void;
  onHwCommand: (action: OnboardAction) => void;
  // GPS-denied only
  diag: Diag | null;
  priorArena: ArenaPriorConfig | null;
  operatorChecks: OperatorChecks;
  onOperatorChecks: (c: OperatorChecks) => void;
  logsOpen: boolean;
  onToggleLogs: () => void;
  notice: string | null;
  onNotice: (msg: string) => void;
  airMouse: ReturnType<typeof useAirMouse>;
}

export const FlyView = memo(function FlyView({
  profile,
  source,
  canSwitchSource,
  onToggleSource,
  drone,
  map,
  trajectory,
  survivors,
  arena,
  nextWaypoint,
  missionState,
  missionPhases,
  missionTimer,
  autonomy,
  health,
  clearance,
  clearanceMin,
  events,
  simState,
  simAvailable,
  hwConnected,
  armed,
  onboard,
  plan,
  onAddWaypoint,
  onSetCustomOrigin,
  onClearTrail,
  onOpenConnect,
  pendingConfirm,
  onRequestConfirm,
  onCancelConfirm,
  onSimControl,
  onHwCommand,
  logsOpen,
  onToggleLogs,
  notice,
  onNotice,
  diag,
  priorArena,
  operatorChecks,
  onOperatorChecks,
  airMouse,
}: FlyViewProps) {
  const [swapped, setSwapped] = useState(false);
  const [pipCollapsed, setPipCollapsed] = useState(false);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [lidarView, setLidarView] = useState<'2d' | '3d'>('3d');
  const [cursorCoords, setCursorCoords] = useState<{ x: number; y: number; cellLabel?: string } | null>(null);
  const [clickPopup, setClickPopup] = useState<MapCoordEvent | null>(null);

  const readyForTakeoff = source === 'hardware' && hwConnected && Boolean(onboard?.ready) && !onboard?.busy;
  const warnCount = events.filter((e) => e.level === 'WARN' || e.level === 'ERROR').length;

  const mapNode = (isPip: boolean) => (
    <OccupancyGridMap
      key={`map-${profile}-${isPip ? 'pip' : 'main'}`}
      map={map}
      droneX={drone.position.x}
      droneY={drone.position.y}
      droneYaw={drone.attitude.yaw}
      trajectory={trajectory}
      survivors={survivors}
      grid={arena?.grid ?? null}
      startPoint={arena?.entry ?? { x: 0, y: 0 }}
      startLabel="ENTRY / EXIT"
      nextWaypoint={nextWaypoint}
      plannedWaypoints={plan.waypoints}
      customOrigin={plan.customOrigin}
      priorArena={profile === 'gps_denied' ? priorArena : null}
      compactControls={isPip}
      toolbarTopClass="top-3 right-3"
      onClearTrail={onClearTrail}
      onCursorMove={isPip ? undefined : setCursorCoords}
      onMapClick={isPip ? undefined : (pt) => setClickPopup(pt)}
      emptyHint={
        profile === 'simulation'
          ? 'SIMULATION SITL · Awaiting /map_2d from Gazebo / FAST-LIO2.'
          : 'GPS-DENIED SLAM · Awaiting /map_2d from onboard Jetson.'
      }
      className="w-full h-full"
    />
  );

  const effective3D = profile === 'gps_enabled' || (profile === 'gps_denied' && lidarView === '3d');

  return (
    <div className="relative flex-1 flex overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      {/* ── CENTER FULL-BLEED CANVAS STAGE ── */}
      <div className="relative flex-1 overflow-hidden min-w-0">
        {swapped ? (
          <CameraView mode={source} className="w-full h-full" />
        ) : profile === 'gps_enabled' ? (
          <Suspense
            fallback={
              <div className="w-full h-full flex items-center justify-center font-mono text-xs text-[#66FCF1]" style={{ background: '#0B0C10' }}>
                Loading 3D Satellite Map...
              </div>
            }
          >
            <LazyMap3DViewport
              key={`map3d-${profile}`}
              drone={drone}
              onClearTrail={onClearTrail}
              className="w-full h-full"
            />
          </Suspense>
        ) : profile === 'simulation' ? (
          <Sim3DView
            key={`arena-${profile}`}
            mode="arena"
            drone={drone}
            map={map}
            trajectory={trajectory}
            arena={arena}
            survivors={survivors}
            nextWaypoint={nextWaypoint}
            plannedWaypoints={plan.waypoints}
            onClearTrail={onClearTrail}
            className="w-full h-full"
          />
        ) : (
          <>
            {lidarView === '3d' ? (
              <Suspense
                fallback={
                  <div className="w-full h-full flex items-center justify-center font-mono text-xs text-[#66FCF1]" style={{ background: '#0B0C10' }}>
                    Loading 3D LiDAR View...
                  </div>
                }
              >
                <LazyLidar3DView
                  key={`lidar3d-${profile}`}
                  drone={drone}
                  map={map}
                  trajectory={trajectory}
                  arena={arena}
                  survivors={survivors}
                  nextWaypoint={nextWaypoint}
                  plannedWaypoints={plan.waypoints}
                  priorArena={priorArena}
                  onClearTrail={onClearTrail}
                  className="w-full h-full"
                />
              </Suspense>
            ) : (
              mapNode(false)
            )}
            <div className="absolute top-3 left-3 z-20 flex items-center gap-1.5">
              <div
                className="px-2.5 py-1 rounded-md border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 pointer-events-none"
                style={{
                  background: 'rgba(31, 40, 51, 0.92)',
                  borderColor: '#66FCF1',
                  color: '#66FCF1',
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#66FCF1]" />
                {lidarView === '3d' ? 'GPS-DENIED · 3D LIDAR' : 'GPS-DENIED · 2D SLAM'}
              </div>
              <div
                className="flex items-center rounded-md border p-0.5"
                style={{ background: 'rgba(31, 40, 51, 0.92)', borderColor: '#2D3A47' }}
              >
                {(['3d', '2d'] as const).map((mode) => {
                  const active = lidarView === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setLidarView(mode);
                        setClickPopup(null);
                      }}
                      className="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase transition-colors"
                      style={{
                        background: active ? 'rgba(102, 252, 241, 0.18)' : 'transparent',
                        color: active ? '#66FCF1' : '#8A99A8',
                      }}
                    >
                      {mode === '2d' ? '2D Map' : '3D LiDAR'}
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        )}

        {/* Map Left-Click Popup Menu */}
        <AnimatePresence>
          {clickPopup && !swapped && !effective3D && (
            <motion.div
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.12 }}
              className="glass-panel absolute z-30 rounded-lg p-2 w-52 space-y-1"
              style={{
                left: Math.min(Math.max(12, clickPopup.screenX - 90), 820),
                top: Math.max(12, clickPopup.screenY - 96),
                borderColor: '#66FCF1',
              }}
            >
              <div className="flex items-center justify-between text-[9px] font-mono text-muted pb-1 border-b" style={{ borderColor: '#2D3A47' }}>
                <span className="font-semibold text-[#C5C6C7]">
                  {clickPopup.cellLabel ? `CELL ${clickPopup.cellLabel} · ` : ''}
                  ({clickPopup.x.toFixed(1)}, {clickPopup.y.toFixed(1)}) m
                </span>
                <button type="button" onClick={() => setClickPopup(null)} className="text-muted hover:text-text">
                  <X size={11} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  onAddWaypoint(clickPopup.x, clickPopup.y, 1.2, clickPopup.cellLabel ? `Cell ${clickPopup.cellLabel}` : undefined);
                  onNotice(profile === 'gps_denied'
                    ? `Pinned (${clickPopup.x.toFixed(1)}, ${clickPopup.y.toFixed(1)}) m on this screen only. Nothing was sent to the drone.`
                    : `Pinned local target (${clickPopup.x.toFixed(1)}, ${clickPopup.y.toFixed(1)}) m — edit in Plan tab.`);
                  setClickPopup(null);
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[10px] font-mono font-semibold text-left hover:bg-[#263240]"
                style={{ color: '#66FCF1' }}
              >
                <Navigation size={12} />
                {profile === 'gps_denied' ? 'Pin, local only' : 'Go To / Pin'} ({clickPopup.x.toFixed(1)}, {clickPopup.y.toFixed(1)})
              </button>
              <button
                type="button"
                onClick={() => {
                  onSetCustomOrigin({ x: clickPopup.x, y: clickPopup.y });
                  onNotice(`Set local GCS origin marker at (${clickPopup.x.toFixed(1)}, ${clickPopup.y.toFixed(1)}) m.`);
                  setClickPopup(null);
                }}
                className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-[10px] font-mono text-left text-[#C5C6C7] hover:bg-[#263240]"
              >
                <Crosshair size={12} color="#9EA4AA" />
                Set Origin Here
              </button>
              {plan.customOrigin && (
                <button
                  type="button"
                  onClick={() => { onSetCustomOrigin(null); setClickPopup(null); }}
                  className="w-full flex items-center gap-2 px-2 py-1 rounded text-[9px] font-mono text-left text-muted hover:bg-[#263240]"
                >
                  <MapPin size={11} /> Reset Default Origin
                </button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── FLOATING LEFT RAIL ── */}
        <div className={`absolute left-3 z-20 ${profile === 'gps_denied' ? 'top-14' : 'top-1/2 -translate-y-1/2'}`}>
          <LeftRail
            profile={profile}
            diag={diag}
            operatorReady={operatorChecksDone(operatorChecks)}
            source={source}
            canSwitchSource={canSwitchSource}
            onToggleSource={onToggleSource}
            simState={simState}
            simAvailable={simAvailable}
            hwConnected={hwConnected}
            armed={armed}
            readyForTakeoff={readyForTakeoff}
            show3D={effective3D}
            onToggle3D={() => { setLidarView((v) => (v === '3d' ? '2d' : '3d')); setClickPopup(null); }}
            onOpenConnect={onOpenConnect}
            onRequestConfirm={onRequestConfirm}
            onSimControl={onSimControl}
            onHwCommand={onHwCommand}
            onNotice={onNotice}
          />
        </div>

        {/* ── BOTTOM-LEFT FLOATING CAMERA PIP CARD ── */}
        <div
          className="absolute left-3 z-20 transition-all duration-200"
          style={{ bottom: logsOpen ? 236 : 14 }}
        >
          <CameraPipCard
            swapped={swapped}
            collapsed={pipCollapsed}
            onToggleSwap={() => { setSwapped((v) => !v); setClickPopup(null); }}
            onToggleCollapse={() => setPipCollapsed((v) => !v)}
          >
            {swapped ? mapNode(true) : <CameraView mode={source} compact className="w-full h-full" />}
          </CameraPipCard>
        </div>

        {/* ── TOAST NOTICE ── */}
        <AnimatePresence>
          {notice && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="glass-panel absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full text-[10px] font-mono text-[#C5C6C7] border font-medium"
              style={{ borderColor: '#66FCF1' }}
            >
              {notice}
            </motion.div>
          )}
        </AnimatePresence>

        {/* ── BOTTOM-CENTER CONTEXTUAL BAR ── */}
        <div
          className="absolute left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 pointer-events-none transition-all duration-200"
          style={{ bottom: logsOpen ? 232 : 12 }}
        >
          <div className="pointer-events-auto">
            <SlideToConfirm action={pendingConfirm} onCancel={onCancelConfirm} />
          </div>

          <div className="flex items-center gap-2 pointer-events-auto">
            <div className="glass-panel rounded-full px-3 py-1 flex items-center gap-2 text-[10px] font-mono tabular-nums text-[#9EA4AA]">
              <Crosshair size={11} color="#66FCF1" />
              {cursorCoords ? (
                <span>
                  X <strong className="text-[#C5C6C7]">{cursorCoords.x.toFixed(2)}</strong> m · Y{' '}
                  <strong className="text-[#C5C6C7]">{cursorCoords.y.toFixed(2)}</strong> m
                  {cursorCoords.cellLabel && <span className="text-[#66FCF1] font-bold ml-1.5">[{cursorCoords.cellLabel}]</span>}
                </span>
              ) : (
                <span>LOCAL NED ORIGIN (0.00, 0.00)</span>
              )}
            </div>

            <button
              type="button"
              onClick={onToggleLogs}
              className="glass-panel rounded-full px-3 py-1 flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider text-[#9EA4AA] hover:text-[#C5C6C7]"
            >
              <Terminal size={11} color={warnCount > 0 ? '#F59E0B' : '#7C848D'} />
              <span>Console</span>
              <span className="px-1.5 rounded-full text-[9px] tabular-nums font-bold" style={{ background: '#263240', color: warnCount > 0 ? '#F59E0B' : '#9EA4AA' }}>
                {events.length}
              </span>
              {logsOpen ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
            </button>
          </div>
        </div>

        {/* ── COLLAPSIBLE MAVLINK / ROS CONSOLE DRAWER ── */}
        <AnimatePresence>
          {logsOpen && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 220, opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="glass-panel absolute bottom-0 inset-x-0 z-25 border-t border-l-0 border-r-0 border-b-0 flex flex-col overflow-hidden"
              style={{ borderColor: '#2D3A47', background: '#1F2833' }}
            >
              <div className="flex items-center justify-between px-3 py-1.5 border-b text-[10px] font-mono uppercase tracking-widest text-[#9EA4AA]" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                <span className="flex items-center gap-2 font-semibold">
                  <Terminal size={11} color="#66FCF1" />
                  MAVLINK / ROS CONSOLE &amp; EVENT STREAM
                </span>
                <button type="button" onClick={onToggleLogs} className="text-muted hover:text-text flex items-center gap-1">
                  CLOSE <ChevronDown size={12} />
                </button>
              </div>
              <div className="flex-1 min-h-0 px-2 py-1 overflow-hidden">
                <EventTimeline events={events} maxHeight="100%" />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── RIGHT COLLAPSIBLE HUD & TELEMETRY PANEL ── */}
      <RightHudPanel
        source={source}
        collapsed={hudCollapsed}
        onToggleCollapse={() => setHudCollapsed((v) => !v)}
        drone={drone}
        missionState={missionState}
        missionPhases={missionPhases}
        missionTimer={missionTimer}
        autonomy={autonomy}
        survivors={survivors}
        health={health}
        clearance={clearance}
        clearanceMin={clearanceMin}
        onboard={onboard}
        denied={profile === 'gps_denied' ? { diag: hwConnected ? diag : null, checks: operatorChecks, onChecks: onOperatorChecks, armed } : undefined}
        airMouse={airMouse}
      />
    </div>
  );
});
