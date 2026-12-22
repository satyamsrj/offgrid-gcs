import { StatusPills } from '@/components/chrome/GpsDeniedStatus';
import type { Diag } from '@/config/gpsDeniedStatus';
import type { OperatingProfile } from '@/config/cockpitTypes';
import { memo, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Activity, Battery, Bell, ChevronDown, Compass, Layers, Radio,
  Settings as SettingsIcon, ShieldAlert, Navigation, Waypoints, Wifi, LineChart,
  Wrench, SlidersHorizontal,
} from 'lucide-react';
import { BatteryBar, SystemHealthRow, type PendingConfirmation } from '@/components/shared';
import { WallClearancePanel } from '@/components/shared/WallClearancePanel';
import type { CockpitView, DataSource } from '@/config/cockpitTypes';
import type {
  DroneState, MissionEvent, MissionState, SystemHealth, WallClearance,
} from '@/types';
import type { HardwareLinks, OnboardStatus } from '@/store';

interface TopBarProps {
  profile: OperatingProfile;
  diag: Diag | null;
  onLand: () => void;
  view: CockpitView;
  onChangeView: (v: CockpitView) => void;
  source: DataSource;
  drone: DroneState;
  health: SystemHealth;
  missionState: MissionState;
  clearance: WallClearance | null;
  clearanceMin: number | null;
  events: MissionEvent[];
  simState?: string;
  simAvailable?: boolean;
  hwState?: string;
  links?: HardwareLinks;
  armed?: boolean;
  onboard?: OnboardStatus | null;
  logsOpen: boolean;
  onToggleLogs: () => void;
  onRequestConfirm: (c: PendingConfirmation) => void;
  onEmergencyStop: () => void;
  onOpenConnect: () => void;
  onDisconnectHw?: () => void;
  onSimControl?: (action: 'start' | 'pause' | 'reset') => void;
  onNotice?: (msg: string) => void;
}

type PopoverKey = 'status' | 'mode' | 'vio' | 'alt' | 'link' | 'bat' | null;

const VIEW_TABS: { id: CockpitView; label: string; icon: React.ReactNode }[] = [
  { id: 'fly',      label: 'Fly',      icon: <Navigation size={13} /> },
  { id: 'plan',     label: 'Plan',     icon: <Waypoints size={13} /> },
  { id: 'setup',    label: 'Setup',    icon: <Wrench size={13} /> },
  { id: 'params',   label: 'Params',   icon: <SlidersHorizontal size={13} /> },
  { id: 'analyze',  label: 'Analyze',  icon: <LineChart size={13} /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon size={13} /> },
];

export const TopBar = memo(function TopBar({
  profile,
  diag,
  onLand,
  view,
  onChangeView,
  source,
  drone,
  health,
  missionState,
  clearance,
  clearanceMin,
  events,
  simState = 'STOPPED',
  hwState = 'DISCONNECTED',
  links,
  armed = false,
  onboard,
  logsOpen,
  onToggleLogs,
  onRequestConfirm,
  onEmergencyStop,
  onOpenConnect,
  onDisconnectHw,
  onSimControl,
  onNotice,
}: TopBarProps) {
  const [openMenu, setOpenMenu] = useState<PopoverKey>(null);
  const [estopHoldPct, setEstopHoldPct] = useState(0);
  const holdTimerRef = useRef<number | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const stopHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setEstopHoldPct(0);
  };

  const startHoldEstop = () => {
    stopHoldTimer();
    const start = performance.now();
    holdTimerRef.current = window.setInterval(() => {
      const elapsed = performance.now() - start;
      const pct = Math.min(100, (elapsed / 1100) * 100);
      setEstopHoldPct(pct);
      if (pct >= 100) {
        stopHoldTimer();
        setOpenMenu(null);
        onEmergencyStop();
      }
    }, 30);
  };

  const isHw = source === 'hardware';
  const denied = profile === 'gps_denied';
  const isLinked = isHw ? hwState === 'CONNECTED' : simState === 'RUNNING' || simState === 'STARTING';
  const isFlying = isHw ? armed : (simState === 'RUNNING' && missionState !== 'IDLE' && missionState !== 'COMPLETE');
  const isReady = isHw ? Boolean(isLinked && onboard?.ready) : simState === 'RUNNING';
  const isAborted = missionState === 'ABORT';

  const statusPill = isAborted
    ? { label: 'ABORT ACTIVE', color: '#EF4444', text: '#F87171', bg: 'rgba(220, 38, 38, 0.12)' }
    : isFlying
    ? { label: 'FLYING / ARMED', color: '#66FCF1', text: '#66FCF1', bg: 'rgba(102, 252, 241, 0.12)' }
    : isReady
    ? { label: 'READY TO FLY', color: '#34D399', text: '#34D399', bg: 'rgba(5, 150, 105, 0.12)' }
    : {
        label: isHw
          ? (hwState === 'CONNECTING' ? 'LINKING...' : isLinked ? 'NOT READY' : 'NOT CONNECTED')
          : (simState === 'PAUSED' ? 'SIM PAUSED' : 'NOT READY'),
        color: '#F59E0B',
        text: '#F59E0B',
        bg: 'rgba(217, 119, 6, 0.12)',
      };

  const vioOk = health.fastlio2?.status === 'TRACKING' || health.fastlio2?.status === 'ONLINE';
  const vioDegraded = health.fastlio2?.status === 'DEGRADED' || health.imu?.status === 'ONLINE';
  const vioColor = !isLinked ? '#7C848D' : vioOk ? '#34D399' : vioDegraded ? '#F59E0B' : '#EF4444';
  const vioText = !isLinked ? 'VIO STANDBY' : vioOk ? 'VIO LOCK' : health.fastlio2?.status ?? 'VIO';

  const altStr = drone.position.z !== null ? `${drone.position.z.toFixed(2)}m` : '--m';
  const altColor = drone.position.z !== null ? '#66FCF1' : '#7C848D';

  const rssiVal = links?.rssi?.rssi;
  const linkColor = isLinked ? '#34D399' : (isHw && hwState === 'DEGRADED') ? '#F59E0B' : '#7C848D';
  const linkLabel = isHw
    ? (rssiVal !== undefined ? `RSSI ${rssiVal}` : links?.ros === 'CONNECTED' ? 'WI-FI UP' : links?.radio === 'CONNECTED' ? 'RADIO UP' : 'LINK OFF')
    : (simState === 'RUNNING' ? 'ROS ACTIVE' : 'SIM OFF');

  const batPct = drone.battery.percentage;
  const batV = drone.battery.voltage;
  const batColor = batPct === null ? '#7C848D' : batPct > 50 ? '#34D399' : batPct > 20 ? '#F59E0B' : '#EF4444';
  const batLabel = batPct !== null
    ? `${batPct.toFixed(0)}%${batV !== null ? ` · ${batV.toFixed(1)}V` : ''}`
    : '--%';

  const alertCount = events.filter((e) => e.level === 'WARN' || e.level === 'ERROR').length;

  const pillBtn = (key: PopoverKey) =>
    `no-drag relative flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-mono transition-colors border ${
      openMenu === key ? 'border-[#3E5161] bg-[#263240]' : 'border-[#2D3A47] hover:bg-[#141A22] bg-[#1F2833]'
    }`;

  const toggle = (key: PopoverKey) => setOpenMenu((cur) => (cur === key ? null : key));

  return (
    <header
      ref={barRef}
      className={`app-drag relative z-40 h-[44px] pl-3 flex items-center justify-between gap-2 border-b select-none shrink-0 ${denied ? 'whitespace-nowrap' : ''}`}
      style={{
        background: '#1F2833',
        borderColor: '#2D3A47',
        paddingRight: '144px',
      }}
    >
      {/* ── LEFT: Brand + 4-View Switcher + Flight Status Pill ── */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={() => onChangeView('fly')}
          title="Go to Home (Fly View)"
          className="no-drag flex items-center gap-2 pr-2.5 border-r cursor-pointer hover:opacity-85 transition-opacity"
          style={{ borderColor: '#2D3A47' }}
        >
          <div className="w-6 h-6 rounded-md flex items-center justify-center" style={{ background: 'rgba(102, 252, 241,0.10)', border: '1px solid rgba(102, 252, 241,0.35)' }}>
            <Compass size={14} color="#66FCF1" />
          </div>
          <span className={`hidden ${denied ? 'min-[1520px]:inline' : 'xl:inline'} font-display text-[17px] font-extrabold tracking-[0.09em] text-[#66FCF1] uppercase leading-none`}>
            OFFGRID GCS
          </span>
        </button>

        {/* 6 Top-Level QGC/PX4 Views */}
        <nav className="no-drag flex items-center gap-0.5 p-0.5 rounded-md border shrink-0" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
          {VIEW_TABS.map((t) => {
            const active = view === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onChangeView(t.id)}
                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-ui font-medium transition-colors whitespace-nowrap"
                style={{
                  color: active ? '#C5C6C7' : '#7C848D',
                  background: active ? '#1F2833' : 'transparent',
                  boxShadow: active ? '0 1px 2px rgba(0, 0, 0, 0.06), inset 0 0 0 1px #2D3A47' : undefined,
                  fontWeight: active ? 600 : 500,
                }}
              >
                <span style={{ color: active ? '#66FCF1' : '#7C848D' }}>{t.icon}</span>
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Flight Status Pill Dropdown */}
        <div className="no-drag relative">
          <button
            type="button"
            onClick={() => toggle('status')}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-mono font-bold tracking-wider uppercase transition-all"
            style={{
              background: statusPill.bg,
              color: statusPill.text,
              border: `1px solid ${statusPill.color}44`,
            }}
          >
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: statusPill.color }} />
            <span>{statusPill.label}</span>
            <ChevronDown size={11} />
          </button>

          <AnimatePresence>
            {openMenu === 'status' && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.14 }}
                className={`glass-panel no-drag absolute left-0 top-9 w-72 rounded-lg p-3 z-50 space-y-2.5${denied ? ' whitespace-normal' : ''}`}
              >
                <div className="flex items-center justify-between text-[10px] font-mono">
                  <span className="text-muted uppercase font-semibold">VEHICLE READINESS</span>
                  <span className="font-bold" style={{ color: statusPill.text }}>{statusPill.label}</span>
                </div>
                <div className="p-2 rounded text-[10px] font-mono text-[#9EA4AA] leading-snug border" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                  {isHw
                    ? onboard?.reason || (isLinked ? 'Connected to vehicle' : 'Connect via Wi-Fi ROS or Telemetry Radio to arm and fly.')
                    : (simState === 'RUNNING' ? 'Simulation flight stack active.' : 'Simulation stopped. Start stack in Left Rail or switch to Hardware.')}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {isHw ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenMenu(null);
                          if (!isLinked) onOpenConnect();
                          else if (denied) {
                            onChangeView('fly');
                            onNotice?.('Use TAKEOFF on the left rail. The drone arms itself after its own checks pass.');
                          } else onRequestConfirm({
                            id: 'arm-takeoff',
                            label: 'ARM & TAKEOFF MISSION',
                            detail: 'Runs onboard preflight checks -> AUTO.TAKEOFF -> OFFBOARD',
                            severity: 'nav',
                            onConfirm: () => onNotice?.('Trigger takeoff from Left Rail once onboard commander reports READY.'),
                          });
                        }}
                        className="px-2 py-1.5 rounded text-[10px] font-mono font-bold uppercase border text-center"
                        style={{ borderColor: 'rgba(5,150,105,0.4)', background: 'rgba(5,150,105,0.10)', color: '#34D399' }}
                      >
                        {!isLinked ? 'Connect' : denied ? 'Go to takeoff' : 'Arm / Check'}
                      </button>
                      <button
                        type="button"
                        disabled={!isLinked}
                        title={denied ? 'Closes the link only. It does not disarm or stop the drone.' : undefined}
                        onClick={() => {
                          setOpenMenu(null);
                          if (denied && armed) {
                            onRequestConfirm({
                              id: 'unlink-armed',
                              label: 'DISCONNECT WHILE ARMED',
                              detail: 'Closes the link only. The drone keeps flying its mission and this screen can no longer command it.',
                              wrap: true,
                              severity: 'critical',
                              onConfirm: () => onDisconnectHw?.(),
                            });
                          } else onDisconnectHw?.();
                        }}
                        className="px-2 py-1.5 rounded text-[10px] font-mono font-bold uppercase border text-center disabled:opacity-40"
                        style={{ borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }}
                      >
                        {denied ? 'Disconnect link' : 'Disarm / Unlink'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => { setOpenMenu(null); onSimControl?.('start'); }}
                        disabled={simState === 'RUNNING'}
                        className="px-2 py-1.5 rounded text-[10px] font-mono font-bold uppercase border disabled:opacity-40"
                        style={{ borderColor: 'rgba(5,150,105,0.4)', background: 'rgba(5,150,105,0.10)', color: '#34D399' }}
                      >
                        Start Stack
                      </button>
                      <button
                        type="button"
                        onClick={() => { setOpenMenu(null); onSimControl?.('reset'); }}
                        className="px-2 py-1.5 rounded text-[10px] font-mono font-bold uppercase border"
                        style={{ borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }}
                      >
                        Disarm / Stop
                      </button>
                    </>
                  )}
                </div>

                {/* Hold-to-Confirm Emergency Stop */}
                <button
                  type="button"
                  onPointerDown={startHoldEstop}
                  onPointerUp={stopHoldTimer}
                  onPointerLeave={stopHoldTimer}
                  onPointerCancel={stopHoldTimer}
                  className="relative w-full h-9 rounded overflow-hidden border flex items-center justify-center gap-2 text-[10px] font-mono font-bold tracking-wider uppercase select-none cursor-pointer"
                  style={{ borderColor: 'rgba(220,38,38,0.45)', background: 'rgba(220,38,38,0.08)', color: '#EF4444' }}
                >
                  <div
                    className="absolute inset-y-0 left-0 pointer-events-none"
                    style={{ width: `${estopHoldPct}%`, background: 'rgba(220,38,38,0.22)' }}
                  />
                  <ShieldAlert size={13} className="relative z-10" />
                  <span className="relative z-10">
                    {estopHoldPct > 0
                      ? (denied ? 'KEEP HOLDING TO ABORT...' : 'KEEP HOLDING FOR E-STOP...')
                      : (denied ? 'HOLD TO ABORT AND LAND HERE' : 'HOLD TO EMERGENCY STOP')}
                  </span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* ── CENTER: Source Badge + Flight Mode Dropdown ── */}
      <div className="no-drag relative flex items-center gap-1.5">
        <span
          className="px-2 py-0.5 rounded text-[9px] font-mono font-bold tracking-widest uppercase border"
          style={
            source === 'simulation'
              ? { borderColor: 'rgba(102, 252, 241,0.35)', background: 'rgba(102, 252, 241,0.10)', color: '#66FCF1' }
              : { borderColor: 'rgba(217,119,6,0.35)', background: 'rgba(217,119,6,0.10)', color: '#F59E0B' }
          }
        >
          {source === 'simulation' ? 'SIM' : 'HW'}
        </span>

        <button
          type="button"
          onClick={() => toggle('mode')}
          className="flex items-center gap-1.5 px-3 py-1 rounded-md border text-[11px] font-mono font-semibold tracking-wider uppercase transition-colors hover:bg-[#141A22]"
          style={{ borderColor: '#2D3A47', background: '#1F2833', color: '#C5C6C7' }}
        >
          <span>{drone.mode && drone.mode !== '--' ? drone.mode : denied ? 'MODE --' : 'POSITION HOLD'}</span>
          <ChevronDown size={12} color="#7C848D" />
        </button>

        <AnimatePresence>
          {openMenu === 'mode' && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.14 }}
              className={`glass-panel no-drag absolute left-0 top-9 w-52 rounded-lg p-1.5 z-50 flex flex-col gap-0.5${denied ? ' whitespace-normal' : ''}`}
            >
              {denied && (
                <>
                  <div className="px-2.5 py-1.5 text-[9px] font-mono text-[#9EA4AA] leading-snug">
                    The mode is set by the drone or the RC transmitter. This screen can only ask for a landing.
                  </div>
                  <button
                    type="button"
                    disabled={!isLinked}
                    onClick={() => {
                      setOpenMenu(null);
                      onRequestConfirm({
                        id: 'mode-land',
                        label: 'LAND NOW',
                        detail: 'PX4 AUTO.LAND straight down where the drone is now',
                        severity: 'caution',
                        onConfirm: onLand,
                      });
                    }}
                    className="flex flex-col items-start px-2.5 py-1.5 rounded text-left hover:bg-[#141A22] transition-colors disabled:opacity-40"
                  >
                    <span className="text-[11px] font-mono font-semibold" style={{ color: 'var(--text-primary)' }}>Land (AUTO)</span>
                    <span className="text-[9px] font-mono text-muted">Straight down, no return to the pad</span>
                  </button>
                </>
              )}
              {!denied && [
                { id: 'POSCTL',   label: 'Position Hold', desc: 'VIO / optical-flow hover' },
                { id: 'OFFBOARD', label: 'Offboard',      desc: 'Autonomous FUEL / ROS' },
                { id: 'MANUAL',   label: 'Manual',        desc: 'Direct RC / IMU assist' },
                { id: 'LAND',     label: 'Land (AUTO)',   desc: 'Immediate vertical landing' },
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    if (m.id === 'LAND') {
                      onRequestConfirm({
                        id: 'mode-land',
                        label: 'SWITCH TO AUTO.LAND',
                        detail: 'Commands PX4 vertical landing at current local XYZ',
                        severity: 'caution',
                        onConfirm: onEmergencyStop,
                      });
                    } else if (m.id === 'POSCTL' && source === 'simulation' && simState === 'RUNNING') {
                      onSimControl?.('pause');
                    } else {
                      onNotice?.(`Flight mode "${m.label}" is managed onboard by mission commander / PX4 (${drone.mode || 'STANDBY'}).`);
                    }
                  }}
                  className="flex flex-col items-start px-2.5 py-1.5 rounded text-left hover:bg-[#141A22] transition-colors"
                >
                  <span className="text-[11px] font-mono font-semibold text-[#C5C6C7]">{m.label}</span>
                  <span className="text-[9px] font-mono text-muted">{m.desc}</span>
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* ── RIGHT: Clickable Status Indicators ── */}
      <div className="no-drag flex items-center gap-1.5">
        {denied && <StatusPills diag={isLinked ? diag : null} />}
        <div className={denied ? 'hidden' : 'relative hidden md:block'}>
          <button type="button" onClick={() => toggle('vio')} className={pillBtn('vio')} title="VIO / Localization Health">
            <Activity size={11} color={vioColor} />
            <span className="font-semibold tabular-nums" style={{ color: vioColor }}>{vioText}</span>
          </button>
          <AnimatePresence>
            {openMenu === 'vio' && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                className={`glass-panel no-drag absolute right-0 top-9 w-64 rounded-lg p-3 z-50${denied ? ' whitespace-normal' : ''}`}
              >
                <div className="text-[10px] font-mono font-bold uppercase tracking-wider text-muted mb-2">
                  GPS-DENIED VIO / SLAM HEALTH
                </div>
                {(['fastlio2', 'imu', 'lidar', 'planner'] as const).map((k) => (
                  <SystemHealthRow key={k} subsystem={health[k]} />
                ))}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className={denied ? 'relative hidden min-[1400px]:block' : 'relative hidden sm:block'}>
          <button type="button" onClick={() => toggle('alt')} className={pillBtn('alt')} title="Rangefinder / Local Altitude & Wall Clearance">
            <Layers size={11} color={altColor} />
            <span className="tabular-nums font-semibold text-[#C5C6C7]">{altStr}</span>
          </button>
          <AnimatePresence>
            {openMenu === 'alt' && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                className={`glass-panel no-drag absolute right-0 top-9 w-64 rounded-lg overflow-hidden z-50${denied ? ' whitespace-normal' : ''}`}
              >
                <WallClearancePanel clearance={clearance} minD={clearanceMin} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="relative">
          <button type="button" onClick={() => toggle('link')} className={pillBtn('link')} title="Telemetry & ROS Link Health">
            {isHw ? <Radio size={11} color={linkColor} /> : <Wifi size={11} color={linkColor} />}
            <span className="tabular-nums font-semibold" style={{ color: linkColor }}>{linkLabel}</span>
          </button>
          <AnimatePresence>
            {openMenu === 'link' && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                className={`glass-panel no-drag absolute right-0 top-9 w-64 rounded-lg p-3 z-50 space-y-2 text-[10px] font-mono${denied ? ' whitespace-normal' : ''}`}
              >
                <div className="font-bold uppercase tracking-wider text-muted">LINK TELEMETRY</div>
                {isHw ? (
                  <>
                    <div className="flex justify-between"><span className="text-muted">Wi-Fi (ROS)</span><span className="text-[#C5C6C7] font-semibold">{links?.ros ?? 'OFF'}</span></div>
                    <div className="flex justify-between"><span className="text-muted">Radio (MAVLink)</span><span className="text-[#C5C6C7] font-semibold">{links?.radio ?? 'OFF'}</span></div>
                    <div className="flex justify-between"><span className="text-muted">RSSI</span><span className="text-[#C5C6C7] font-semibold">{links?.rssi ? `${links.rssi.rssi}/${links.rssi.remrssi}` : '--'}</span></div>
                    <button
                      type="button"
                      onClick={() => { setOpenMenu(null); onOpenConnect(); }}
                      className="w-full py-1.5 rounded border text-center font-bold uppercase"
                      style={{ borderColor: '#66FCF1', background: 'rgba(102, 252, 241,0.10)', color: '#66FCF1' }}
                    >
                      Configure Connections
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between"><span className="text-muted">ROS Bridge</span><span className="text-[#C5C6C7] font-semibold">{health.ros2?.status}</span></div>
                    <div className="flex justify-between"><span className="text-muted">PX4 SITL</span><span className="text-[#C5C6C7] font-semibold">{health.px4?.status}</span></div>
                    <button
                      type="button"
                      onClick={() => { setOpenMenu(null); onChangeView('settings'); }}
                      className="w-full py-1.5 rounded border text-center font-bold uppercase"
                      style={{ borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }}
                    >
                      Runtime Settings
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="relative">
          <button type="button" onClick={() => toggle('bat')} className={pillBtn('bat')} title="Battery Status">
            <Battery size={12} color={batColor} />
            <span className="tabular-nums font-semibold" style={{ color: batColor }}>{batLabel}</span>
          </button>
          <AnimatePresence>
            {openMenu === 'bat' && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                className={`glass-panel no-drag absolute right-0 top-9 w-56 rounded-lg p-3 z-50${denied ? ' whitespace-normal' : ''}`}
              >
                <BatteryBar percentage={drone.battery.percentage} voltage={drone.battery.voltage} current={drone.battery.current} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <button
          type="button"
          onClick={onToggleLogs}
          title="Toggle MAVLink / ROS Console & Logs"
          className={`no-drag relative flex items-center justify-center w-8 h-7 rounded-md border transition-colors ${
            logsOpen ? 'border-[#66FCF1] bg-[#66FCF1]/10 text-[#66FCF1]' : 'border-[#2D3A47] bg-[#1F2833] text-[#9EA4AA] hover:bg-[#141A22]'
          }`}
        >
          <Bell size={13} />
          {alertCount > 0 && (
            <span
              className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-1 rounded-full text-[8px] font-mono font-bold flex items-center justify-center"
              style={{ background: '#F59E0B', color: '#0B0C10' }}
            >
              {alertCount > 99 ? '99+' : alertCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
});
