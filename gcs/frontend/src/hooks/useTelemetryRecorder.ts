import { useEffect, useMemo, useRef } from 'react';
import { useHardwareStore } from '@/store';
import { fresh, indicators, pushSample, toCsv, type Sample } from '@/config/gpsDeniedStatus';

export const TELEMETRY_COLUMNS = [
  'time_utc', 'mode', 'armed', 'mission_state', 'x_m', 'y_m', 'z_m', 'vx_mps', 'vy_mps', 'vz_mps',
  'roll_rad', 'pitch_rad', 'yaw_rad', 'battery_pct', 'battery_v', 'nearest_wall_m',
  'slam', 'flow_quality', 'range_m', 'ekf2', 'drift_m', 'rejected_positions', 'jetson_temp_c', 'timesync_rtt_ms',
];

export interface TelemetryRecorder { count: () => number; csv: () => string }

function sampleNow(): Sample | null {
  const s = useHardwareStore.getState();
  if (s.hwConnectionState !== 'CONNECTED') return null;
  const d = s.drone;
  const [slam, , ekf] = indicators(s.diag);
  const known = (i: { level: string; text: string }) => (i.level === 'unknown' ? null : i.text);
  return {
    time_utc: new Date().toISOString(), mode: d.mode === '--' ? null : d.mode, armed: s.armed ? 1 : 0, mission_state: s.missionState,
    x_m: d.position.x, y_m: d.position.y, z_m: d.position.z,
    vx_mps: d.velocity.x, vy_mps: d.velocity.y, vz_mps: d.velocity.z,
    roll_rad: d.attitude.roll, pitch_rad: d.attitude.pitch, yaw_rad: d.attitude.yaw,
    battery_pct: d.battery.percentage, battery_v: d.battery.voltage,
    nearest_wall_m: s.clearance?.fresh ? s.clearance.d : null,
    slam: known(slam), ekf2: known(ekf),
    flow_quality: fresh(s.diag?.flow, 1.5)?.quality ?? null, range_m: fresh(s.diag?.range, 1.5)?.m ?? null,
    drift_m: fresh(s.diag?.mission)?.drift_m ?? null, rejected_positions: fresh(s.diag?.localisation)?.rejected ?? null,
    jetson_temp_c: fresh(s.diag?.jetson)?.temp_c ?? null, timesync_rtt_ms: fresh(s.diag?.timesync)?.rtt_ms ?? null,
  };
}

/** One row per second while the drone is connected, the last 30 minutes, in this page's memory. */
export function useTelemetryRecorder(enabled: boolean): TelemetryRecorder {
  const rows = useRef<Sample[]>([]);
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      const s = sampleNow();
      if (s) rows.current = pushSample(rows.current, s);
    }, 1000);
    return () => clearInterval(t);
  }, [enabled]);
  return useMemo(() => ({
    count: () => rows.current.length,
    csv: () => toCsv(TELEMETRY_COLUMNS, rows.current),
  }), []);
}
