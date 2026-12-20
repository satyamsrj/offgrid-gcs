import { useState } from 'react';
import {
  MousePointer, Power, Sliders, Activity, Compass,
  ChevronDown, ChevronUp, Terminal, AlertTriangle,
} from 'lucide-react';
import type {
  AirMouseConnectionState,
  AirMouseSettings,
  AirMouseDiagnostics,
  RawSensorData,
} from '@/types/airMouse';

interface AirMouseDashboardProps {
  isActive: boolean;
  onToggleActive: () => void;
  connectionState: AirMouseConnectionState;
  connectionError: string | null;
  settings: AirMouseSettings;
  onUpdateSettings: (newSettings: Partial<AirMouseSettings>) => void;
  onCenterCursor: () => void;
  diagnostics: AirMouseDiagnostics;
  rawSensor: RawSensorData;
}

export function AirMouseDashboard({
  isActive,
  onToggleActive,
  connectionState,
  connectionError,
  settings,
  onUpdateSettings,
  onCenterCursor,
  diagnostics,
  rawSensor,
}: AirMouseDashboardProps) {
  const [showSettings, setShowSettings] = useState(false);
  const [debugMode, setDebugMode] = useState(false);

  const getStatusBadge = () => {
    switch (connectionState) {
      case 'CONNECTED':
        return { label: 'CONNECTED', dotColor: 'bg-[#34D399]', textColor: 'text-[#34D399]', borderColor: 'border-[#34D399]/40' };
      case 'CONNECTING':
      case 'RECONNECTING':
        return { label: 'RECONNECTING', dotColor: 'bg-[#F59E0B] animate-pulse', textColor: 'text-[#F59E0B]', borderColor: 'border-[#F59E0B]/40' };
      case 'STALE':
        return { label: 'STALE LINK', dotColor: 'bg-[#F59E0B]', textColor: 'text-[#F59E0B]', borderColor: 'border-[#F59E0B]/40' };
      case 'ERROR':
        return { label: 'LINK ERROR', dotColor: 'bg-[#EF4444]', textColor: 'text-[#EF4444]', borderColor: 'border-[#EF4444]/40' };
      default:
        return { label: 'DISCONNECTED', dotColor: 'bg-[#94A3B8]', textColor: 'text-[#7C848D]', borderColor: 'border-[#2D3A47]' };
    }
  };

  const status = getStatusBadge();
  const fmtRadToDeg = (rad: number | null) =>
    rad !== null && !isNaN(rad) ? `${(rad * (180 / Math.PI)).toFixed(1)}°` : '--';
  const fmtNum = (num: number | null, unit = '') =>
    num !== null && !isNaN(num) ? `${num >= 0 ? `+${num.toFixed(2)}` : num.toFixed(2)}${unit}` : '--';

  return (
    <div className="flex flex-col h-full bg-[#1F2833] text-[#C5C6C7] font-mono select-none overflow-y-auto">
      <div className="p-3 border-b border-[#2D3A47] flex items-center justify-between bg-[#141A22]">
        <div className="flex items-center gap-2">
          <MousePointer size={13} className="text-[#66FCF1]" />
          <span className="text-[10px] font-bold tracking-[0.14em] uppercase text-[#C5C6C7]">
            IMU ASSIST PAD
          </span>
        </div>
        <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[9px] font-bold uppercase tracking-wider bg-[#1F2833] ${status.borderColor} ${status.textColor}`}>
          <span className={`w-1.5 h-1.5 rounded-full ${status.dotColor}`} />
          <span>{status.label}</span>
        </div>
      </div>

      <div className="p-3 space-y-3">
        {connectionError && (
          <div className="p-2 rounded border border-[#EF4444]/40 bg-red/10 text-[#F87171] text-[10px] flex items-center gap-1.5">
            <AlertTriangle size={12} className="text-[#EF4444] shrink-0" />
            <span>{connectionError}</span>
          </div>
        )}

        <div className="space-y-1.5">
          <button
            onClick={onToggleActive}
            className="w-full py-2 rounded-md flex items-center justify-center gap-2 text-[10px] font-mono font-bold tracking-[0.14em] uppercase transition-all border"
            style={
              isActive
                ? { background: 'rgba(220,38,38,0.10)', borderColor: '#EF4444', color: '#EF4444' }
                : { background: '#66FCF1', borderColor: '#66FCF1', color: '#0B0C10' }
            }
          >
            <Power size={13} />
            {isActive ? 'STOP IMU ASSIST' : 'START IMU ASSIST'}
          </button>

          <div className="flex items-center justify-between text-[9px] text-muted px-1">
            <span>Mode: {isActive ? 'ACTIVE' : 'STANDBY'}</span>
            <button onClick={onCenterCursor} className="text-[#66FCF1] hover:underline flex items-center gap-1">
              <Compass size={10} /> Center Cursor
            </button>
          </div>
        </div>

        <div className="p-2.5 rounded-lg border border-[#2D3A47] bg-[#141A22]">
          <div className="text-[9px] font-bold text-[#9EA4AA] tracking-wider uppercase mb-2 flex items-center justify-between">
            <span>GESTURE RECOGNITION</span>
            <span className="text-[#66FCF1] font-bold">{diagnostics.currentGesture}</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5 text-center text-[9px]">
            {['MOVE', 'LEFT_CLICK', 'SCROLL'].map((g) => {
              const active = g === 'SCROLL' ? diagnostics.currentGesture.includes('SCROLL') : diagnostics.currentGesture === g;
              return (
                <div
                  key={g}
                  className="p-1.5 rounded border transition-colors"
                  style={
                    active
                      ? { borderColor: '#66FCF1', background: 'rgba(102, 252, 241,0.10)', color: '#66FCF1', fontWeight: 700 }
                      : { borderColor: '#2D3A47', background: '#1F2833', color: '#7C848D' }
                  }
                >
                  {g === 'LEFT_CLICK' ? 'L-CLICK' : g}
                </div>
              );
            })}
          </div>
        </div>

        <div className="p-2.5 rounded-lg border border-[#2D3A47] bg-[#141A22] space-y-2">
          <div className="text-[9px] font-bold text-[#9EA4AA] tracking-wider uppercase flex items-center justify-between">
            <span>LIVE IMU &amp; SENSOR DATA</span>
            <Activity size={11} className="text-[#66FCF1]" />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {[['PITCH', rawSensor.pitch], ['YAW', rawSensor.yaw], ['ROLL', rawSensor.roll]].map(([lbl, val]) => (
              <div key={String(lbl)} className="p-1.5 rounded border border-[#2D3A47] bg-[#1F2833]">
                <div className="text-[8px] text-muted">{lbl}</div>
                <div className="text-[11px] font-bold text-[#C5C6C7] tabular-nums">{fmtRadToDeg(val as number | null)}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {[['VX', rawSensor.vx], ['VY', rawSensor.vy], ['VZ', rawSensor.vz]].map(([lbl, val]) => (
              <div key={String(lbl)} className="p-1.5 rounded border border-[#2D3A47] bg-[#1F2833]">
                <div className="text-[8px] text-muted">{lbl}</div>
                <div className="text-[11px] font-bold text-[#66FCF1] tabular-nums">{fmtNum(val as number | null, '')}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-2.5 rounded-lg border border-[#2D3A47] bg-[#141A22]">
          <div className="text-[9px] font-bold text-[#9EA4AA] tracking-wider uppercase mb-1.5">STREAM STATS</div>
          <div className="grid grid-cols-2 gap-1.5 text-[9px]">
            <div className="flex justify-between"><span className="text-muted">Packets:</span><strong className="tabular-nums">{diagnostics.packetsReceived}</strong></div>
            <div className="flex justify-between"><span className="text-muted">Rate:</span><strong className="text-[#34D399] tabular-nums">{diagnostics.packetsPerSecond}/s</strong></div>
            <div className="flex justify-between"><span className="text-muted">Latency:</span><strong className="text-[#66FCF1] tabular-nums">{diagnostics.latencyMs}ms</strong></div>
            <div className="flex justify-between"><span className="text-muted">Cursor:</span><strong className="tabular-nums">{diagnostics.cursorX},{diagnostics.cursorY}</strong></div>
          </div>
        </div>

        <div className="rounded-lg border border-[#2D3A47] bg-[#141A22]">
          <button
            onClick={() => setShowSettings(!showSettings)}
            className="w-full p-2 flex items-center justify-between text-[9px] font-bold text-[#9EA4AA] uppercase tracking-wider hover:bg-[#263240]"
          >
            <div className="flex items-center gap-1.5">
              <Sliders size={11} className="text-[#66FCF1]" />
              <span>ASSIST TUNING</span>
            </div>
            {showSettings ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>

          {showSettings && (
            <div className="p-2.5 border-t border-[#2D3A47] space-y-2 text-[9px] bg-[#1F2833]">
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-muted">Sensitivity</span>
                  <span className="text-[#66FCF1] font-bold">{settings.sensitivity}x</span>
                </div>
                <input type="range" min="1" max="20" step="0.5" value={settings.sensitivity} onChange={e => onUpdateSettings({ sensitivity: parseFloat(e.target.value) })} className="w-full accent-[#66FCF1]" />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-muted">Smoothing</span>
                  <span className="text-[#66FCF1] font-bold">{Math.round(settings.smoothing * 100)}%</span>
                </div>
                <input type="range" min="0.05" max="0.95" step="0.05" value={settings.smoothing} onChange={e => onUpdateSettings({ smoothing: parseFloat(e.target.value) })} className="w-full accent-[#66FCF1]" />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <span className="text-muted">Deadzone</span>
                  <span className="text-[#66FCF1] font-bold">{(settings.deadzone * 1000).toFixed(1)} mrad</span>
                </div>
                <input type="range" min="0.001" max="0.03" step="0.001" value={settings.deadzone} onChange={e => onUpdateSettings({ deadzone: parseFloat(e.target.value) })} className="w-full accent-[#66FCF1]" />
              </div>
              <div className="flex items-center justify-between pt-1 text-[#9EA4AA]">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={settings.invertX} onChange={e => onUpdateSettings({ invertX: e.target.checked })} className="accent-[#66FCF1]" /> Inv X
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={settings.invertY} onChange={e => onUpdateSettings({ invertY: e.target.checked })} className="accent-[#66FCF1]" /> Inv Y
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={settings.gesturesEnabled} onChange={e => onUpdateSettings({ gesturesEnabled: e.target.checked })} className="accent-[#66FCF1]" /> Gestures
                </label>
              </div>
            </div>
          )}
        </div>

        <div>
          <button
            onClick={() => setDebugMode(!debugMode)}
            className="flex items-center gap-1.5 text-[9px] text-muted hover:text-text tracking-wider uppercase"
          >
            <Terminal size={11} />
            <span>{debugMode ? 'Hide Debug Packet' : 'Inspect Raw Packet'}</span>
          </button>
          {debugMode && (
            <pre className="mt-2 p-2 rounded bg-[#141A22] border border-[#2D3A47] text-[9px] text-[#C5C6C7] font-mono overflow-x-auto max-h-32">
              {JSON.stringify(rawSensor, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
