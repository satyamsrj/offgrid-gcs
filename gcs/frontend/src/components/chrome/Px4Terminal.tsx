import { memo, useRef, useState } from 'react';
import { Terminal as TerminalIcon, Trash2 } from 'lucide-react';
import { API_BASE } from '@/services/apiBase';
import type { DroneState, MissionEvent } from '@/types';
import type { OperatingProfile } from '@/config/cockpitTypes';

interface TermLine {
  id: number;
  kind: 'cmd' | 'out' | 'err' | 'ok';
  text: string;
}

interface Px4TerminalProps {
  profile: OperatingProfile;
  drone: DroneState;
  events?: MissionEvent[];
}

const HELP_TEXT = [
  'PX4 NSH / MAVLink Console commands:',
  '  help                      Show commands',
  '  ver all                   Show PX4 & OffGrid GCS version info',
  '  status                    Show active profile, mode, pose, battery',
  '  commander status          Show flight mode & arming link state',
  '  ekf2 status               Show EKF2 fusion config (from real catalog)',
  '  mavlink status            Show live MAVLink link state',
  '  sensors status            Show sensor config summary',
  '  dmesg                     Show recent vehicle/GCS events',
  '  param show [prefix|NAME]  Show real PX4 params (live FC or 828+ catalog)',
  '  param get <NAME>          Read single parameter value',
  '  param set <NAME> <VAL>    Write parameter via MAVLink PARAM_SET',
  '  cal <sensor>              gyro | accel | level | mag | baro | airspeed',
  '  clear                     Clear console output',
];

export const Px4Terminal = memo(function Px4Terminal({ profile, drone, events = [] }: Px4TerminalProps) {
  const [lines, setLines] = useState<TermLine[]>([
    { id: 1, kind: 'out', text: 'NuttShell (NSH) · OffGrid GCS PX4 Console — type "help"' },
  ]);
  const [input, setInput] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const nextId = useRef(2);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const push = (kind: TermLine['kind'], text: string) => {
    const id = nextId.current++;
    setLines((prev) => [...prev.slice(-240), { id, kind, text }]);
    window.requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'auto' }));
  };

  const fetchParams = async () => {
    const liveRes = await fetch(`${API_BASE}/api/px4/params/live`);
    const liveData = liveRes.ok ? await liveRes.json() : null;
    if (liveData?.connected && Array.isArray(liveData.params) && liveData.params.length > 0) {
      return { source: 'LIVE MAVLINK', params: liveData.params as { name: string; value: number }[] };
    }
    const catRes = await fetch(`${API_BASE}/api/px4/params/catalog`);
    const catData = catRes.ok ? await catRes.json() : null;
    if (catData?.params) {
      return { source: `PX4 CATALOG (${catData.count} params)`, params: catData.params as { name: string; value: number }[] };
    }
    return null;
  };

  const runCommand = async (raw: string) => {
    const cmdLine = raw.trim();
    if (!cmdLine) return;
    setHistory((h) => [cmdLine, ...h.slice(0, 49)]);
    setHistIdx(-1);
    setInput('');
    push('cmd', `nsh> ${cmdLine}`);

    const parts = cmdLine.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg1 = (parts[1] || '').toLowerCase();

    try {
      if (cmd === 'clear') {
        setLines([]);
        return;
      }
      if (cmd === 'help') {
        HELP_TEXT.forEach((l) => push('out', l));
        return;
      }
      if (cmd === 'ver') {
        push('ok', 'OffGrid GCS v1.1.0 · PX4 Autopilot v1.16.2 (vendored catalog: v1.14.3)');
        push('out', `Active profile: ${profile}`);
        return;
      }
      if (cmd === 'status' || (cmd === 'commander' && arg1 === 'status')) {
        const px = drone.position.x !== null ? drone.position.x.toFixed(2) : '--';
        const py = drone.position.y !== null ? drone.position.y.toFixed(2) : '--';
        const pz = drone.position.z !== null ? drone.position.z.toFixed(2) : '--';
        push('out', `profile=${profile}  mode=${drone.mode || '--'}  link=${drone.connectionStatus}`);
        push('out', `local_pos=(${px}, ${py}, ${pz}) m  battery=${drone.battery.voltage !== null ? drone.battery.voltage.toFixed(2) + 'V' : '--'}`);
        return;
      }
      if (cmd === 'mavlink') {
        const liveRes = await fetch(`${API_BASE}/api/px4/params/live`);
        const liveData = liveRes.ok ? await liveRes.json() : null;
        const portsRes = await fetch(`${API_BASE}/api/px4/ports`);
        const portsData = portsRes.ok ? await portsRes.json() : null;
        push(liveData?.connected ? 'ok' : 'out', `MAVLink connected: ${Boolean(liveData?.connected)}  cached_params: ${liveData?.received_count ?? 0}`);
        push('out', `USB/Serial ports detected: ${portsData?.count ?? 0}`);
        return;
      }
      if (cmd === 'ekf2') {
        const data = await fetchParams();
        if (!data) { push('err', 'Parameter source unavailable.'); return; }
        push('ok', `[${data.source}] EKF2 fusion config:`);
        data.params
          .filter((p) => p.name.startsWith('EKF2_EV_CTRL') || p.name === 'EKF2_GPS_CTRL' || p.name === 'EKF2_BARO_CTRL' || p.name === 'EKF2_HGT_REF' || p.name === 'EKF2_OF_CTRL')
          .forEach((p) => push('out', `  ${p.name.padEnd(18)} ${p.value}`));
        return;
      }
      if (cmd === 'sensors') {
        const data = await fetchParams();
        if (!data) { push('err', 'Parameter source unavailable.'); return; }
        push('ok', `[${data.source}] Sensor flags:`);
        data.params
          .filter((p) => p.name.startsWith('SENS_') || p.name === 'SYS_HAS_MAG')
          .slice(0, 20)
          .forEach((p) => push('out', `  ${p.name.padEnd(20)} ${p.value}`));
        return;
      }
      if (cmd === 'dmesg') {
        if (events.length === 0) {
          push('out', 'No vehicle/GCS events recorded yet.');
          return;
        }
        events.slice(0, 15).reverse().forEach((ev) => push(ev.level === 'ERROR' ? 'err' : 'out', `[${ev.level}] ${ev.message}`));
        return;
      }
      if (cmd === 'params' || (cmd === 'param' && arg1 === 'show')) {
        const filter = (cmd === 'params' ? parts[1] || '' : parts[2] || '').toUpperCase();
        const data = await fetchParams();
        if (!data) { push('err', 'SOURCE_UNAVAILABLE: cannot read parameters.'); return; }
        const matched = data.params.filter((p) => !filter || p.name.includes(filter));
        push('ok', `[${data.source}] ${matched.length} matching "${filter || '*'}"`);
        matched.slice(0, 40).forEach((p) => push('out', `  ${p.name.padEnd(20)} ${p.value}`));
        if (matched.length > 40) push('out', `  ... (${matched.length - 40} more — add prefix filter)`);
        return;
      }
      if (cmd === 'param' && arg1 === 'get' && parts[2]) {
        const name = parts[2].toUpperCase();
        const data = await fetchParams();
        const hit = data?.params.find((p) => p.name === name);
        if (hit) push('ok', `${name} = ${hit.value}  [${data!.source}]`);
        else push('err', `Parameter '${name}' not found.`);
        return;
      }
      if (cmd === 'param' && arg1 === 'set' && parts[2] && parts[3] !== undefined) {
        const name = parts[2].toUpperCase();
        const val = Number(parts[3]);
        if (!Number.isFinite(val)) { push('err', `Invalid numeric value '${parts[3]}'`); return; }
        const res = await fetch(`${API_BASE}/api/px4/params/set`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, value: val, type: 9 }),
        });
        const data = await res.json();
        push(data.ok ? 'ok' : 'err', data.detail || 'Write failed.');
        return;
      }
      if (cmd === 'cal' && parts[1]) {
        const res = await fetch(`${API_BASE}/api/px4/calibrate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sensor: parts[1].toLowerCase() }),
        });
        const data = await res.json();
        push(data.ok ? 'ok' : 'err', data.detail || 'Calibration failed.');
        return;
      }
      push('err', `nsh: ${cmd}: command not found (type "help")`);
    } catch {
      push('err', 'Backend unreachable.');
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      void runCommand(input);
    } else if (e.key === 'ArrowUp' && history.length > 0) {
      e.preventDefault();
      const idx = Math.min(history.length - 1, histIdx + 1);
      setHistIdx(idx);
      setInput(history[idx]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const idx = Math.max(-1, histIdx - 1);
      setHistIdx(idx);
      setInput(idx === -1 ? '' : history[idx]);
    }
  };

  return (
    <div
      className="glass-panel rounded-lg flex flex-col overflow-hidden h-56 font-mono shrink-0"
      onClick={() => inputRef.current?.focus()}
    >
      <div
        className="px-3 py-1.5 border-b flex items-center justify-between text-[10px] font-bold uppercase tracking-widest"
        style={{ borderColor: '#2D3A47', background: '#141A22', color: '#66FCF1' }}
      >
        <span className="flex items-center gap-2">
          <TerminalIcon size={12} /> PX4 MAVLink Console (nsh&gt;)
        </span>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); setLines([]); }}
          className="text-[#7C848D] hover:text-[#C5C6C7] flex items-center gap-1"
        >
          <Trash2 size={11} /> Clear
        </button>
      </div>

      <div
        className="flex-1 overflow-y-auto px-3 py-2 text-[10.5px] leading-relaxed flex flex-col justify-start"
        style={{ background: '#0B0C10' }}
      >
        <div className="space-y-0.5">
          {lines.map((l) => (
            <div
              key={l.id}
              className="whitespace-pre-wrap break-all"
              style={{
                color:
                  l.kind === 'cmd' ? '#66FCF1'
                  : l.kind === 'ok' ? '#34D399'
                  : l.kind === 'err' ? '#EF4444'
                  : '#C5C6C7',
              }}
            >
              {l.text}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2 mt-1">
          <span className="text-[11px] font-bold text-[#66FCF1] shrink-0">nsh&gt;</span>
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            spellCheck={false}
            autoComplete="off"
            placeholder="help | ver all | param show EKF2_ | ekf2 status | mavlink status"
            className="flex-1 bg-transparent outline-none text-[11px] text-[#C5C6C7] placeholder-[#5C6570]"
          />
        </div>
        <div ref={bottomRef} />
      </div>
    </div>
  );
});
