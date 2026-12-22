import { memo, useEffect, useState } from 'react';
import { Camera, Cpu, Moon, Radio, RefreshCw, Server, Sun, Wifi } from 'lucide-react';
import { API_BASE } from '@/services/apiBase';
import { useTheme } from '@/hooks/useTheme';
import type { OperatingProfile } from '@/config/cockpitTypes';
import type { HardwareLinks } from '@/store';

interface SettingsViewProps {
  profile: OperatingProfile;
  canSwitchSource: boolean;
  onChangeProfile: (p: OperatingProfile) => void;
  links: HardwareLinks;
  onOpenConnectModal: () => void;
}

interface SystemStatusInfo {
  hardware_connected: boolean;
  simulation_running: boolean;
  sim_available: boolean;
}

interface CameraStatusInfo {
  stream_url: string;
  camera_status: string;
  model_name: string;
  model_status: string;
}

export const SettingsView = memo(function SettingsView({
  profile,
  canSwitchSource,
  onChangeProfile,
  links,
  onOpenConnectModal,
}: SettingsViewProps) {
  const [draftProfile, setDraftProfile] = useState<OperatingProfile>(profile);
  const [sys, setSys] = useState<SystemStatusInfo | null>(null);
  const [camUrl, setCamUrl] = useState('rtsp://192.168.1.100:8554/live');
  const [camInfo, setCamInfo] = useState<CameraStatusInfo | null>(null);
  const [hwDef, setHwDef] = useState<{ drone_name?: string; host?: string; ros_port?: number } | null>(null);
  const [savingCam, setSavingCam] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const { isDark, toggleTheme } = useTheme();

  useEffect(() => {
    setDraftProfile(profile);
  }, [profile]);

  const loadInfo = async () => {
    try {
      const [sRes, cRes, dRes] = await Promise.all([
        fetch(`${API_BASE}/api/system/status`),
        fetch(`${API_BASE}/api/camera/status`),
        fetch(`${API_BASE}/api/hardware/defaults`),
      ]);
      if (sRes.ok) setSys(await sRes.json());
      if (cRes.ok) {
        const c = await cRes.json();
        setCamInfo(c);
        if (c.stream_url) setCamUrl(c.stream_url);
      }
      if (dRes.ok) setHwDef(await dRes.json());
    } catch {
      /* offline */
    }
  };

  useEffect(() => {
    void loadInfo();
  }, []);

  const saveCameraUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCam(true);
    setSaveMsg('');
    try {
      const res = await fetch(`${API_BASE}/api/camera/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stream_url: camUrl }),
      });
      if (res.ok) {
        const d = await res.json();
        setCamInfo(d);
        setSaveMsg('Stream endpoint updated.');
      }
    } catch {
      setSaveMsg('Failed to update backend config.');
    } finally {
      setSavingCam(false);
    }
  };

  const desktopInfo = (window as Window & { nidarDesktop?: { isDesktop?: boolean; platform?: string } }).nidarDesktop;

  return (
    <div className="flex-1 overflow-y-auto p-6" style={{ background: '#0B0C10' }}>
      <div className="max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-4 font-mono">
        {/* Operating Profile Card */}
        <section className="glass-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-display text-[18px] font-extrabold uppercase tracking-[0.07em] text-[#66FCF1] leading-none">
              <Server size={15} color="var(--accent-primary)" />
              Environment
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Switch to Light Mode (Teal · White · Charcoal)' : 'Switch to Dark Mode (Black · White · Orange)'}
              aria-label="Toggle Light or Dark Mode"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[10px] font-mono font-bold uppercase transition-colors"
              style={{
                borderColor: 'var(--border-strong)',
                background: 'var(--accent-soft)',
                color: 'var(--accent-primary)',
              }}
            >
              {isDark ? <Moon size={13} /> : <Sun size={13} />}
              {isDark ? 'Dark' : 'Light'}
            </button>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!canSwitchSource}
              onClick={() => setDraftProfile('gps_denied')}
              className="py-2 px-1 rounded-lg border text-[10px] font-bold uppercase transition-colors disabled:opacity-45"
              style={
                draftProfile === 'gps_denied'
                  ? { borderColor: '#66FCF1', background: 'rgba(102, 252, 241, 0.14)', color: '#66FCF1' }
                  : { borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }
              }
            >
              GPS-Denied
            </button>
            <button
              type="button"
              disabled={!canSwitchSource}
              onClick={() => setDraftProfile('gps_enabled')}
              className="py-2 px-1 rounded-lg border text-[10px] font-bold uppercase transition-colors disabled:opacity-45"
              style={
                draftProfile === 'gps_enabled'
                  ? { borderColor: '#34D399', background: 'rgba(52, 211, 153, 0.14)', color: '#34D399' }
                  : { borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }
              }
            >
              GPS-Enabled
            </button>
            <button
              type="button"
              disabled={!canSwitchSource}
              onClick={() => setDraftProfile('simulation')}
              className="py-2 px-1 rounded-lg border text-[10px] font-bold uppercase transition-colors disabled:opacity-45"
              style={
                draftProfile === 'simulation'
                  ? { borderColor: '#F59E0B', background: 'rgba(245, 158, 11, 0.14)', color: '#F59E0B' }
                  : { borderColor: '#2D3A47', background: '#141A22', color: '#9EA4AA' }
              }
            >
              Simulation
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[10px] text-muted">
              Map:{' '}
              <strong style={{ color: draftProfile === 'gps_enabled' ? '#34D399' : '#66FCF1' }}>
                {draftProfile === 'gps_enabled'
                  ? 'Live 3D Outdoor Map'
                  : draftProfile === 'simulation'
                  ? 'SITL Gazebo 2D Map'
                  : '3D LiDAR Voxel / 2D SLAM Map'}
              </strong>
            </span>
            <button
              type="button"
              disabled={!canSwitchSource || draftProfile === profile}
              onClick={() => onChangeProfile(draftProfile)}
              className="px-3.5 py-1.5 rounded-lg text-[10px] font-bold uppercase text-[#0B0C10] transition-opacity disabled:opacity-40"
              style={{ background: draftProfile !== profile ? '#66FCF1' : '#45A29E' }}
            >
              {draftProfile === profile ? 'Active' : 'Update Environment'}
            </button>
          </div>
          <div className="pt-2 border-t text-[10px] space-y-1 text-muted" style={{ borderColor: '#2D3A47' }}>
            <div className="flex justify-between">
              <span>ROS / Gazebo Runtime Available:</span>
              <span className="font-semibold" style={{ color: sys?.sim_available ? '#34D399' : '#F59E0B' }}>
                {sys?.sim_available ? 'YES' : 'HOST REQUIRES DOCKER / UBUNTU'}
              </span>
            </div>
            <div className="flex justify-between">
              <span>API Base:</span>
              <span className="text-[#C5C6C7] font-medium">{API_BASE || window.location.origin}</span>
            </div>
            <div className="flex justify-between">
              <span>Desktop Runtime:</span>
              <span className="text-[#66FCF1] font-semibold">
                {desktopInfo?.isDesktop ? `Electron (${desktopInfo.platform})` : 'Browser'}
              </span>
            </div>
          </div>
        </section>

        {/* Drone Links Card */}
        <section className="glass-panel rounded-xl p-4 space-y-3">
          <div className="flex items-center gap-2 font-display text-[18px] font-extrabold uppercase tracking-[0.07em] text-[#66FCF1] leading-none">
            <Radio size={15} color="#F59E0B" />
            Vehicle Link
          </div>
          <div className="space-y-1.5 text-[11px]">
            <div className="flex justify-between"><span className="text-muted">Default Vehicle:</span><span className="text-[#C5C6C7] font-semibold">{hwDef?.drone_name ?? 'OFFGRID-01'}</span></div>
            <div className="flex justify-between"><span className="text-muted">Default Jetson ROS URI:</span><span className="text-[#C5C6C7] font-semibold">{hwDef?.host ?? '10.42.0.50'}:{hwDef?.ros_port ?? 11311}</span></div>
            <div className="flex justify-between"><span className="text-muted">Wi-Fi (ROS) Status:</span><span className="font-semibold" style={{ color: links.ros === 'CONNECTED' ? '#34D399' : '#9EA4AA' }}>{links.ros}</span></div>
            <div className="flex justify-between"><span className="text-muted">Radio (MAVLink) Status:</span><span className="font-semibold" style={{ color: links.radio === 'CONNECTED' ? '#34D399' : '#9EA4AA' }}>{links.radio}</span></div>
          </div>
          <button
            type="button"
            onClick={onOpenConnectModal}
            className="w-full py-2 rounded-lg border text-[11px] font-bold uppercase flex items-center justify-center gap-2 transition-colors hover:bg-[#263240]"
            style={{ borderColor: '#66FCF1', background: 'rgba(102, 252, 241,0.10)', color: '#66FCF1' }}
          >
            <Wifi size={13} /> Open Wi-Fi / SiK Radio / UDP Config
          </button>
        </section>

        {/* FC Camera & ONNX Vision Card */}
        <section className="glass-panel rounded-xl p-4 space-y-3 md:col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 font-display text-[18px] font-extrabold uppercase tracking-[0.07em] text-[#66FCF1] leading-none">
              <Camera size={15} color="#66FCF1" />
              Camera Stream
            </div>
            <button type="button" onClick={() => void loadInfo()} className="text-[10px] text-muted hover:text-text flex items-center gap-1">
              <RefreshCw size={11} /> Refresh
            </button>
          </div>
          <form onSubmit={saveCameraUrl} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={camUrl}
              onChange={(e) => setCamUrl(e.target.value)}
              className="flex-1 px-3 py-2 rounded-lg bg-[#141A22] border border-[#3E5161] text-xs text-[#C5C6C7] outline-none focus:border-[#66FCF1]"
              placeholder="rtsp://192.168.1.100:8554/live"
            />
            <button
              type="submit"
              disabled={savingCam}
              className="px-4 py-2 rounded-lg text-xs font-bold uppercase text-[#0B0C10]"
              style={{ background: '#66FCF1' }}
            >
              {savingCam ? 'Saving...' : 'Update Stream URL'}
            </button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted pt-1">
            <span className="flex items-center gap-1.5">
              <Cpu size={12} color="#66FCF1" />
              Model: <strong className="text-[#C5C6C7]">{camInfo?.model_name ?? 'YOLO26s-Person'}</strong> · {camInfo?.model_status ?? 'READY'}
            </span>
            {saveMsg && <span className="font-semibold text-[#34D399]">{saveMsg}</span>}
          </div>
        </section>
      </div>
    </div>
  );
});
