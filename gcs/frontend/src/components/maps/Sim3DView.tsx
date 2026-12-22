import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { DroneState, NextWaypoint, OccupancyGrid, Survivor, TrajectoryPoint } from '@/types';
import type { ArenaInfo } from '@/store';
import type { PlannedWaypointPin } from '@/components/maps/OccupancyGridMap';

interface Sim3DViewProps {
  mode?: 'gps_enabled' | 'arena';
  drone: DroneState;
  map?: OccupancyGrid | null;
  trajectory?: TrajectoryPoint[];
  arena?: ArenaInfo | null;
  survivors?: Survivor[];
  nextWaypoint?: NextWaypoint | null;
  plannedWaypoints?: (PlannedWaypointPin & { z?: number })[];
  onClearTrail?: () => void;
  className?: string;
}

interface ViewCam {
  az: number;    // radians rotation around Z
  tilt: number;  // vertical perspective squash (0.18..0.95)
  zoom: number;  // zoom multiplier
}

const DEFAULT_CAM: ViewCam = { az: Math.PI / 4.2, tilt: 0.44, zoom: 1.05 };
const TOP_CAM: ViewCam = { az: 0, tilt: 0.96, zoom: 1.02 };

function project3D(
  wx: number,
  wy: number,
  wz: number,
  cx: number,
  cy: number,
  scale: number,
  cam: ViewCam
) {
  const cosA = Math.cos(cam.az);
  const sinA = Math.sin(cam.az);
  const rx = wx * cosA - wy * sinA;
  const ry = wx * sinA + wy * cosA;
  const sx = cx + rx * scale * cam.zoom;
  const sy = cy - ry * scale * cam.zoom * cam.tilt - wz * scale * cam.zoom * (1.0 - cam.tilt * 0.45);
  return { x: sx, y: sy, depth: ry };
}

export function Sim3DView({
  mode = 'gps_enabled',
  drone,
  map = null,
  trajectory = [],
  arena = null,
  survivors = [],
  nextWaypoint = null,
  plannedWaypoints = [],
  onClearTrail,
  className = '',
}: Sim3DViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const camRef = useRef<ViewCam>({ ...DEFAULT_CAM });
  const dragRef = useRef<{ active: boolean; x: number; y: number; az: number; tilt: number }>({
    active: false, x: 0, y: 0, az: DEFAULT_CAM.az, tilt: DEFAULT_CAM.tilt,
  });
  const propsRef = useRef({ mode, drone, map, trajectory, arena, survivors, nextWaypoint, plannedWaypoints });
  propsRef.current = { mode, drone, map, trajectory, arena, survivors, nextWaypoint, plannedWaypoints };
  const [zoomPct, setZoomPct] = useState(Math.round(DEFAULT_CAM.zoom * 100));
  const [testFlight, setTestFlight] = useState(false);
  const testRef = useRef(false);
  testRef.current = testFlight;

  const setPreset = (preset: ViewCam) => {
    camRef.current = { ...preset };
    setZoomPct(Math.round(preset.zoom * 100));
  };

  const adjustZoom = (factor: number) => {
    const next = Math.max(0.45, Math.min(3.0, camRef.current.zoom * factor));
    camRef.current.zoom = next;
    setZoomPct(Math.round(next * 100));
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.offsetWidth;
      const h = canvas.offsetHeight;
      canvas.width = Math.max(1, Math.floor(w * dpr));
      canvas.height = Math.max(1, Math.floor(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      dragRef.current = {
        active: true,
        x: e.clientX,
        y: e.clientY,
        az: camRef.current.az,
        tilt: camRef.current.tilt,
      };
    };

    const onMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.x;
      const dy = e.clientY - dragRef.current.y;
      camRef.current.az = dragRef.current.az + dx * 0.0075;
      camRef.current.tilt = Math.max(0.18, Math.min(0.96, dragRef.current.tilt + dy * 0.0032));
    };

    const onUp = (e: PointerEvent) => {
      if (dragRef.current.active) {
        dragRef.current.active = false;
        try { canvas.releasePointerCapture(e.pointerId); } catch {}
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      adjustZoom(e.deltaY < 0 ? 1.12 : 0.89);
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    let frame = 0;
    let raf = 0;
    const simTrail: { x: number; y: number; z: number }[] = [];

    const draw = () => {
      frame++;
      const {
        mode: viewMode,
        drone: dr,
        map: occ,
        trajectory: traj,
        arena: ar,
        survivors: survs,
        nextWaypoint: wp,
        plannedWaypoints: planned,
      } = propsRef.current;

      const W = canvas.offsetWidth;
      const H = canvas.offsetHeight;
      if (!W || !H) {
        raf = requestAnimationFrame(draw);
        return;
      }

      // ── Deep Obsidian Void Backdrop ──
      const bgGrad = ctx.createRadialGradient(W * 0.5, H * 0.45, 40, W * 0.5, H * 0.5, Math.max(W, H) * 0.72);
      bgGrad.addColorStop(0, '#141B24');
      bgGrad.addColorStop(1, '#0B0C10');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const bounds = ar?.bounds ?? { x_min: -7.5, x_max: 7.5, y_min: -7.5, y_max: 7.5 };
      const spanX = Math.max(4, bounds.x_max - bounds.x_min);
      const spanY = Math.max(4, bounds.y_max - bounds.y_min);
      const span = Math.max(spanX, spanY);
      const midX = (bounds.x_min + bounds.x_max) * 0.5;
      const midY = (bounds.y_min + bounds.y_max) * 0.5;
      const scale = Math.min(W, H) / (span * 1.48);
      const cx = W * 0.5;
      const cy = H * 0.56;
      const cam = camRef.current;
      const p3 = (wx: number, wy: number, wz = 0) => project3D(wx - midX, wy - midY, wz, cx, cy, scale, cam);

      // ── Outer Horizon Wireframe Reference Grid ──
      ctx.strokeStyle = 'rgba(69, 162, 158, 0.08)';
      ctx.lineWidth = 0.7;
      for (let gx = -16; gx <= 16; gx += 2) {
        const a = p3(gx, -16, -0.02);
        const b = p3(gx, 16, -0.02);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
      for (let gy = -16; gy <= 16; gy += 2) {
        const a = p3(-16, gy, -0.02);
        const b = p3(16, gy, -0.02);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }

      // ── 3D Arena Floor Deck (arena mode) OR Open GPS Range Rings (gps_enabled mode) ──
      const g = viewMode === 'arena' ? ar?.grid : null;
      if (viewMode === 'gps_enabled') {
        const ringRadii = [5, 10, 15, 22];
        ringRadii.forEach((rad, i) => {
          ctx.beginPath();
          for (let a = 0; a <= 64; a++) {
            const theta = (a / 64) * Math.PI * 2;
            const pt = p3(Math.cos(theta) * rad, Math.sin(theta) * rad, 0);
            if (a === 0) ctx.moveTo(pt.x, pt.y);
            else ctx.lineTo(pt.x, pt.y);
          }
          ctx.strokeStyle = i % 2 === 0 ? 'rgba(52, 211, 153, 0.28)' : 'rgba(102, 252, 241, 0.16)';
          ctx.lineWidth = i === 0 ? 1.2 : 0.9;
          ctx.stroke();
          const lbl = p3(rad, 0, 0);
          ctx.font = 'bold 9px JetBrains Mono, monospace';
          ctx.fillStyle = 'rgba(197, 198, 199, 0.55)';
          ctx.textAlign = 'left';
          ctx.fillText(`${rad}m`, lbl.x + 3, lbl.y + 3);
        });
        // Cardinal compass labels
        const cardinals: [string, number, number][] = [['N', 0, 24], ['S', 0, -24], ['E', 24, 0], ['W', -24, 0]];
        cardinals.forEach(([label, wx, wy]) => {
          const cp = p3(wx, wy, 0.05);
          ctx.font = 'bold 11px JetBrains Mono, monospace';
          ctx.fillStyle = label === 'N' ? '#66FCF1' : '#7C848D';
          ctx.textAlign = 'center';
          ctx.fillText(label, cp.x, cp.y + 4);
        });
      } else if (g) {
        for (let gx = 0; gx < g.cellsX; gx++) {
          for (let gy = 0; gy < g.cellsY; gy++) {
            const x0 = g.originX + gx * g.cellSize;
            const y0 = g.originY + gy * g.cellSize;
            const c0 = p3(x0, y0);
            const c1 = p3(x0 + g.cellSize, y0);
            const c2 = p3(x0 + g.cellSize, y0 + g.cellSize);
            const c3 = p3(x0, y0 + g.cellSize);
            ctx.beginPath();
            ctx.moveTo(c0.x, c0.y); ctx.lineTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y); ctx.lineTo(c3.x, c3.y);
            ctx.closePath();
            ctx.fillStyle = (gx + gy) % 2 === 0 ? 'rgba(31, 40, 51, 0.68)' : 'rgba(20, 26, 34, 0.72)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(69, 162, 158, 0.20)';
            ctx.lineWidth = 0.7;
            ctx.stroke();
          }
        }
      } else {
        const c0 = p3(bounds.x_min, bounds.y_min);
        const c1 = p3(bounds.x_max, bounds.y_min);
        const c2 = p3(bounds.x_max, bounds.y_max);
        const c3 = p3(bounds.x_min, bounds.y_max);
        ctx.beginPath();
        ctx.moveTo(c0.x, c0.y); ctx.lineTo(c1.x, c1.y);
        ctx.lineTo(c2.x, c2.y); ctx.lineTo(c3.x, c3.y);
        ctx.closePath();
        ctx.fillStyle = 'rgba(31, 40, 51, 0.55)';
        ctx.fill();
      }

      // ── Live 3D Extruded Occupancy Obstacles (from real /map_2d when connected) ──
      if (occ && occ.meta && occ.data) {
        const { width, height, resolution, originX, originY } = occ.meta;
        const stride = Math.max(1, Math.floor(Math.max(width, height) / 48));
        const pillarH = 1.65;
        ctx.strokeStyle = 'rgba(102, 252, 241, 0.26)';
        ctx.fillStyle = 'rgba(69, 162, 158, 0.34)';
        ctx.lineWidth = 0.6;
        for (let my = 0; my < height; my += stride) {
          for (let mx = 0; mx < width; mx += stride) {
            const v = occ.data[my * width + mx];
            if (v < 65) continue;
            const wx = originX + mx * resolution;
            const wy = originY + my * resolution;
            const base = p3(wx, wy, 0);
            const top = p3(wx, wy, pillarH);
            const hw = Math.max(2, resolution * stride * scale * cam.zoom * 0.48);
            ctx.beginPath();
            ctx.moveTo(base.x - hw, base.y);
            ctx.lineTo(top.x - hw, top.y);
            ctx.lineTo(top.x + hw, top.y);
            ctx.lineTo(base.x + hw, base.y);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }
      }

      // ── 3D Arena Perimeter & Interior Maze Walls (arena mode only) ──
      if (viewMode === 'arena') {
        const wallH = 2.2;
        const drawWall = (x1: number, y1: number, x2: number, y2: number, fill: string, stroke: string, lw = 1.4) => {
          const b1 = p3(x1, y1, 0), b2 = p3(x2, y2, 0);
          const t1 = p3(x1, y1, wallH), t2 = p3(x2, y2, wallH);
          ctx.beginPath();
          ctx.moveTo(b1.x, b1.y); ctx.lineTo(b2.x, b2.y);
          ctx.lineTo(t2.x, t2.y); ctx.lineTo(t1.x, t1.y);
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
          ctx.strokeStyle = stroke;
          ctx.lineWidth = lw;
          ctx.stroke();
        };

        // 4 Outer Perimeter Walls (stronger contrast)
        const wallCorners: [number, number][] = [
          [bounds.x_min, bounds.y_min],
          [bounds.x_max, bounds.y_min],
          [bounds.x_max, bounds.y_max],
          [bounds.x_min, bounds.y_max],
        ];
        for (let i = 0; i < 4; i++) {
          const [x1, y1] = wallCorners[i];
          const [x2, y2] = wallCorners[(i + 1) % 4];
          drawWall(x1, y1, x2, y2, 'rgba(31, 40, 51, 0.24)', 'rgba(102, 252, 241, 0.52)', 1.3);
        }

        // Interior Competition Maze Walls (simulation arena visual layout)
        const interiorWalls: [number, number, number, number][] = [
          [-5.0, -4.5, -1.5, -4.5],
          [ 1.5, -4.5,  5.0, -4.5],
          [-4.5, -1.5, -4.5,  3.5],
          [-2.0,  0.5,  2.2,  0.5],
          [ 2.2, -2.5,  2.2,  3.5],
          [-1.5,  4.2,  4.5,  4.2],
          [ 4.8, -1.0,  4.8,  2.5],
        ];
        for (const [x1, y1, x2, y2] of interiorWalls) {
          drawWall(x1, y1, x2, y2, 'rgba(69, 162, 158, 0.30)', '#66FCF1', 1.4);
        }
      }

      // ── Coordinate Axes (+X, +Y, +Z) ──
      const orig = p3(0, 0, 0);
      const xEnd = p3(2.2, 0, 0);
      const yEnd = p3(0, 2.2, 0);
      const zEnd = p3(0, 0, 2.0);
      ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(orig.x, orig.y); ctx.lineTo(xEnd.x, xEnd.y);
      ctx.strokeStyle = '#EF4444'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(orig.x, orig.y); ctx.lineTo(yEnd.x, yEnd.y);
      ctx.strokeStyle = '#34D399'; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(orig.x, orig.y); ctx.lineTo(zEnd.x, zEnd.y);
      ctx.strokeStyle = '#66FCF1'; ctx.stroke();
      ctx.font = 'bold 9px JetBrains Mono, monospace'; ctx.textAlign = 'left';
      ctx.fillStyle = '#EF4444'; ctx.fillText('+X', xEnd.x + 4, xEnd.y + 3);
      ctx.fillStyle = '#34D399'; ctx.fillText('+Y', yEnd.x + 4, yEnd.y + 3);
      ctx.fillStyle = '#66FCF1'; ctx.fillText('+Z', zEnd.x + 4, zEnd.y + 3);

      // ── Origin / Launch Pad Ring ──
      const padPt = ar?.launch_pad ?? { x: 0, y: 0 };
      const lp = p3(padPt.x, padPt.y, 0.02);
      ctx.beginPath();
      ctx.ellipse(lp.x, lp.y, 13, 13 * cam.tilt, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(102, 252, 241, 0.12)';
      ctx.fill();
      ctx.strokeStyle = '#66FCF1';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // ── Entry / Exit Beacon ──
      const entryPt = ar?.entry ?? { x: 0, y: -7.5 };
      {
        const ep = p3(entryPt.x, entryPt.y, 0.06);
        const pulse = 0.65 + 0.35 * Math.sin(frame * 0.06);
        ctx.beginPath();
        ctx.ellipse(ep.x, ep.y, 11 * pulse, 11 * pulse * cam.tilt, 0, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(245, 158, 11, ${0.20 * pulse})`;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ep.x, ep.y, 3.8, 0, Math.PI * 2);
        ctx.fillStyle = '#F59E0B';
        ctx.fill();
        ctx.font = 'bold 9px JetBrains Mono, monospace';
        ctx.fillStyle = '#F59E0B';
        ctx.textAlign = 'center';
        ctx.fillText('ENTRY / EXIT', ep.x, ep.y - 12);
      }

      // ── 3D Planned Waypoints Route ──
      if (planned.length > 0) {
        ctx.beginPath();
        planned.forEach((p, i) => {
          const pt = p3(p.x, p.y, p.z ?? 1.2);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.strokeStyle = 'rgba(69, 162, 158, 0.72)';
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.setLineDash([]);

        planned.forEach((p, i) => {
          const z = p.z ?? 1.2;
          const pf = p3(p.x, p.y, 0);
          const pt = p3(p.x, p.y, z);
          ctx.beginPath(); ctx.moveTo(pf.x, pf.y); ctx.lineTo(pt.x, pt.y);
          ctx.strokeStyle = 'rgba(102, 252, 241, 0.35)';
          ctx.lineWidth = 1; ctx.stroke();
          ctx.beginPath(); ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#66FCF1'; ctx.fill();
          ctx.font = 'bold 9px JetBrains Mono, monospace';
          ctx.fillStyle = '#C5C6C7'; ctx.textAlign = 'center';
          ctx.fillText(`WP${i + 1}`, pt.x, pt.y - 9);
        });
      }

      // ── 3D Flight Trajectory Ribbon (with altitude drop ticks) ──
      if (traj.length > 1) {
        // Subtle floor shadow trail
        ctx.beginPath();
        traj.forEach((pt, i) => {
          const pf = p3(pt.x, pt.y, 0.02);
          if (i === 0) ctx.moveTo(pf.x, pf.y);
          else ctx.lineTo(pf.x, pf.y);
        });
        ctx.strokeStyle = 'rgba(69, 162, 158, 0.28)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Vertical drop lines every N samples
        const tickStep = Math.max(1, Math.floor(traj.length / 24));
        ctx.strokeStyle = 'rgba(102, 252, 241, 0.16)';
        ctx.lineWidth = 1;
        for (let i = 0; i < traj.length; i += tickStep) {
          const pt = traj[i];
          const tz = pt.z ?? 0;
          if (tz <= 0.05) continue;
          const pf = p3(pt.x, pt.y, 0);
          const pa = p3(pt.x, pt.y, tz);
          ctx.beginPath(); ctx.moveTo(pf.x, pf.y); ctx.lineTo(pa.x, pa.y); ctx.stroke();
        }

        // Actual 3D flight path
        ctx.beginPath();
        traj.forEach((pt, i) => {
          const pa = p3(pt.x, pt.y, pt.z ?? 0.12);
          if (i === 0) ctx.moveTo(pa.x, pa.y);
          else ctx.lineTo(pa.x, pa.y);
        });
        ctx.strokeStyle = '#66FCF1';
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      // ── Next Autonomy Waypoint ──
      if (wp) {
        const wz = wp.z ?? 1.2;
        const wFloor = p3(wp.x, wp.y, 0);
        const wPt = p3(wp.x, wp.y, wz);
        ctx.beginPath(); ctx.moveTo(wFloor.x, wFloor.y); ctx.lineTo(wPt.x, wPt.y);
        ctx.strokeStyle = 'rgba(102, 252, 241, 0.45)'; ctx.setLineDash([3, 3]); ctx.stroke(); ctx.setLineDash([]);
        ctx.beginPath(); ctx.arc(wPt.x, wPt.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = '#66FCF1'; ctx.fill();
        ctx.font = 'bold 9px JetBrains Mono, monospace'; ctx.fillStyle = '#66FCF1'; ctx.textAlign = 'center';
        ctx.fillText(wp.source || 'TARGET', wPt.x, wPt.y - 10);
      }

      // ── 3D Survivors ──
      survs.forEach((s) => {
        if (s.position.x === null || s.position.y === null) return;
        const sz = s.position.z ?? 0.5;
        const sf = p3(s.position.x, s.position.y, 0);
        const sp = p3(s.position.x, s.position.y, sz);
        const pulse = 0.7 + 0.3 * Math.sin(frame * 0.08 + s.id);
        ctx.beginPath(); ctx.moveTo(sf.x, sf.y); ctx.lineTo(sp.x, sp.y);
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.35)'; ctx.lineWidth = 1; ctx.stroke();
        ctx.beginPath(); ctx.arc(sp.x, sp.y, 11 * pulse, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(52, 211, 153, 0.16)'; ctx.fill();
        ctx.beginPath(); ctx.arc(sp.x, sp.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#34D399'; ctx.fill();
        ctx.font = 'bold 9px JetBrains Mono, monospace'; ctx.fillStyle = '#34D399'; ctx.textAlign = 'center';
        ctx.fillText(`SV#${s.id} [${s.gridLabel}]`, sp.x, sp.y - 13);
      });

      // ── Live 3D Quadcopter Drone (real telemetry OR user-triggered Simulation arena test loop) ──
      const realHasPos = dr.position.x !== null && dr.position.y !== null;
      const runSimLoop = viewMode === 'arena' && !realHasPos && testRef.current;
      let hasPos = realHasPos || runSimLoop;
      let dxW = realHasPos ? dr.position.x! : padPt.x;
      let dyW = realHasPos ? dr.position.y! : padPt.y;
      let dzW = dr.position.z ?? 0;
      let yaw = dr.attitude.yaw ?? 0;
      let pitch = dr.attitude.pitch ?? 0;
      let roll = dr.attitude.roll ?? 0;

      if (runSimLoop) {
        const sT = frame * 0.018;
        dxW = Math.sin(sT) * 4.4;
        dyW = Math.sin(sT * 2) * 3.1;
        dzW = 1.15 + Math.sin(sT * 1.5) * 0.42;
        const vx = Math.cos(sT) * 4.4;
        const vy = Math.cos(sT * 2) * 6.2;
        yaw = Math.atan2(vy, vx);
        pitch = 0.14;
        roll = Math.sin(sT * 2) * 0.18;
        if (frame % 3 === 0) {
          simTrail.push({ x: dxW, y: dyW, z: dzW });
          if (simTrail.length > 180) simTrail.shift();
        }
        // Draw simulation test flight trail
        if (simTrail.length > 1) {
          ctx.beginPath();
          simTrail.forEach((pt, idx) => {
            const sp = p3(pt.x, pt.y, pt.z);
            if (idx === 0) ctx.moveTo(sp.x, sp.y);
            else ctx.lineTo(sp.x, sp.y);
          });
          ctx.strokeStyle = 'rgba(102, 252, 241, 0.78)';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      } else if (!testRef.current && simTrail.length > 0) {
        simTrail.length = 0;
      }

      const dFloor = p3(dxW, dyW, 0);
      const dBody = p3(dxW, dyW, dzW);

      // Ground shadow + SLAM pulse ring
      const slamPulse = ((frame * 0.015) % 1);
      ctx.beginPath();
      ctx.ellipse(dFloor.x, dFloor.y, 10 + slamPulse * 24, (10 + slamPulse * 24) * cam.tilt, 0, 0, Math.PI * 2);
      ctx.strokeStyle = hasPos ? `rgba(102, 252, 241, ${(1 - slamPulse) * 0.42})` : `rgba(69, 162, 158, ${(1 - slamPulse) * 0.25})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Altitude stalk
      ctx.beginPath(); ctx.moveTo(dFloor.x, dFloor.y); ctx.lineTo(dBody.x, dBody.y);
      ctx.strokeStyle = hasPos ? 'rgba(102, 252, 241, 0.55)' : 'rgba(69, 162, 158, 0.35)';
      ctx.setLineDash([3, 3]); ctx.lineWidth = 1.1; ctx.stroke(); ctx.setLineDash([]);

      // 3D rotated quadcopter arms (using real or sim yaw, pitch, roll)
      const armM = 0.62;
      const armOffsets: [number, number][] = [
        [armM, armM], [armM, -armM], [-armM, armM], [-armM, -armM],
      ];
      const cosY = Math.cos(yaw), sinY = Math.sin(yaw);
      const droneColor = hasPos ? '#66FCF1' : '#45A29E';

      armOffsets.forEach(([lx, ly]) => {
        const dzTilt = -lx * Math.sin(pitch) + ly * Math.sin(roll);
        const wx = dxW + lx * cosY - ly * sinY;
        const wy = dyW + lx * sinY + ly * cosY;
        const rPt = p3(wx, wy, dzW + dzTilt);
        ctx.beginPath(); ctx.moveTo(dBody.x, dBody.y); ctx.lineTo(rPt.x, rPt.y);
        ctx.strokeStyle = '#C5C6C7'; ctx.lineWidth = 2.1; ctx.stroke();
        const rRad = Math.max(4, scale * 0.28 * cam.zoom);
        ctx.beginPath();
        ctx.ellipse(rPt.x, rPt.y, rRad, rRad * cam.tilt, 0, 0, Math.PI * 2);
        ctx.fillStyle = hasPos ? 'rgba(102, 252, 241, 0.16)' : 'rgba(69, 162, 158, 0.10)';
        ctx.fill();
        ctx.strokeStyle = droneColor;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      });

      // Heading nose vector
      const nosePt = p3(dxW + Math.cos(yaw) * 1.15, dyW + Math.sin(yaw) * 1.15, dzW - Math.sin(pitch) * 0.9);
      ctx.beginPath(); ctx.moveTo(dBody.x, dBody.y); ctx.lineTo(nosePt.x, nosePt.y);
      ctx.strokeStyle = '#F59E0B'; ctx.lineWidth = 2; ctx.stroke();

      // Core fuselage diamond
      ctx.beginPath(); ctx.arc(dBody.x, dBody.y, 4.8, 0, Math.PI * 2);
      ctx.fillStyle = droneColor; ctx.fill();
      ctx.strokeStyle = '#0B0C10'; ctx.lineWidth = 1.2; ctx.stroke();

      // Live altitude tag right above drone
      if (hasPos || dzW > 0.05) {
        ctx.font = 'bold 9px JetBrains Mono, monospace';
        ctx.fillStyle = '#66FCF1';
        ctx.textAlign = 'center';
        ctx.fillText(`${dzW.toFixed(2)} m`, dBody.x, dBody.y - 16);
      }

      // ── Bottom Status Readout ──
      ctx.font = '10px JetBrains Mono, monospace';
      ctx.fillStyle = '#7C848D';
      ctx.textAlign = 'left';
      ctx.fillText(
        `${viewMode === 'gps_enabled' ? '3D LIVE' : '3D ARENA'} · DRAG ORBIT · SCROLL ZOOM`,
        14,
        H - 12
      );
      ctx.textAlign = 'right';
      ctx.fillStyle = hasPos ? '#66FCF1' : '#F59E0B';
      ctx.fillText(
        hasPos
          ? `${runSimLoop ? '[SIM TEST] ' : ''}X:${dxW.toFixed(2)}  Y:${dyW.toFixed(2)}  Z:${dzW.toFixed(2)} m  HDG:${((yaw * 180) / Math.PI).toFixed(0)}°`
          : 'STANDBY — PRESS TEST FLIGHT OR START SITL',
        W - 14,
        H - 12
      );

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  const btn = 'flex items-center justify-center h-7 min-w-[28px] px-2 rounded border text-[10px] font-mono transition-colors hover:bg-[#263240]';
  const style = { color: '#C5C6C7', borderColor: '#2D3A47', background: 'rgba(31, 40, 51, 0.92)' };

  return (
    <div className={`relative w-full h-full overflow-hidden ${className}`} style={{ background: '#0B0C10' }}>
      <canvas
        ref={canvasRef}
        onDoubleClick={() => setPreset(DEFAULT_CAM)}
        className="w-full h-full cursor-grab active:cursor-grabbing touch-none"
        style={{ display: 'block' }}
      />
      <div
        className="absolute top-3 left-3 z-10 px-2.5 py-1 rounded-md border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5"
        style={{
          background: 'rgba(31, 40, 51, 0.92)',
          borderColor: mode === 'arena' ? '#F59E0B' : '#34D399',
          color: mode === 'arena' ? '#F59E0B' : '#34D399',
        }}
      >
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: mode === 'arena' ? '#F59E0B' : '#34D399' }} />
        {mode === 'gps_enabled' ? 'GPS-ENABLED · LIVE 3D MAP' : 'SIMULATION · 3D ARENA'}
      </div>
      <div className="absolute top-3 right-3 flex items-center gap-1 z-10">
        {mode === 'arena' && (
          <button
            type="button"
            className={btn}
            style={
              testFlight
                ? { color: '#0B0C10', borderColor: '#66FCF1', background: '#66FCF1' }
                : { color: '#F59E0B', borderColor: '#F59E0B', background: 'rgba(31, 40, 51, 0.92)' }
            }
            onClick={() => setTestFlight((v) => !v)}
          >
            {testFlight ? 'Stop Drone' : 'Test Flight'}
          </button>
        )}
        <button type="button" className={btn} style={style} title="Top-down view" onClick={() => setPreset(TOP_CAM)}>
          TOP
        </button>
        <button type="button" className={btn} style={style} title="3D orbit view" onClick={() => setPreset(DEFAULT_CAM)}>
          3D
        </button>
        <button type="button" className={btn} style={style} title="Zoom out" onClick={() => adjustZoom(0.85)}>
          <ZoomOut size={12} />
        </button>
        <span className="text-[10px] font-mono text-[#7C848D] w-9 text-center tabular-nums select-none">{zoomPct}%</span>
        <button type="button" className={btn} style={style} title="Zoom in" onClick={() => adjustZoom(1.18)}>
          <ZoomIn size={12} />
        </button>
        {onClearTrail && (
          <button type="button" className={btn} style={style} title="Clear flight trail" onClick={onClearTrail}>
            <Trash2 size={11} />
          </button>
        )}
        <button type="button" className={btn} style={style} title="Reset 3D camera" onClick={() => setPreset(DEFAULT_CAM)}>
          <RotateCcw size={11} />
        </button>
      </div>
    </div>
  );
}
