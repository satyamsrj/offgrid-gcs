import type { SubsystemHealth, SubsystemStatus, MissionPhase, MissionState } from '@/types';

// ─── Status color map (Crisp Daylight Studio) ─────────────────

export function statusColor(status: SubsystemStatus): string {
  switch (status) {
    case 'ONLINE':
    case 'CONNECTED':
    case 'TRACKING':
    case 'RUNNING':
    case 'READY':
      return '#34D399';
    case 'DEGRADED':
      return '#F59E0B';
    case 'OFFLINE':
    case 'UNKNOWN':
      return '#EF4444';
    default:
      return '#7C848D';
  }
}

export function statusDotClass(status: SubsystemStatus): string {
  switch (status) {
    case 'ONLINE':
    case 'CONNECTED':
    case 'TRACKING':
    case 'RUNNING':
    case 'READY':
      return 'online';
    case 'DEGRADED':
      return 'degraded';
    case 'OFFLINE':
    case 'UNKNOWN':
      return 'offline';
    default:
      return 'idle';
  }
}

// ─── SystemHealthRow ──────────────────────────────────────────

interface SystemHealthRowProps {
  subsystem: SubsystemHealth;
}

export function SystemHealthRow({ subsystem }: SystemHealthRowProps) {
  const color = statusColor(subsystem.status);
  return (
    <div className="flex items-center justify-between py-1.5 border-b last:border-b-0" style={{ borderColor: '#2D3A47' }}>
      <span className="text-[10px] font-mono tracking-wider uppercase text-[#9EA4AA]">{subsystem.name}</span>
      <div className="flex items-center gap-2">
        <span className={`status-dot ${statusDotClass(subsystem.status)}`} />
        <span className="text-[10px] font-mono tracking-wider font-semibold" style={{ color }}>
          {subsystem.status}
        </span>
      </div>
    </div>
  );
}

// ─── TelemetryValue ───────────────────────────────────────────

interface TelemetryValueProps {
  label: string;
  value: string | number;
  unit?: string;
  color?: string;
  highlighted?: boolean;
}

export function TelemetryValue({ label, value, unit, color = '#C5C6C7', highlighted }: TelemetryValueProps) {
  return (
    <div
      className="flex items-center justify-between py-1"
      style={highlighted ? { background: 'rgba(102, 252, 241,0.08)', padding: '3px 6px', margin: '0 -6px', borderRadius: 4 } : undefined}
    >
      <span className="text-[10px] font-mono tracking-wider text-muted uppercase">{label}</span>
      <span className="text-[12px] font-mono font-semibold tabular-nums" style={{ color }}>
        {value}{unit && <span className="text-muted ml-1 text-[10px] font-normal">{unit}</span>}
      </span>
    </div>
  );
}

// ─── PanelHeader ──────────────────────────────────────────────

interface PanelHeaderProps {
  title: string;
  accent?: string;
  right?: React.ReactNode;
}

export function PanelHeader({ title, accent, right }: PanelHeaderProps) {
  return (
    <div
      className="flex items-center justify-between px-3 py-1.5 border-b"
      style={{ borderColor: '#2D3A47', background: '#141A22' }}
    >
      <span className="flex items-center gap-2">
        <span className="inline-block w-[3px] h-3 rounded-sm" style={{ background: accent || '#66FCF1' }} />
        <span
          className="text-[10px] font-mono tracking-[0.14em] uppercase font-semibold"
          style={{ color: '#C5C6C7' }}
        >
          {title}
        </span>
      </span>
      {right}
    </div>
  );
}

// ─── MissionStateTracker ──────────────────────────────────────

interface MissionStateTrackerProps {
  phases: MissionPhase[];
  current: MissionState;
}

const STATE_LABELS: Record<string, string> = {
  INIT: 'INIT',
  TAKEOFF: 'TAKEOFF',
  LOCALIZATION: 'LOCALIZE',
  EXPLORE: 'EXPLORE',
  SURVIVOR_DETECTED: 'SURVIVOR',
  CONTINUE_EXPLORE: 'CONTINUE',
  RETURN: 'RETURN',
  LAND: 'LAND',
};

export function MissionStateTracker({ phases, current: _current }: MissionStateTrackerProps) {
  return (
    <div className="flex flex-col gap-0.5">
      {phases.map((phase) => {
        const isActive = phase.status === 'ACTIVE';
        const isDone = phase.status === 'COMPLETE';
        const isFailed = phase.status === 'FAILED';
        const color = isDone ? '#34D399' : isActive ? '#66FCF1' : isFailed ? '#EF4444' : '#94A3B8';
        const symbol = isDone ? '✓' : isActive ? '●' : isFailed ? '✗' : '○';

        return (
          <div key={phase.state} className="flex items-center gap-2 py-0.5">
            <span className="text-[10px] font-mono w-3 text-center font-bold" style={{ color }}>
              {symbol}
            </span>
            <span
              className="text-[10px] font-mono tracking-wider uppercase"
              style={{ color: isActive ? '#66FCF1' : isDone ? '#C5C6C7' : '#7C848D', fontWeight: isActive ? 700 : 500 }}
            >
              {STATE_LABELS[phase.state] || phase.state}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export { EventTimeline } from './EventTimeline';
export { AttitudeHUD } from './AttitudeHUD';
export { TelemetryCharts } from './TelemetryCharts';
export { SlideToConfirm, type PendingConfirmation } from './SlideToConfirm';

// ─── BatteryBar ───────────────────────────────────────────────

interface BatteryBarProps {
  percentage: number | null;
  voltage: number | null;
  current?: number | null;
}

export function BatteryBar({ percentage, voltage, current }: BatteryBarProps) {
  const isAvailable = percentage !== null && !isNaN(percentage);
  const color = !isAvailable ? '#7C848D' : percentage > 50 ? '#34D399' : percentage > 20 ? '#F59E0B' : '#EF4444';
  const pctStr = isAvailable ? `${percentage.toFixed(0)}%` : '--';
  const voltStr = voltage !== null && !isNaN(voltage) ? `${voltage.toFixed(1)} V` : '-- V';
  const currStr = current !== null && current !== undefined && !isNaN(current) ? `${current.toFixed(1)} A` : '-- A';

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-mono tracking-widest text-muted uppercase">BATTERY</span>
        <span className="text-[13px] font-mono font-bold tabular-nums" style={{ color }}>
          {pctStr}
        </span>
      </div>
      <div className="h-1.5 w-full rounded-sm overflow-hidden" style={{ background: '#2D3A47' }}>
        <div
          className="h-full transition-all duration-1000"
          style={{ width: `${isAvailable ? Math.max(0, Math.min(100, percentage)) : 0}%`, background: color }}
        />
      </div>
      <div className="flex gap-3">
        <span className="text-[10px] font-mono text-muted tabular-nums">{voltStr}</span>
        <span className="text-[10px] font-mono text-muted tabular-nums">{currStr}</span>
      </div>
    </div>
  );
}

// ─── TopBarBadge ──────────────────────────────────────────────

interface TopBarBadgeProps {
  label: string;
  value: string;
  color?: string;
  dot?: boolean;
  dotStatus?: 'online' | 'offline' | 'active' | 'degraded' | 'idle';
}

export function TopBarBadge({ label, value, color, dot, dotStatus }: TopBarBadgeProps) {
  return (
    <div
      className="flex items-center gap-2 px-3 py-1.5 border-l"
      style={{ borderColor: '#2D3A47' }}
    >
      {dot && <span className={`status-dot ${dotStatus || 'idle'}`} />}
      <div className="flex flex-col">
        <span className="text-[8px] font-mono tracking-[0.18em] text-muted uppercase">{label}</span>
        <span
          className="text-[11px] font-mono tracking-wider font-semibold uppercase tabular-nums"
          style={{ color: color || '#C5C6C7' }}
        >
          {value}
        </span>
      </div>
    </div>
  );
}
