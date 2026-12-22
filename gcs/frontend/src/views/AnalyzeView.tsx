import { memo, useState } from 'react';
import { FileUp, LineChart as LineChartIcon, Terminal } from 'lucide-react';
import { GPS_ENABLED_CONFIG } from '@/modes/gps_enabled';
import { GPS_DENIED_CONFIG } from '@/modes/gps_denied';
import { EventTimeline, SystemHealthRow, TelemetryCharts } from '@/components/shared';
import { Px4Terminal } from '@/components/chrome/Px4Terminal';
import { GpsDeniedLogView } from '@/views/GpsDeniedLogView';
import type { ArenaPriorConfig } from '@/config/arenaPriorConfig';
import type { OperatingProfile } from '@/config/cockpitTypes';
import type { Diag } from '@/config/gpsDeniedStatus';
import type { TelemetryRecorder } from '@/hooks/useTelemetryRecorder';
import type { ArenaInfo, OnboardStatus } from '@/store';
import type {
  DroneState, MissionEvent, MissionState, OccupancyGrid, Survivor, SystemHealth, TrajectoryPoint, WallClearance,
} from '@/types';

export interface AnalyzeViewProps {
  profile: OperatingProfile;
  drone: DroneState;
  clearance: WallClearance | null;
  health: SystemHealth;
  events: MissionEvent[];
  // Used by the GPS-denied log view only.
  map: OccupancyGrid | null;
  trajectory: TrajectoryPoint[];
  survivors: Survivor[];
  arena: ArenaInfo | null;
  priorArena: ArenaPriorConfig | null;
  missionState: MissionState;
  onboard: OnboardStatus | null;
  armed: boolean;
  diag: Diag | null;
  linked: boolean;
  recorder: TelemetryRecorder;
}

/** Routes to the log view of the active profile. */
export const AnalyzeView = memo(function AnalyzeView(props: AnalyzeViewProps) {
  return props.profile === 'gps_denied' ? <GpsDeniedLogView {...props} /> : <StandardAnalyzeView {...props} />;
});

const StandardAnalyzeView = memo(function StandardAnalyzeView({
  profile,
  drone,
  clearance,
  health,
  events,
}: AnalyzeViewProps) {
  const [logSummary, setLogSummary] = useState<{ name: string; lines: number; preview: string[] } | null>(null);

  const handleLoadFlightLog = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const lines = text.split(/\r?\n/).filter(Boolean);
      setLogSummary({
        name: `${file.name} (${(file.size / 1024).toFixed(1)} KB)`,
        lines: lines.length,
        preview: lines.slice(0, 12),
      });
    };
    reader.readAsText(file.slice(0, 65536));
  };

  return (
    <div className="flex-1 flex overflow-hidden min-h-0 p-3 gap-3" style={{ background: '#0B0C10' }}>
      {/* Left: Live Telemetry Curves & Plots */}
      <div className="flex-1 flex flex-col gap-3 min-w-0 min-h-0">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2 font-display text-[19px] font-extrabold uppercase tracking-[0.07em] text-[#66FCF1] leading-none">
            <LineChartIcon size={16} color="#66FCF1" />
            Telemetry · {profile.replace('_', '-').toUpperCase()}
          </div>
          <label
            className="flex items-center gap-1.5 px-3 py-1 rounded-md border text-[10px] font-mono font-semibold uppercase cursor-pointer hover:bg-[#263240] transition-colors"
            style={{ borderColor: '#2D3A47', background: '#1F2833', color: '#9EA4AA' }}
          >
            <FileUp size={12} color="#66FCF1" />
            Load Log
            <input type="file" accept=".ulg,.csv,.log,.txt" className="hidden" onChange={handleLoadFlightLog} />
          </label>
        </div>

        <div className="flex-1 min-h-0">
          <TelemetryCharts
            drone={drone}
            clearance={clearance}
            accent="#66FCF1"
            hideClearance={!(profile === 'gps_enabled' ? GPS_ENABLED_CONFIG.showWallClearance : GPS_DENIED_CONFIG.showWallClearance)}
          />
        </div>

        <Px4Terminal profile={profile} drone={drone} events={events} />

        {logSummary && (
          <div className="glass-panel rounded-lg p-3 max-h-40 overflow-y-auto font-mono text-[10px]">
            <div className="flex justify-between text-[#66FCF1] font-bold mb-1">
              <span>LOADED FILE: {logSummary.name}</span>
              <button type="button" onClick={() => setLogSummary(null)} className="text-muted hover:text-text">✕</button>
            </div>
            <pre className="text-[#9EA4AA] whitespace-pre-wrap text-[9px] leading-relaxed">
              {logSummary.preview.join('\n')}
            </pre>
          </div>
        )}
      </div>

      {/* Right: MAVLink / ROS Subsystem Matrix + Event Inspector */}
      <div className="w-[380px] flex flex-col gap-3 min-h-0">
        <div className="glass-panel rounded-lg p-3">
          <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-muted mb-2">
            SUBSYSTEM LINK MATRIX
          </div>
          {Object.values(health).map((sub) => (
            <SystemHealthRow key={sub.name} subsystem={sub} />
          ))}
        </div>

        <div className="glass-panel rounded-lg flex-1 flex flex-col overflow-hidden min-h-0">
          <div className="px-3 py-2 border-b flex items-center gap-2 text-[10px] font-mono font-bold uppercase tracking-widest text-[#9EA4AA]" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
            <Terminal size={12} color="#66FCF1" />
            MAVLINK / ROS MESSAGE STREAM ({events.length})
          </div>
          <div className="flex-1 min-h-0 p-1.5 overflow-hidden bg-[#1F2833]">
            <EventTimeline events={events} maxHeight="100%" />
          </div>
        </div>
      </div>
    </div>
  );
});
