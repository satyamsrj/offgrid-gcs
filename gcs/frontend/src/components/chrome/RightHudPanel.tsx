import { OperatorChecklist, SensorRows, type OperatorChecks } from '@/components/chrome/GpsDeniedStatus';
import type { Diag } from '@/config/gpsDeniedStatus';
import { memo, useEffect, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Gamepad2, ShieldCheck, Activity, MousePointer,
} from 'lucide-react';
import {
  AttitudeHUD, MissionStateTracker, SystemHealthRow,
} from '@/components/shared';
import { WallClearancePanel } from '@/components/shared/WallClearancePanel';
import { AirMouseDashboard } from '@/components/airmouse/AirMouseDashboard';
import type { DataSource } from '@/config/cockpitTypes';
import type {
  DroneState, MissionPhase, MissionState, Survivor, SystemHealth, WallClearance, AutonomyInfo,
} from '@/types';
import type { OnboardStatus } from '@/store';
import type { useAirMouse } from '@/hooks/useAirMouse';

interface RightHudPanelProps {
  source: DataSource;
  collapsed: boolean;
  onToggleCollapse: () => void;
  drone: DroneState;
  missionState: MissionState;
  missionPhases: MissionPhase[];
  missionTimer: number;
  autonomy: AutonomyInfo;
  survivors: Survivor[];
  health: SystemHealth;
  clearance: WallClearance | null;
  clearanceMin: number | null;
  onboard?: OnboardStatus | null;
  /** GPS-denied only: diagnostics and the operator checklist. */
  denied?: { diag: Diag | null; checks: OperatorChecks; onChecks: (c: OperatorChecks) => void; armed: boolean };
  airMouse: ReturnType<typeof useAirMouse>;
}

type RightTab = 'flight' | 'checks' | 'manual';

export const RightHudPanel = memo(function RightHudPanel({
  source,
  collapsed,
  onToggleCollapse,
  drone,
  missionState,
  missionPhases,
  missionTimer,
  autonomy,
  survivors,
  health,
  clearance,
  clearanceMin,
  onboard,
  denied,
  airMouse,
}: RightHudPanelProps) {
  const [tab, setTab] = useState<RightTab>('flight');
  const [pressedKey, setPressedKey] = useState<string | null>(null);

  useEffect(() => {
    if (tab !== 'manual') return;
    const onDown = (e: KeyboardEvent) => {
      const k = e.key.toUpperCase();
      if (['W', 'A', 'S', 'D', 'Q', 'E'].includes(k)) setPressedKey(k);
    };
    const onUp = () => setPressedKey(null);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
    };
  }, [tab]);

  const mins = Math.floor(missionTimer / 60).toString().padStart(2, '0');
  const secs = (missionTimer % 60).toString().padStart(2, '0');
  const speed = drone.velocity.x !== null && drone.velocity.y !== null
    ? Math.hypot(drone.velocity.x, drone.velocity.y)
    : null;
  const altStr = drone.position.z !== null ? `${drone.position.z.toFixed(2)}` : '--';
  const spdStr = speed !== null ? `${speed.toFixed(2)}` : '--';
  const xyStr = drone.position.x !== null && drone.position.y !== null
    ? `${drone.position.x.toFixed(1)}, ${drone.position.y.toFixed(1)}`
    : '--, --';
  const clrStr = clearance?.fresh && clearance.d !== null ? `${clearance.d.toFixed(2)}` : '--';
  const batVStr = drone.battery.voltage !== null ? `${drone.battery.voltage.toFixed(1)}` : '--';

  const metrics: { label: string; value: string; unit?: string; color?: string }[] = [
    { label: 'ALTITUDE',  value: altStr, unit: 'm',   color: '#66FCF1' },
    { label: 'GND SPEED', value: spdStr, unit: 'm/s', color: '#C5C6C7' },
    { label: 'LOCAL X/Y', value: xyStr,  unit: 'm',   color: '#C5C6C7' },
    { label: 'CLEARANCE', value: clrStr, unit: 'm',   color: '#34D399' },
    { label: 'FLIGHT TIME', value: `${mins}:${secs}`, color: '#C5C6C7' },
    { label: 'BATTERY',   value: batVStr, unit: 'V',  color: '#F59E0B' },
  ];

  return (
    <div className="relative flex items-stretch shrink-0 z-20">
      {/* Collapse Chevron Tab */}
      <button
        type="button"
        onClick={onToggleCollapse}
        title={collapsed ? 'Expand Telemetry HUD' : 'Collapse Telemetry HUD to maximize map'}
        className="glass-panel absolute -left-6 top-3 w-6 h-12 rounded-l-lg flex items-center justify-center text-[#9EA4AA] hover:text-[#C5C6C7] border-r-0"
      >
        {collapsed ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
      </button>

      {!collapsed && (
        <aside
          className="w-[284px] h-full flex flex-col overflow-hidden border-l"
          style={{ background: '#1F2833', borderColor: '#2D3A47' }}
        >
          {/* Top: Compact SVG Attitude Indicator + Heading Tape */}
          <AttitudeHUD
            liveLabel={denied ? 'LIVE' : undefined}
            attitude={drone.attitude}
            position={drone.position}
            velocity={drone.velocity}
            accent="#66FCF1"
          />

          {/* Middle: 2×3 Telemetry Grid (tabular-nums) */}
          <div className="grid grid-cols-2 gap-px border-b" style={{ borderColor: '#2D3A47', background: '#2D3A47' }}>
            {metrics.map((m) => (
              <div key={m.label} className="px-2.5 py-2" style={{ background: '#1F2833' }}>
                <div className="text-[9px] font-mono tracking-wider uppercase text-muted">{m.label}</div>
                <div className="text-[13px] font-mono font-semibold tabular-nums mt-0.5 truncate" style={{ color: m.color }}>
                  {m.value}
                  {m.unit && m.value !== '--' && m.value !== '--, --' && (
                    <span className="text-[10px] text-muted font-normal ml-0.5">{m.unit}</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Sub-panel Tabs: Flight / Checks / Manual */}
          <div className="grid grid-cols-3 border-b shrink-0" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
            {[
              { id: 'flight' as const, label: 'FLIGHT', icon: <Activity size={10} /> },
              { id: 'checks' as const, label: 'CHECKS', icon: <ShieldCheck size={10} /> },
              { id: 'manual' as const, label: 'MANUAL', icon: <Gamepad2 size={10} /> },
            ].map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className="flex items-center justify-center gap-1 py-1.5 text-[9px] font-mono tracking-wider uppercase transition-colors border-b-2 font-semibold"
                  style={{
                    color: active ? '#66FCF1' : '#7C848D',
                    borderBottomColor: active ? '#66FCF1' : 'transparent',
                    background: active ? '#1F2833' : 'transparent',
                  }}
                >
                  {t.icon}
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Scrollable Sub-panel Body */}
          <div className="flex-1 overflow-y-auto min-h-0 bg-[#1F2833]">
            {tab === 'flight' && (
              <div className="divide-y" style={{ borderColor: '#2D3A47' }}>
                <div className="p-3 space-y-1.5 font-mono">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-muted uppercase font-semibold">MISSION PHASE</span>
                    <span className="font-bold" style={{ color: '#F59E0B' }}>{missionState}</span>
                  </div>
                  <div className="text-[10px] text-[#C5C6C7] truncate">
                    Target: <span className="font-semibold text-[#66FCF1]">{autonomy.currentTarget}</span>
                  </div>
                  <p className="text-[9px] text-muted leading-snug">{autonomy.reason}</p>
                  <div className="pt-1">
                    <MissionStateTracker phases={missionPhases} current={missionState} />
                  </div>
                </div>

                <WallClearancePanel clearance={clearance} minD={clearanceMin} />

                <div className="p-3">
                  <div className="flex items-center justify-between text-[10px] font-mono uppercase mb-2">
                    <span className="text-[#9EA4AA] font-semibold">SURVIVORS</span>
                    <span className="font-bold" style={{ color: survivors.length ? '#34D399' : '#7C848D' }}>
                      {String(survivors.length).padStart(2, '0')} / 06
                    </span>
                  </div>
                  {survivors.length === 0 ? (
                    <div className="text-[9px] font-mono text-muted">NO SURVIVORS TAGGED</div>
                  ) : (
                    <div className="space-y-1.5">
                      {survivors.map((s) => (
                        <div key={s.id} className="p-2 rounded border text-[10px] font-mono flex items-center justify-between" style={{ borderColor: 'rgba(5,150,105,0.35)', background: 'rgba(5,150,105,0.08)' }}>
                          <span className="font-semibold" style={{ color: '#34D399' }}>#{s.id} · {s.gridLabel}</span>
                          <span className="text-[#9EA4AA]">{s.confidence.toFixed(0)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'checks' && (
              <div className="p-3 space-y-3">
                {denied && <OperatorChecklist checks={denied.checks} onChange={denied.onChecks} locked={denied.armed} />}
                {source === 'hardware' && onboard && onboard.checks && onboard.checks.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-mono uppercase text-[#9EA4AA] font-semibold mb-1">
                      ONBOARD PRE-FLIGHT ({onboard.checks.filter((c) => c.ok && c.level !== 'warn').length}/{onboard.checks.filter((c) => c.level !== 'warn').length})
                    </div>
                    {onboard.checks.map((c) => (
                      <div key={c.id} className="flex items-start justify-between gap-2 text-[10px] font-mono py-1 border-b" style={{ borderColor: '#2D3A47' }}>
                        <span className={c.ok ? 'text-muted' : 'text-[#C5C6C7] font-medium'}>{c.label}</span>
                        <span className="font-bold" title={c.detail} style={{ color: c.ok ? '#34D399' : c.level === 'warn' ? '#F59E0B' : '#EF4444' }}>{c.ok ? 'PASS' : c.level === 'warn' ? 'WARN' : 'FAIL'}</span>
                      </div>
                    ))}
                  </div>
                )}
                {denied && (
                  <div>
                    <div className="text-[10px] font-mono uppercase text-[#9EA4AA] font-semibold mb-1">Sensors</div>
                    <SensorRows diag={denied.diag} />
                  </div>
                )}
                <div>
                  <div className="text-[10px] font-mono uppercase text-[#9EA4AA] font-semibold mb-1">
                    SUBSYSTEM HEALTH
                  </div>
                  {Object.values(health).map((sub) => (
                    <SystemHealthRow key={sub.name} subsystem={sub} />
                  ))}
                </div>
              </div>
            )}

            {tab === 'manual' && (
              <div className="flex flex-col h-full">
                <div className="p-3 border-b space-y-2" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                  <div className="flex items-center justify-between text-[9px] font-mono uppercase">
                    <span className="text-[#9EA4AA] font-semibold">MANUAL WASD / ASSIST</span>
                    <button
                      type="button"
                      onClick={() => (airMouse.isActive ? airMouse.stopAirMouse() : airMouse.startAirMouse())}
                      className="flex items-center gap-1 px-2 py-0.5 rounded border text-[9px] font-bold"
                      style={
                        airMouse.isActive
                          ? { borderColor: '#66FCF1', background: 'rgba(102, 252, 241,0.12)', color: '#66FCF1' }
                          : { borderColor: '#3E5161', background: '#1F2833', color: '#9EA4AA' }
                      }
                    >
                      <MousePointer size={9} />
                      ASSIST: {airMouse.isActive ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1 max-w-[140px] mx-auto text-[10px] font-mono">
                    {['Q', 'W', 'E', 'A', 'S', 'D'].map((k) => {
                      const active = pressedKey === k;
                      return (
                        <div
                          key={k}
                          className="h-7 rounded border flex items-center justify-center font-bold"
                          style={{
                            borderColor: active ? '#66FCF1' : '#3E5161',
                            background: active ? 'rgba(102, 252, 241,0.14)' : '#1F2833',
                            color: active ? '#66FCF1' : '#7C848D',
                          }}
                        >
                          {k}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="flex-1 min-h-0">
                  <AirMouseDashboard
                    isActive={airMouse.isActive}
                    onToggleActive={() => (airMouse.isActive ? airMouse.stopAirMouse() : airMouse.startAirMouse())}
                    connectionState={airMouse.connectionState}
                    connectionError={airMouse.connectionError}
                    settings={airMouse.settings}
                    onUpdateSettings={airMouse.updateSettings}
                    onCenterCursor={airMouse.centerCursor}
                    diagnostics={airMouse.diagnostics}
                    rawSensor={airMouse.rawSensor}
                  />
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
});
