import { memo, useEffect, useState } from 'react';
import {
  Activity, BatteryCharging, Compass, Cpu, Download, Gauge, Info,
  Layers, Radio, ShieldCheck, Sliders, Wifi, Wrench,
} from 'lucide-react';
import { API_BASE } from '@/services/apiBase';
import type { DroneState } from '@/types';
import type { HardwareLinks } from '@/store';
import type { OperatingProfile } from '@/config/cockpitTypes';

type SetupSection = 'summary' | 'firmware' | 'sensors' | 'actuators' | 'escs' | 'geofence' | 'radio' | 'modes' | 'power' | 'safety' | 'airframe';

interface SetupViewProps {
  profile: OperatingProfile;
  drone: DroneState;
  hwConnected: boolean;
  armed: boolean;
  links: HardwareLinks;
  onOpenConnect: () => void;
  onOpenParams: () => void;
  onNotice: (msg: string) => void;
}

interface RepoParam {
  name: string;
  value: number;
  type: number;
  group: string;
}

const SECTIONS: { id: SetupSection; label: string; icon: React.ReactNode }[] = [
  { id: 'summary',   label: 'Summary',      icon: <Info size={13} /> },
  { id: 'firmware',  label: 'Firmware',     icon: <Download size={13} /> },
  { id: 'sensors',   label: 'Sensors',      icon: <Compass size={13} /> },
  { id: 'actuators', label: 'Actuators',    icon: <Activity size={13} /> },
  { id: 'escs',      label: 'ESCs',         icon: <Gauge size={13} /> },
  { id: 'geofence',  label: 'Geofence',     icon: <ShieldCheck size={13} /> },
  { id: 'radio',     label: 'Radio / RC',   icon: <Radio size={13} /> },
  { id: 'modes',     label: 'Flight Modes', icon: <Sliders size={13} /> },
  { id: 'power',     label: 'Power',        icon: <BatteryCharging size={13} /> },
  { id: 'safety',    label: 'Safety',       icon: <ShieldCheck size={13} /> },
  { id: 'airframe',  label: 'Airframe',     icon: <Cpu size={13} /> },
];

const CAL_SENSORS: { id: 'gyro' | 'accel' | 'level' | 'mag' | 'baro' | 'airspeed'; title: string; desc: string; note?: string }[] = [
  { id: 'gyro',     title: 'Gyroscope',         desc: 'Keep vehicle motionless on a flat surface during bias sampling.' },
  { id: 'accel',    title: 'Accelerometer',     desc: '6-axis orientation calibration via MAV_CMD_PREFLIGHT_CALIBRATION.' },
  { id: 'level',    title: 'Level Horizon',     desc: 'Trim roll/pitch zero offset with vehicle level on ground.' },
  { id: 'mag',      title: 'Compass (Mag)',     desc: 'Magnetometer sphere fit calibration.', note: 'SYS_HAS_MAG=0 in repo baseline (disabled for indoor flight).' },
  { id: 'baro',     title: 'Barometer',         desc: 'Zero ground barometric pressure reference (EKF2_BARO_CTRL=1).' },
  { id: 'airspeed', title: 'Airspeed Sensor',   desc: 'Optional differential pressure zero offset (usually unused on multicopter).' },
];

const PX4_MODES: { name: string; label: string; note: string }[] = [
  { name: 'POSCTL',       label: 'Position Hold',   note: 'Local position hold using EKF2 external vision / optical flow' },
  { name: 'OFFBOARD',     label: 'Offboard',        note: 'Companion computer (Jetson) velocity / setpoint control' },
  { name: 'MANUAL',       label: 'Manual',          note: 'Direct pilot stick attitude & throttle control' },
  { name: 'ALTCTL',       label: 'Altitude',        note: 'Stabilized attitude with barometer / rangefinder height hold' },
  { name: 'AUTO.TAKEOFF', label: 'Takeoff',         note: 'Autonomous climb to MIS_TAKEOFF_ALT (1.5 m)' },
  { name: 'AUTO.LOITER',  label: 'Hold / Loiter',   note: 'Hover in place at current local NED coordinate' },
  { name: 'AUTO.MISSION', label: 'Mission',         note: 'Autonomous waypoint / exploration execution' },
  { name: 'AUTO.RTL',     label: 'Return (RTL)',    note: 'Return to local origin / launch pad' },
  { name: 'AUTO.LAND',    label: 'Land',            note: 'Controlled descent at MPC_LAND_SPEED (0.5 m/s)' },
];

const SAFETY_PARAM_KEYS = [
  'COM_ARM_WO_GPS',
  'COM_ARM_MAG_STR',
  'MIS_TAKEOFF_ALT',
  'NAV_MC_ALT_RAD',
  'MPC_XY_VEL_MAX',
  'MPC_Z_VEL_MAX_UP',
  'MPC_TKO_SPEED',
  'MPC_LAND_SPEED',
  'MPC_TILTMAX_AIR',
];

export const SetupView = memo(function SetupView({
  profile,
  drone,
  hwConnected,
  armed,
  links,
  onOpenConnect,
  onOpenParams,
  onNotice,
}: SetupViewProps) {
  const [section, setSection] = useState<SetupSection>('summary');
  const [repoParams, setRepoParams] = useState<RepoParam[]>([]);
  const [calBusy, setCalBusy] = useState<string | null>(null);
  const [calStatus, setCalStatus] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [fwTarget, setFwTarget] = useState<'1.16.2' | '1.14.3'>('1.16.2');
  const [fwFile, setFwFile] = useState<string | null>(null);
  const [fwUploading, setFwUploading] = useState(false);
  const [fwList, setFwList] = useState<{ name: string; size_bytes: number; sha256_short: string; board_id?: number; summary?: string }[]>([]);
  const [ports, setPorts] = useState<{ port: string; description: string }[]>([]);
  const [selectedPort, setSelectedPort] = useState('');

  const loadFwAndPorts = async () => {
    try {
      const [pRes, fRes] = await Promise.all([
        fetch(`${API_BASE}/api/px4/ports`),
        fetch(`${API_BASE}/api/px4/firmware/list`),
      ]);
      if (pRes.ok) {
        const pData = await pRes.json();
        const list = Array.isArray(pData.ports) ? pData.ports : [];
        setPorts(list);
        if (list.length > 0 && !selectedPort) setSelectedPort(list[0].port);
      }
      if (fRes.ok) {
        const fData = await fRes.json();
        setFwList(Array.isArray(fData.files) ? fData.files : []);
      }
    } catch {
      /* offline */
    }
  };

  useEffect(() => {
    if (section === 'firmware') void loadFwAndPorts();
  }, [section]);

  const handleFirmwareUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setFwUploading(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const b64 = result.includes(',') ? result.split(',', 2)[1] : result;
        const res = await fetch(`${API_BASE}/api/px4/firmware/upload`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: f.name, data_b64: b64 }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          setFwFile(data.detail || f.name);
          onNotice(data.detail || `Uploaded ${f.name}`);
          void loadFwAndPorts();
        } else {
          onNotice(data.detail || 'Firmware upload failed.');
        }
      } catch {
        onNotice('Backend unreachable during firmware upload.');
      } finally {
        setFwUploading(false);
      }
    };
    reader.readAsDataURL(f);
    e.target.value = '';
  };

  useEffect(() => {
    fetch(`${API_BASE}/api/px4/params/catalog`)
      .then((r) => (r.ok ? r.json() : fetch(`${API_BASE}/api/px4/params/file`).then((x) => (x.ok ? x.json() : null))))
      .then((d) => {
        if (d?.params && Array.isArray(d.params)) setRepoParams(d.params);
      })
      .catch(() => {});
  }, []);

  const mavLinked = links.radio === 'CONNECTED';
  const paramMap = new Map(repoParams.map((p) => [p.name, p.value]));

  const runCalibration = async (sensor: string) => {
    setCalBusy(sensor);
    try {
      const res = await fetch(`${API_BASE}/api/px4/calibrate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sensor }),
      });
      const body = await res.json();
      setCalStatus((prev) => ({
        ...prev,
        [sensor]: { ok: Boolean(body.ok), msg: body.detail || (res.ok ? 'Command sent.' : 'Failed.') },
      }));
      onNotice(body.detail || `${sensor} calibration request finished.`);
    } catch {
      setCalStatus((prev) => ({
        ...prev,
        [sensor]: { ok: false, msg: 'Backend unreachable.' },
      }));
    } finally {
      setCalBusy(null);
    }
  };

  return (
    <div className="flex-1 flex overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      {/* QGC-style Vehicle Setup Left Sidebar */}
      <aside
        className="w-56 shrink-0 border-r p-3 flex flex-col gap-1 overflow-y-auto"
        style={{ background: '#1F2833', borderColor: '#2D3A47' }}
      >
        <div className="px-2 pb-2 mb-1 border-b" style={{ borderColor: '#2D3A47' }}>
          <div className="flex items-center gap-2 text-[11px] font-mono font-bold uppercase tracking-wider text-[#C5C6C7]">
            <Wrench size={13} color="#66FCF1" />
            Vehicle Setup
          </div>
          <div className="text-[10px] font-mono text-muted mt-0.5">PX4 v{fwTarget} · {profile.replace('_', '-')}</div>
        </div>

        {SECTIONS.map((item) => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12px] font-ui transition-colors text-left"
              style={{
                background: active ? 'rgba(102, 252, 241,0.10)' : 'transparent',
                color: active ? '#66FCF1' : '#9EA4AA',
                fontWeight: active ? 600 : 500,
                border: active ? '1px solid rgba(102, 252, 241,0.28)' : '1px solid transparent',
              }}
            >
              <span style={{ color: active ? '#66FCF1' : '#7C848D' }}>{item.icon}</span>
              <span>{item.label}</span>
            </button>
          );
        })}

        <div className="mt-auto pt-3 border-t space-y-2" style={{ borderColor: '#2D3A47' }}>
          <div className="px-2 text-[10px] font-mono">
            <div className="flex justify-between text-muted">
              <span>MAVLink Link</span>
              <span className="font-bold" style={{ color: mavLinked ? '#34D399' : '#F59E0B' }}>
                {mavLinked ? 'UP' : 'OFFLINE'}
              </span>
            </div>
            <div className="flex justify-between text-muted mt-1">
              <span>Armed State</span>
              <span className="font-bold" style={{ color: armed ? '#EF4444' : '#34D399' }}>
                {armed ? 'ARMED' : 'DISARMED'}
              </span>
            </div>
          </div>
          {!hwConnected && (
            <button
              type="button"
              onClick={onOpenConnect}
              className="w-full py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase flex items-center justify-center gap-1.5 border hover:bg-[#263240]"
              style={{ borderColor: '#66FCF1', color: '#66FCF1', background: 'rgba(102, 252, 241,0.08)' }}
            >
              <Wifi size={12} /> Connect Vehicle
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-4 font-mono">
          {section === 'summary' && (
            <>
              <div className="glass-panel rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-[22px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">Vehicle Setup</h2>
                  <p className="text-[11px] text-muted mt-1">PX4 v{fwTarget}</p>
                </div>
                <button
                  type="button"
                  onClick={onOpenParams}
                  className="px-3 py-1.5 rounded-lg text-[11px] font-bold uppercase text-[#0B0C10]"
                  style={{ background: '#66FCF1' }}
                >
                  Open Parameters ({repoParams.length})
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  { label: 'Sensors / Calibration', val: mavLinked ? 'READY TO CALIBRATE' : 'NEEDS MAVLINK', ok: mavLinked },
                  { label: 'EKF2 Vision Fusion', val: `EV_CTRL=${paramMap.get('EKF2_EV_CTRL') ?? '--'}`, ok: paramMap.get('EKF2_EV_CTRL') === 11 },
                  { label: 'GPS-Denied Arming', val: `COM_ARM_WO_GPS=${paramMap.get('COM_ARM_WO_GPS') ?? '--'}`, ok: paramMap.get('COM_ARM_WO_GPS') === 1 },
                  { label: 'Compass / Mag', val: paramMap.get('SYS_HAS_MAG') === 0 ? 'DISABLED (INDOOR)' : `SYS_HAS_MAG=${paramMap.get('SYS_HAS_MAG') ?? '--'}`, ok: true },
                  { label: 'Barometer Height', val: `BARO_CTRL=${paramMap.get('EKF2_BARO_CTRL') ?? '--'}`, ok: paramMap.get('EKF2_BARO_CTRL') === 1 },
                  { label: 'Battery Readout', val: drone.battery.voltage !== null ? `${drone.battery.voltage.toFixed(2)} V` : 'NO TELEMETRY', ok: drone.battery.voltage !== null },
                ].map((card) => (
                  <div key={card.label} className="glass-panel rounded-xl p-3.5">
                    <div className="text-[10px] text-muted uppercase">{card.label}</div>
                    <div className="text-xs font-bold mt-1.5" style={{ color: card.ok ? '#34D399' : '#F59E0B' }}>
                      {card.val}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {section === 'firmware' && (
            <div className="glass-panel rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-[22px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">
                  PX4 Firmware Upload
                </h2>
                <span className="text-[10px] px-2.5 py-1 rounded-full bg-[#141A22] border border-[#2D3A47] text-[#C5C6C7]">
                  Target: PX4 v{fwTarget}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                {(['1.16.2', '1.14.3'] as const).map((ver) => {
                  const active = fwTarget === ver;
                  return (
                    <button
                      key={ver}
                      type="button"
                      onClick={() => { setFwTarget(ver); onNotice(`Selected PX4 v${ver} firmware target.`); }}
                      className="p-3.5 rounded-lg border text-left transition-colors"
                      style={
                        active
                          ? { borderColor: '#66FCF1', background: 'rgba(102, 252, 241, 0.10)', color: '#C5C6C7' }
                          : { borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }
                      }
                    >
                      <div className="font-bold text-[#66FCF1]">PX4 Autopilot v{ver}</div>
                      <div className="text-[10px] text-muted mt-1">
                        {ver === '1.16.2' ? 'Default flight controller & SITL target' : 'Vendored legacy SITL tree'}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* USB / Serial Bootloader Port */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t text-[11px]" style={{ borderColor: '#2D3A47' }}>
                <span className="text-muted text-[10px] uppercase font-bold w-24">USB Port</span>
                <select
                  value={selectedPort}
                  onChange={(e) => setSelectedPort(e.target.value)}
                  className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-[#141A22] border border-[#3E5161] text-[#C5C6C7] outline-none"
                >
                  {ports.length === 0 ? (
                    <option value="">No USB / COM bootloader port detected</option>
                  ) : (
                    ports.map((p) => (
                      <option key={p.port} value={p.port}>
                        {p.port} — {p.description}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => void loadFwAndPorts()}
                  className="px-3 py-1.5 rounded-lg border text-[10px] font-bold uppercase text-[#C5C6C7] hover:bg-[#263240]"
                  style={{ borderColor: '#2D3A47', background: '#141A22' }}
                >
                  Refresh Ports
                </button>
              </div>

              {/* Real Backend Upload Control */}
              <div className="flex flex-wrap items-center gap-3 pt-2 border-t" style={{ borderColor: '#2D3A47' }}>
                <label className="px-4 py-2 rounded-lg text-[10px] font-bold uppercase cursor-pointer text-[#0B0C10]" style={{ background: '#66FCF1' }}>
                  {fwUploading ? 'Uploading...' : 'Upload .px4 / .apj / .bin'}
                  <input
                    type="file"
                    accept=".px4,.apj,.bin"
                    className="hidden"
                    disabled={fwUploading}
                    onChange={handleFirmwareUpload}
                  />
                </label>
                {fwFile && <span className="text-[10px] text-[#34D399] font-semibold">{fwFile}</span>}
                <button
                  type="button"
                  disabled={!selectedPort || armed || fwList.length === 0}
                  onClick={() =>
                    onNotice(`Bootloader wire-flash on ${selectedPort} requires PX4 USB bootloader / QGroundControl uploader.`)
                  }
                  className="ml-auto px-3.5 py-2 rounded-lg border text-[10px] font-bold uppercase text-[#C5C6C7] disabled:opacity-40"
                  style={{ borderColor: '#2D3A47', background: '#141A22' }}
                >
                  Flash to {selectedPort || 'USB'}
                </button>
              </div>

              {/* Staged Firmware Images */}
              {fwList.length > 0 && (
                <div className="pt-2 border-t space-y-1.5" style={{ borderColor: '#2D3A47' }}>
                  <div className="text-[10px] uppercase font-bold text-muted">Staged Firmware Images ({fwList.length})</div>
                  {fwList.map((f) => (
                    <div
                      key={f.name}
                      className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#141A22] border border-[#2D3A47] text-[10px]"
                    >
                      <span className="font-bold text-[#66FCF1]">{f.name}</span>
                      <span className="text-muted">
                        {Math.round(f.size_bytes / 1024)} KB · SHA {f.sha256_short}
                        {f.board_id !== undefined ? ` · board ${f.board_id}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {section === 'sensors' && (
            <div className="space-y-3">
              <div className="glass-panel rounded-xl p-4 flex items-center justify-between">
                <div>
                  <h2 className="font-display text-[20px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">Sensor Calibration</h2>
                </div>
                {!mavLinked && (
                  <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase" style={{ background: 'rgba(217,119,6,0.12)', color: '#F59E0B' }}>
                    Connect MAVLink Radio / UDP
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {CAL_SENSORS.map((s) => {
                  const st = calStatus[s.id];
                  const disabled = !mavLinked || armed || calBusy === s.id;
                  return (
                    <div key={s.id} className="glass-panel rounded-xl p-4 flex flex-col justify-between gap-3">
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#C5C6C7] uppercase">{s.title}</span>
                          <span className="text-[9px] px-2 py-0.5 rounded bg-[#141A22] border border-[#2D3A47] text-muted uppercase">
                            {s.id}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted mt-1 leading-relaxed">{s.desc}</p>
                        {s.note && (
                          <p className="text-[10px] text-[#F59E0B] mt-1.5 bg-[rgba(245, 158, 11, 0.10)] border border-[rgba(245, 158, 11, 0.35)] rounded px-2 py-1">
                            {s.note}
                          </p>
                        )}
                      </div>
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => void runCalibration(s.id)}
                          className="w-full py-2 rounded-lg text-[11px] font-bold uppercase transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                          style={{
                            background: disabled ? '#263240' : '#66FCF1',
                            color: disabled ? '#7C848D' : '#1F2833',
                          }}
                        >
                          {calBusy === s.id ? 'Sending...' : `Calibrate ${s.title}`}
                        </button>
                        {st && (
                          <div className="text-[10px]" style={{ color: st.ok ? '#34D399' : '#EF4444' }}>
                            {st.msg}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {section === 'actuators' && (
            <div className="glass-panel rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-[20px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">
                  Actuators / Motors
                </h2>
                <span className="text-[10px] font-bold uppercase px-2.5 py-1 rounded-full" style={{ background: 'rgba(245,158,11,0.12)', color: '#F59E0B' }}>
                  {mavLinked && !armed ? 'READY (PROPS OFF)' : 'NEEDS DISARMED MAVLINK'}
                </span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
                {[
                  { id: 1, pos: 'Front Right', dir: 'CCW' },
                  { id: 2, pos: 'Rear Left', dir: 'CCW' },
                  { id: 3, pos: 'Front Left', dir: 'CW' },
                  { id: 4, pos: 'Rear Right', dir: 'CW' },
                ].map((m) => (
                  <div key={m.id} className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47] space-y-2">
                    <div className="flex justify-between font-bold text-[#C5C6C7]">
                      <span>M{m.id}</span>
                      <span className="text-[#66FCF1] text-[10px]">{m.dir}</span>
                    </div>
                    <div className="text-[10px] text-muted">{m.pos}</div>
                    <button
                      type="button"
                      disabled={!mavLinked || armed}
                      onClick={() => onNotice(`Motor test M${m.id} requires active MAVLink ACTUATOR_TEST.`)}
                      className="w-full py-1.5 rounded text-[10px] font-bold uppercase text-[#0B0C10] disabled:opacity-35"
                      style={{ background: '#66FCF1' }}
                    >
                      Test
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'escs' && (
            <div className="glass-panel rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                <span className="font-display text-[20px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">ESCs &amp; Output Params</span>
                <button type="button" onClick={onOpenParams} className="text-[10px] font-bold text-[#66FCF1] uppercase">Edit in Params →</button>
              </div>
              <div className="divide-y tabular-nums max-h-96 overflow-y-auto" style={{ borderColor: '#2D3A47' }}>
                {repoParams
                  .filter((p) => p.name.startsWith('PWM_') || p.name.startsWith('DSHOT_') || p.name.startsWith('MOT_'))
                  .slice(0, 40)
                  .map((p) => (
                    <div key={p.name} className="px-4 py-2 flex items-center justify-between text-[11px] bg-[#1F2833]">
                      <code className="font-bold text-[#C5C6C7]">{p.name}</code>
                      <span className="font-bold text-[#66FCF1]">{p.value}</span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {section === 'geofence' && (
            <div className="glass-panel rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                <span className="font-display text-[20px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">
                  Geofence ({profile === 'gps_enabled' ? 'Outdoor GNSS' : 'Indoor Bounds'})
                </span>
                <button type="button" onClick={onOpenParams} className="text-[10px] font-bold text-[#66FCF1] uppercase">Edit in Params →</button>
              </div>
              <div className="divide-y tabular-nums max-h-96 overflow-y-auto" style={{ borderColor: '#2D3A47' }}>
                {repoParams
                  .filter((p) => p.name.startsWith('GF_'))
                  .map((p) => (
                    <div key={p.name} className="px-4 py-2 flex items-center justify-between text-[11px] bg-[#1F2833]">
                      <code className="font-bold text-[#C5C6C7]">{p.name}</code>
                      <span className="font-bold text-[#66FCF1]">{p.value}</span>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {section === 'radio' && (
            <div className="glass-panel rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 font-display text-[20px] font-extrabold text-[#66FCF1] tracking-[0.06em] leading-none">
                <Radio size={15} color="#66FCF1" /> Radio / RC
              </div>
              <div className="grid grid-cols-2 gap-3 text-[11px]">
                <div className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47]">
                  <div className="text-muted text-[10px] uppercase">Wi-Fi (ROS)</div>
                  <div className="font-bold mt-1" style={{ color: links.ros === 'CONNECTED' ? '#34D399' : '#9EA4AA' }}>{links.ros}</div>
                </div>
                <div className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47]">
                  <div className="text-muted text-[10px] uppercase">MAVLink Radio</div>
                  <div className="font-bold mt-1" style={{ color: mavLinked ? '#34D399' : '#9EA4AA' }}>{links.radio}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={onOpenConnect}
                className="px-4 py-2 rounded-lg text-[11px] font-bold uppercase text-[#0B0C10]"
                style={{ background: '#66FCF1' }}
              >
                Configure Link
              </button>
            </div>
          )}

          {section === 'modes' && (
            <div className="glass-panel rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                <span className="text-xs font-bold uppercase tracking-wider text-[#C5C6C7]">PX4 Flight Modes Mapping</span>
                <span className="text-[10px] text-muted">Live Mode: <strong className="text-[#66FCF1]">{drone.mode || 'STANDBY'}</strong></span>
              </div>
              <div className="divide-y" style={{ borderColor: '#2D3A47' }}>
                {PX4_MODES.map((m) => {
                  const active = (drone.mode || '').toUpperCase() === m.name;
                  return (
                    <div
                      key={m.name}
                      className="px-4 py-2.5 flex items-center justify-between gap-4 text-[11px]"
                      style={{ background: active ? 'rgba(102, 252, 241,0.08)' : '#1F2833' }}
                    >
                      <div className="flex items-center gap-3 min-w-[200px]">
                        <span className="font-bold text-[#C5C6C7]">{m.label}</span>
                        <code className="text-[10px] px-1.5 py-0.5 rounded bg-[#141A22] border border-[#2D3A47] text-muted">{m.name}</code>
                      </div>
                      <span className="text-muted text-[10.5px] flex-1">{m.note}</span>
                      {active && <span className="text-[10px] font-bold text-[#66FCF1] uppercase">Active</span>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {section === 'power' && (
            <div className="glass-panel rounded-xl p-5 space-y-4">
              <div className="flex items-center gap-2 text-sm font-bold text-[#C5C6C7] uppercase tracking-wider">
                <BatteryCharging size={15} color="#66FCF1" /> Power &amp; Battery Telemetry
              </div>
              <div className="grid grid-cols-3 gap-3 tabular-nums">
                <div className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47]">
                  <div className="text-[10px] text-muted uppercase">Pack Voltage</div>
                  <div className="text-lg font-bold text-[#C5C6C7] mt-1">
                    {drone.battery.voltage !== null ? `${drone.battery.voltage.toFixed(2)} V` : '--'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47]">
                  <div className="text-[10px] text-muted uppercase">Current Draw</div>
                  <div className="text-lg font-bold text-[#C5C6C7] mt-1">
                    {drone.battery.current !== null ? `${drone.battery.current.toFixed(2)} A` : '--'}
                  </div>
                </div>
                <div className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47]">
                  <div className="text-[10px] text-muted uppercase">Remaining</div>
                  <div className="text-lg font-bold text-[#C5C6C7] mt-1">
                    {drone.battery.percentage !== null ? `${drone.battery.percentage.toFixed(0)}%` : '--'}
                  </div>
                </div>
              </div>
            </div>
          )}

          {section === 'safety' && (
            <div className="glass-panel rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b flex items-center justify-between" style={{ borderColor: '#2D3A47', background: '#141A22' }}>
                <span className="text-xs font-bold uppercase tracking-wider text-[#C5C6C7] flex items-center gap-2">
                  <ShieldCheck size={14} color="#66FCF1" /> Indoor GPS-Denied Safety Limits
                </span>
                <span className="text-[10px] text-muted">Source: fc_params/nidar_fc_load.params</span>
              </div>
              <div className="divide-y tabular-nums" style={{ borderColor: '#2D3A47' }}>
                {SAFETY_PARAM_KEYS.map((key) => (
                  <div key={key} className="px-4 py-2.5 flex items-center justify-between text-[11px] bg-[#1F2833]">
                    <code className="font-bold text-[#C5C6C7]">{key}</code>
                    <span className="font-bold text-[#66FCF1]">
                      {paramMap.has(key) ? String(paramMap.get(key)) : '--'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {section === 'airframe' && (
            <div className="glass-panel rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-bold text-[#C5C6C7] uppercase tracking-wider">
                <Layers size={15} color="#66FCF1" /> Airframe &amp; Onboard Compute Stack
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                {[
                  ['Flight Controller Firmware', 'PX4 Autopilot v1.16.2'],
                  ['SITL Airframe Target', 'x500_vlp16 (custom overlay 1025-1028)'],
                  ['Odometry Source', 'FAST-LIO2 -> /Fast_LIO/odometry'],
                  ['EKF2 External Vision', `EKF2_EV_CTRL=${paramMap.get('EKF2_EV_CTRL') ?? '11'} (pos + yaw + vel)`],
                  ['Height Reference', `EKF2_HGT_REF=${paramMap.get('EKF2_HGT_REF') ?? '3'} (Vision)`],
                  ['Onboard MAVLink Port', `SER_TEL3_BAUD=${paramMap.get('SER_TEL3_BAUD') ?? '921600'}`],
                ].map(([k, v]) => (
                  <div key={k} className="p-3 rounded-lg bg-[#141A22] border border-[#2D3A47]">
                    <div className="text-[10px] text-muted uppercase">{k}</div>
                    <div className="font-bold text-[#C5C6C7] mt-1">{v}</div>
                  </div>
                ))}
              </div>
              <div className="pt-2 flex items-center gap-2 text-[10px] text-muted">
                <Activity size={12} color="#66FCF1" />
                <span>Reference parameter baseline generated from <code className="text-[#C5C6C7]">nidar_config</code>.</span>
                <Gauge size={12} color="#66FCF1" className="ml-2" />
                <span>Edit live FC params in the <strong>Params</strong> tab.</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
