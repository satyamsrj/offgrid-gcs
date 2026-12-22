import { memo } from 'react';
import { AlertTriangle } from 'lucide-react';
import { banner, indicators, OPERATOR_CHECKS, sensorRows, type Diag, type Level } from '@/config/gpsDeniedStatus';

const COLOR: Record<Level, string> = { ok: '#34D399', warn: '#F59E0B', bad: '#EF4444', unknown: '#7C848D' };

/** SLAM, FLOW and EKF2 in the top bar. Grey "--" means the drone sends no such value. */
export const StatusPills = memo(function StatusPills({ diag }: { diag: Diag | null }) {
  return (
    <div
      role="status" aria-label="Localisation status"
      className="flex items-center gap-2 px-2 py-1 rounded-md border whitespace-nowrap text-[10px] font-mono border-[#2D3A47] bg-[#1F2833]"
    >
      {indicators(diag).map((i) => (
        <span key={i.id} title={`${i.id}: ${i.detail}`} className="flex items-center gap-1">
          <span className="text-muted">{i.id}</span>
          <span className="font-bold tabular-nums" style={{ color: COLOR[i.level] }}>{i.text}</span>
        </span>
      ))}
    </div>
  );
});

export const StatusBanner = memo(function StatusBanner({ diag }: { diag: Diag | null }) {
  const b = banner(diag);
  if (!b) return null;
  return (
    <div
      role="alert" className="px-4 py-1.5 border-b flex items-center gap-2 text-[11px] font-mono font-semibold"
      style={{ borderColor: COLOR[b.level], background: b.level === 'bad' ? 'rgba(220,38,38,0.14)' : 'rgba(217,119,6,0.12)', color: COLOR[b.level] }}
    >
      <AlertTriangle size={13} className="shrink-0" /> {b.text}
    </div>
  );
});

export function StatusRow({ label, value, level }: { label: string; value: string; level: Level }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1 border-b text-[10px] font-mono border-[#2D3A47]">
      <span className="text-muted">{label}</span>
      <span className="text-right tabular-nums" style={{ color: level === 'ok' ? undefined : COLOR[level] }}>{value}</span>
    </div>
  );
}

export const SensorRows = memo(function SensorRows({ diag }: { diag: Diag | null }) {
  return <>{sensorRows(diag).map((r) => <StatusRow key={r.label} {...r} />)}</>;
});

export type OperatorChecks = Record<string, boolean>;
export const operatorChecksDone = (c: OperatorChecks) => OPERATOR_CHECKS.every((k) => c[k.id]);

/** What only a person at the site can confirm. TAKEOFF stays closed until all are ticked. */
export const OperatorChecklist = memo(function OperatorChecklist({ checks, onChange, locked }: {
  checks: OperatorChecks; onChange: (c: OperatorChecks) => void; locked: boolean;
}) {
  return (
    <fieldset disabled={locked}>
      <legend className="text-[10px] font-mono uppercase text-[#9EA4AA] font-semibold mb-1">
        Operator checklist ({OPERATOR_CHECKS.filter((k) => checks[k.id]).length}/{OPERATOR_CHECKS.length})
      </legend>
      {OPERATOR_CHECKS.map((k) => (
        <label key={k.id} className="flex items-center gap-2 py-1 text-[10px] font-mono text-[#C5C6C7] cursor-pointer">
          <input type="checkbox" checked={Boolean(checks[k.id])} onChange={(e) => onChange({ ...checks, [k.id]: e.target.checked })} />
          {k.label}
        </label>
      ))}
      <div className="text-[9px] font-mono text-muted">Needed for takeoff. Cleared after every flight.</div>
    </fieldset>
  );
});
