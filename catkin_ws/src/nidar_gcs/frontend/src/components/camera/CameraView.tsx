import { useEffect, useState } from 'react';
import {
  VideoOff, Loader2, RefreshCw,
  Sliders, Cpu, ShieldCheck,
} from 'lucide-react';
import type { CameraFrame } from '@/types';
import { API_BASE } from '@/services/apiBase';

// ─── Interfaces ───────────────────────────────────────────────

export type CameraStatus = 'OFFLINE' | 'CONNECTING' | 'LIVE' | 'ERROR';

interface FCCameraDiagnostics {
  camera_source: string;
  fc_host: string;
  stream_url: string;
  camera_status: 'CONNECTED' | 'OFFLINE' | 'CONNECTING' | 'RECONNECTING';
  receiving_frames: boolean;
  frame_fps: number;
  model_status: string;
  model_name: string;
  model_fps: number;
  inference_latency_ms: number;
  last_frame_timestamp: number;
  detected_persons: number;
  views?: string[];          // simulation: ['drone', 'top']
  camera_view?: string;      // 'drone' | 'top'
}

interface CameraViewProps {
  mode: 'simulation' | 'hardware';
  status?: CameraStatus;
  cameraFrame?: CameraFrame;
  compact?: boolean;
  className?: string;
}

// ─── Component ────────────────────────────────────────────────

export function CameraView({
  cameraFrame,
  compact = false,
  className = '',
}: CameraViewProps) {
  const [diagnostics, setDiagnostics] = useState<FCCameraDiagnostics>({
    camera_source: 'FC / Jetson',
    fc_host: '192.168.1.100',
    stream_url: 'rtsp://192.168.1.100:8554/live',
    camera_status: 'OFFLINE',
    receiving_frames: false,
    frame_fps: 0,
    model_status: 'RUNNING ON LAPTOP',
    model_name: 'YOLO26s-Person',
    model_fps: 0,
    inference_latency_ms: 0,
    last_frame_timestamp: 0,
    detected_persons: 0,
  });

  const [showConfig, setShowConfig] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [inputUrl, setInputUrl] = useState('rtsp://192.168.1.100:8554/live');
  const [isUpdating, setIsUpdating] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);

  // Poll camera status every 1.5 seconds from backend
  useEffect(() => {
    let isMounted = true;

    const fetchStatus = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/camera/status`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setDiagnostics(data);
            if (!showConfig) {
              setInputUrl(data.stream_url || 'rtsp://192.168.1.100:8554/live');
            }
          }
        }
      } catch (err) {
        // Backend not reachable
      }
    };

    fetchStatus();
    const interval = setInterval(fetchStatus, 1500);
    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [showConfig]);

  // Handle stream URL config save
  const handleSaveConfig = async () => {
    setIsUpdating(true);
    try {
      const res = await fetch(`${API_BASE}/api/camera/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stream_url: inputUrl }),
      });
      if (res.ok) {
        const data = await res.json();
        setDiagnostics(data);
        setShowConfig(false);
      }
    } catch (err) {
      console.error('Failed to update FC stream config:', err);
    } finally {
      setIsUpdating(false);
    }
  };

  // Trigger manual reconnect
  const handleReconnect = async () => {
    setReconnecting(true);
    try {
      await fetch(`${API_BASE}/api/camera/control`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reconnect', stream_url: inputUrl }),
      });
    } catch (err) {
      console.error('Reconnect failed:', err);
    } finally {
      setTimeout(() => setReconnecting(false), 1000);
    }
  };

  const isConnected = diagnostics.camera_status === 'CONNECTED' && diagnostics.receiving_frames;

  // Simulation only: switch the panel between the drone camera and a fixed Gazebo top view.
  const [viewBusy, setViewBusy] = useState(false);
  const [viewError, setViewError] = useState('');
  const canSwitch = (diagnostics.views || []).includes('top');
  const currentView = diagnostics.camera_view || 'drone';
  const selectView = async (view: string) => {
    if (view === currentView || viewBusy) return;
    setViewBusy(true);
    setViewError('');
    try {
      const res = await fetch(`${API_BASE}/api/camera/view`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ view }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) setViewError(data.detail || 'switch failed');
      else setDiagnostics((d) => ({ ...d, camera_view: view }));
    } catch {
      setViewError('backend unreachable');
    } finally {
      setViewBusy(false);
    }
  };
  const viewToggle = canSwitch ? (
    <div className="flex items-center gap-0 z-20" title={viewError || 'Camera panel source'}>
      {[
        ['drone', 'DRONE CAM'],
        ['top', 'TOP VIEW'],
      ].map(([v, label]) => (
        <button
          key={v}
          onClick={() => selectView(v)}
          disabled={viewBusy}
          className="px-2 py-0.5 text-[9px] tracking-wider uppercase font-semibold transition-colors"
          style={{
            background: currentView === v ? 'rgba(0,240,255,0.18)' : 'rgba(0,0,0,0.85)',
            border: `1px solid ${currentView === v ? '#00F0FF' : '#3f3f46'}`,
            color: currentView === v ? '#00F0FF' : '#a1a1aa',
          }}
        >
          {viewBusy && currentView !== v ? <Loader2 size={9} className="inline animate-spin" /> : label}
        </button>
      ))}
      {viewError && <span className="ml-1 text-[9px] text-red-400 uppercase">{viewError}</span>}
    </div>
  ) : null;

  // ── FC Camera Offline / Disconnected State ──
  if (!isConnected) {
    if (compact) {
      return (
        <div
          className={`relative flex flex-col items-center justify-center h-full w-full select-none overflow-hidden font-mono p-3 ${className}`}
          style={{
            background: '#141A22',
            backgroundImage: 'linear-gradient(#2D3A47 1px, transparent 1px), linear-gradient(90deg, #2D3A47 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <div className="flex items-center gap-2 mb-1.5">
            {diagnostics.camera_status === 'CONNECTING' || reconnecting ? (
              <Loader2 size={15} className="animate-spin" color="#F59E0B" />
            ) : (
              <VideoOff size={15} color="#EF4444" />
            )}
            <span className="text-[10px] font-bold tracking-widest uppercase text-[#C5C6C7]">
              FC CAMERA OFFLINE
            </span>
          </div>
          <span className="text-[9px] text-muted truncate max-w-full mb-2.5" title={diagnostics.stream_url}>
            {diagnostics.stream_url}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleReconnect}
              disabled={reconnecting}
              className="px-2 py-1 rounded text-[9px] font-bold uppercase tracking-wider flex items-center gap-1 border"
              style={{ background: 'rgba(220,38,38,0.08)', borderColor: 'rgba(220,38,38,0.35)', color: '#EF4444' }}
            >
              <RefreshCw size={9} className={reconnecting ? 'animate-spin' : ''} /> RECONNECT
            </button>
            <button
              type="button"
              onClick={() => setShowConfig(!showConfig)}
              className="px-2 py-1 rounded text-[9px] font-bold uppercase tracking-wider flex items-center gap-1 border"
              style={{ background: '#1F2833', borderColor: '#2D3A47', color: '#9EA4AA' }}
            >
              <Sliders size={9} /> URL
            </button>
          </div>
          {showConfig && (
            <div className="absolute inset-2 rounded bg-[#1F2833] border p-2.5 z-20 flex flex-col justify-between shadow-lg" style={{ borderColor: '#66FCF1' }}>
              <div className="flex items-center justify-between text-[9px] font-bold text-[#66FCF1]">
                <span>STREAM URL</span>
                <button type="button" onClick={() => setShowConfig(false)} className="text-muted hover:text-text">✕</button>
              </div>
              <input
                type="text"
                value={inputUrl}
                onChange={(e) => setInputUrl(e.target.value)}
                className="w-full px-2 py-1 rounded bg-[#141A22] border border-[#3E5161] text-[10px] font-mono text-text outline-none"
              />
              <button
                type="button"
                onClick={handleSaveConfig}
                disabled={isUpdating}
                className="w-full py-1 rounded text-[9px] font-bold uppercase text-white"
                style={{ background: '#66FCF1' }}
              >
                {isUpdating ? 'SAVING...' : 'APPLY'}
              </button>
            </div>
          )}
        </div>
      );
    }

    return (
      <div
        className={`relative flex flex-col items-center justify-center h-full w-full select-none overflow-hidden font-mono ${className}`}
        style={{
          background: '#0B0C10',
          backgroundImage: `
            linear-gradient(#2D3A47 1px, transparent 1px),
            linear-gradient(90deg, #2D3A47 1px, transparent 1px)
          `,
          backgroundSize: '24px 24px',
        }}
      >
        {/* Offline Center Banner */}
        <div className="flex flex-col items-center gap-3 p-6 text-center z-10 max-w-md bg-[#1F2833] rounded-xl border border-[#2D3A47]" style={{ boxShadow: '0 1px 3px rgba(0, 0, 0, 0.06)' }}>
          <div
            className="p-3 rounded-full flex items-center justify-center"
            style={{ background: 'rgba(220,38,38,0.08)', border: '1px solid rgba(220,38,38,0.25)' }}
          >
            {diagnostics.camera_status === 'CONNECTING' || reconnecting ? (
              <Loader2 size={24} className="animate-spin text-[#F59E0B]" />
            ) : (
              <VideoOff size={24} color="#EF4444" />
            )}
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-[13px] tracking-[0.18em] font-black uppercase text-[#C5C6C7]">
              FC CAMERA OFFLINE
            </span>
            <span className="text-[10px] tracking-wider uppercase text-[#F59E0B] font-semibold">
              {diagnostics.camera_status === 'RECONNECTING' || reconnecting
                ? 'ATTEMPTING RECONNECTION TO FC STREAM...'
                : 'WAITING FOR FC / JETSON CAMERA LINK'}
            </span>
          </div>

          <div className="p-2.5 w-full rounded-lg bg-[#141A22] border border-[#2D3A47] text-[10px] text-[#9EA4AA] text-left space-y-1">
            <div className="flex justify-between">
              <span className="text-muted">CAMERA SOURCE:</span>
              <span className="text-[#C5C6C7] font-bold">FC / Jetson (Drone)</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">INFERENCE MODEL:</span>
              <span className="text-[#66FCF1] font-bold">YOLO26s (Running on Laptop)</span>
            </div>
            <div className="flex justify-between items-center overflow-hidden">
              <span className="text-muted">STREAM URL:</span>
              <span className="text-[#F59E0B] font-mono text-[9px] truncate max-w-[200px]" title={diagnostics.stream_url}>
                {diagnostics.stream_url}
              </span>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 pt-1">
            <button
              onClick={handleReconnect}
              disabled={reconnecting}
              className="px-3 py-1.5 rounded-md bg-red/10 hover:bg-red/15 border border-red/40 text-[#EF4444] text-[10px] font-bold tracking-wider uppercase flex items-center gap-1.5 transition-all"
            >
              <RefreshCw size={11} className={reconnecting ? 'animate-spin' : ''} />
              RECONNECT
            </button>

            <button
              onClick={() => setShowConfig(!showConfig)}
              className="px-3 py-1.5 rounded-md bg-[#141A22] hover:bg-[#263240] border border-[#3E5161] text-[#C5C6C7] text-[10px] font-bold tracking-wider uppercase flex items-center gap-1.5 transition-all"
            >
              <Sliders size={11} />
              CONFIGURE STREAM
            </button>

            <button
              onClick={() => setShowDebug(!showDebug)}
              className="px-2 py-1.5 rounded-md bg-[#1F2833] border border-[#2D3A47] text-[#9EA4AA] hover:text-text text-[10px] uppercase transition-all"
            >
              DEBUG
            </button>
          </div>
        </div>

        {/* Stream Configuration Drawer */}
        {showConfig && (
          <div className="absolute inset-x-4 top-10 rounded-xl bg-[#1F2833] border border-[#66FCF1] p-3 shadow-lg z-20 max-w-md mx-auto">
            <div className="flex items-center justify-between pb-2 border-b border-[#2D3A47] text-[10px] font-bold text-[#66FCF1]">
              <span>FC / JETSON CAMERA STREAM CONFIG</span>
              <button onClick={() => setShowConfig(false)} className="text-muted hover:text-text">✕</button>
            </div>
            <div className="mt-2 space-y-2 text-[10px]">
              <div>
                <label className="text-[#9EA4AA] block text-[9px] mb-0.5">STREAM URL (RTSP / HTTP / UDP):</label>
                <input
                  type="text"
                  value={inputUrl}
                  onChange={(e) => setInputUrl(e.target.value)}
                  className="w-full px-2 py-1 rounded bg-[#141A22] border border-[#3E5161] text-[#C5C6C7] font-mono text-[10px] focus:border-[#66FCF1] outline-none"
                  placeholder="rtsp://192.168.1.100:8554/live"
                />
              </div>

              <div className="flex gap-1.5 text-[8px] text-muted pt-1">
                <span>PRESETS:</span>
                <button onClick={() => setInputUrl('rtsp://192.168.1.100:8554/live')} className="text-[#66FCF1] hover:underline">RTSP 8554</button>
                <span>|</span>
                <button onClick={() => setInputUrl('http://192.168.1.100:8080/stream')} className="text-[#66FCF1] hover:underline">HTTP 8080</button>
                <span>|</span>
                <button onClick={() => setInputUrl('udp://@:5600')} className="text-[#66FCF1] hover:underline">UDP 5600</button>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setShowConfig(false)} className="px-2.5 py-1 rounded bg-[#263240] text-[#9EA4AA] text-[9px] uppercase">Cancel</button>
                <button onClick={handleSaveConfig} disabled={isUpdating} className="px-3 py-1 rounded bg-[#66FCF1] text-white font-bold text-[9px] uppercase">
                  {isUpdating ? 'Saving...' : 'Apply & Reconnect'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Debug Telemetry Modal */}
        {showDebug && (
          <div className="absolute inset-x-4 bottom-4 rounded-xl bg-[#1F2833] border border-[#66FCF1] p-3 shadow-lg z-20 max-w-lg mx-auto text-[9px]">
            <div className="flex items-center justify-between pb-1.5 border-b border-[#2D3A47] font-bold text-[#66FCF1]">
              <span className="flex items-center gap-1"><Cpu size={12} /> FC CAMERA &amp; LAPTOP MODEL DEBUG</span>
              <button onClick={() => setShowDebug(false)} className="text-muted hover:text-text">✕</button>
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mt-2 text-[#9EA4AA]">
              <div><span className="text-muted">Camera Source:</span> <strong className="text-[#C5C6C7]">{diagnostics.camera_source}</strong></div>
              <div><span className="text-muted">FC IP / Host:</span> <strong className="text-[#C5C6C7]">{diagnostics.fc_host}</strong></div>
              <div className="col-span-2 truncate"><span className="text-muted">Stream URL:</span> <span className="text-[#F59E0B] font-mono">{diagnostics.stream_url}</span></div>
              <div><span className="text-muted">Camera Status:</span> <strong className="text-[#EF4444]">{diagnostics.camera_status}</strong></div>
              <div><span className="text-muted">Receiving Frames:</span> <strong className="text-[#EF4444]">{diagnostics.receiving_frames ? 'YES' : 'NO'}</strong></div>
              <div><span className="text-muted">Frame FPS:</span> <strong className="text-[#C5C6C7]">{diagnostics.frame_fps}</strong></div>
              <div><span className="text-muted">Model Status:</span> <strong className="text-[#66FCF1]">{diagnostics.model_status}</strong></div>
              <div><span className="text-muted">Model FPS:</span> <strong className="text-[#C5C6C7]">{diagnostics.model_fps}</strong></div>
              <div><span className="text-muted">Inference Latency:</span> <strong className="text-[#C5C6C7]">{diagnostics.inference_latency_ms} ms</strong></div>
              <div><span className="text-muted">Persons Detected:</span> <strong className="text-[#34D399]">{diagnostics.detected_persons}</strong></div>
            </div>
          </div>
        )}

        {viewToggle && <div className="absolute top-2 left-2">{viewToggle}</div>}

        {/* Corner Status Pill */}
        <div
          className="absolute top-2 right-2 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[9px]"
          style={{ background: 'rgba(220,38,38,0.10)', border: '1px solid rgba(220,38,38,0.3)' }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#EF4444]" />
          <span className="text-[#F87171] uppercase font-bold">FC CAMERA {diagnostics.camera_status}</span>
        </div>
      </div>
    );
  }

  // ── FC Camera Live Video Stream (Connected) ──
  return (
    <div className={`relative overflow-hidden w-full h-full select-none font-mono ${className}`} style={{ background: '#090D12' }}>
      <img
        src={cameraFrame?.dataUrl || `${API_BASE}/api/camera/stream`}
        alt="FC / Jetson Camera Feed"
        className="w-full h-full object-contain bg-black/90"
      />

      {viewToggle && !compact && <div className="absolute top-9 right-2">{viewToggle}</div>}

      {/* Top Left Status Badges */}
      <div className="absolute top-2 left-2 flex items-center gap-1.5 z-10">
        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded"
          style={{ background: 'rgba(9,13,18,0.85)', border: '1px solid rgba(52,211,153,0.55)' }}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="text-[9px] tracking-wider uppercase font-semibold" style={{ color: '#34D399' }}>
            {compact ? 'LIVE' : 'FC CAMERA: LIVE'}
          </span>
        </div>

        {!compact && (
          <>
            <div
              className="flex items-center gap-1.5 px-2 py-0.5 rounded"
              style={{ background: 'rgba(9,13,18,0.85)', border: '1px solid rgba(45,212,191,0.5)' }}
            >
              <Cpu size={10} color="#2DD4BF" />
              <span className="text-[9px] tracking-wider uppercase font-semibold" style={{ color: '#2DD4BF' }}>
                INFERENCE: {diagnostics.model_name || 'YOLO26s'}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowDebug(!showDebug)}
              className="px-2 py-0.5 rounded bg-black/80 hover:bg-zinc-800 border border-white/10 text-muted hover:text-text text-[9px] tracking-wider uppercase transition-colors"
            >
              DEBUG
            </button>
          </>
        )}
      </div>

      {/* Top Right Live Telemetry */}
      <div
        className="absolute top-2 right-2 flex items-center gap-2 px-2 py-0.5 rounded text-[9px]"
        style={{ background: 'rgba(9,13,18,0.85)', border: '1px solid rgba(255,255,255,0.1)' }}
      >
        <span className="text-muted">FPS <strong className="text-text">{diagnostics.frame_fps}</strong></span>
        {!compact && (
          <>
            <span className="text-disabled">|</span>
            <span className="text-muted">LAT <strong style={{ color: '#38BDF8' }}>{diagnostics.inference_latency_ms}ms</strong></span>
          </>
        )}
        <span className="text-disabled">|</span>
        <span className="font-bold flex items-center gap-1" style={{ color: '#2DD4BF' }}>
          <ShieldCheck size={10} /> {diagnostics.detected_persons}
        </span>
      </div>

      {/* Section 17 Debug Telemetry Modal */}
      {showDebug && (
        <div className="absolute inset-x-4 bottom-4 bg-[#111114]/95 backdrop-blur-md border border-cyan-500/50 p-3 shadow-2xl z-20 max-w-lg mx-auto text-[9px]">
          <div className="flex items-center justify-between pb-1.5 border-b border-zinc-800 font-bold text-cyan-400">
            <span className="flex items-center gap-1"><Cpu size={12} /> FC CAMERA & LAPTOP MODEL DEBUG</span>
            <button onClick={() => setShowDebug(false)} className="text-zinc-400 hover:text-white">✕</button>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 mt-2 text-zinc-300">
            <div><span className="text-zinc-500">Camera Source:</span> <span className="text-white font-bold">{diagnostics.camera_source}</span></div>
            <div><span className="text-zinc-500">FC IP / Host:</span> <span className="text-white font-bold">{diagnostics.fc_host}</span></div>
            <div className="col-span-2 truncate"><span className="text-zinc-500">Stream URL:</span> <span className="text-amber-300 font-mono">{diagnostics.stream_url}</span></div>
            <div><span className="text-zinc-500">Camera Status:</span> <span className="text-emerald-400 font-bold">{diagnostics.camera_status}</span></div>
            <div><span className="text-zinc-500">Receiving Frames:</span> <span className="text-emerald-400 font-bold">YES</span></div>
            <div><span className="text-zinc-500">Frame FPS:</span> <span className="text-white font-bold">{diagnostics.frame_fps}</span></div>
            <div><span className="text-zinc-500">Model Status:</span> <span className="text-cyan-400 font-bold">{diagnostics.model_status}</span></div>
            <div><span className="text-zinc-500">Model FPS:</span> <span className="text-white font-bold">{diagnostics.model_fps}</span></div>
            <div><span className="text-zinc-500">Inference Latency:</span> <span className="text-white font-bold">{diagnostics.inference_latency_ms} ms</span></div>
            <div><span className="text-zinc-500">Persons Detected:</span> <span className="text-emerald-400 font-bold">{diagnostics.detected_persons}</span></div>
          </div>
        </div>
      )}
    </div>
  );
}
