import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Box, Compass, Crosshair, RotateCcw, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { DroneState, NextWaypoint, OccupancyGrid, Survivor, TrajectoryPoint } from '@/types';
import type { ArenaInfo } from '@/store';
import type { PlannedWaypointPin } from '@/components/maps/OccupancyGridMap';
import { arenaCorners, entryGeometry, type ArenaPriorConfig } from '@/config/arenaPriorConfig';

export interface Lidar3DViewProps {
  drone: DroneState;
  map?: OccupancyGrid | null;
  cloudPoints?: Float32Array | null;
  trajectory?: TrajectoryPoint[];
  arena?: ArenaInfo | null;
  /** GPS-denied: planned arena, drawn as an amber wireframe with its entry and pad. */
  priorArena?: ArenaPriorConfig | null;
  survivors?: Survivor[];
  nextWaypoint?: NextWaypoint | null;
  plannedWaypoints?: (PlannedWaypointPin & { z?: number })[];
  onClearTrail?: () => void;
  className?: string;
}

type CameraPreset = 'orbit' | 'chase' | 'top';

const WALL_HEIGHT_M = 2.4;
const MAX_INSTANCES = 16000;

function buildQuadcopter(): { group: THREE.Group; rotors: THREE.Mesh[] } {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1f2833,
    roughness: 0.45,
    metalness: 0.55,
  });
  const accentMat = new THREE.MeshBasicMaterial({ color: 0x66fcf1 });
  const rotorMat = new THREE.MeshBasicMaterial({
    color: 0x66fcf1,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.28), bodyMat);
  group.add(body);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 4), accentMat);
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 0.02, -0.22);
  group.add(nose);

  const rotors: THREE.Mesh[] = [];
  const offsets: [number, number][] = [
    [0.24, -0.24],
    [-0.24, -0.24],
    [0.24, 0.24],
    [-0.24, 0.24],
  ];
  for (const [ox, oz] of offsets) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.36), bodyMat);
    arm.position.set(ox * 0.5, 0, oz * 0.5);
    arm.rotation.y = Math.atan2(ox, oz);
    group.add(arm);

    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10), accentMat);
    hub.position.set(ox, 0.03, oz);
    group.add(hub);

    const disc = new THREE.Mesh(new THREE.RingGeometry(0.04, 0.15, 20), rotorMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(ox, 0.055, oz);
    group.add(disc);
    rotors.push(disc);
  }
  return { group, rotors };
}

/** Map local world (x forward/east, y left/north, z up) into Three.js (X, Y-up, Z). */
function toThree(wx: number, wy: number, wz: number): [number, number, number] {
  return [wx, wz, -wy];
}

export default function Lidar3DView({
  drone,
  map = null,
  cloudPoints = null,
  trajectory = [],
  arena = null,
  priorArena = null,
  survivors = [],
  nextWaypoint = null,
  plannedWaypoints = [],
  onClearTrail,
  className = '',
}: Lidar3DViewProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [preset, setPreset] = useState<CameraPreset>('orbit');
  const [wallCount, setWallCount] = useState(0);
  const [cloudCount, setCloudCount] = useState(0);

  const presetRef = useRef<CameraPreset>('orbit');
  presetRef.current = preset;

  const propsRef = useRef({ drone, map, cloudPoints, trajectory, arena, priorArena, survivors, nextWaypoint, plannedWaypoints });
  propsRef.current = { drone, map, cloudPoints, trajectory, arena, priorArena, survivors, nextWaypoint, plannedWaypoints };

  const camStateRef = useRef({
    yaw: 0.72,
    pitch: 0.58,
    distance: 14,
    target: new THREE.Vector3(0, 0.5, 0),
    dragging: false,
    panning: false,
    lastX: 0,
    lastY: 0,
  });

  const handleZoom = (factor: number) => {
    camStateRef.current.distance = Math.max(2.5, Math.min(80, camStateRef.current.distance * factor));
  };

  const handleReset = () => {
    const px = drone.position.x ?? 0;
    const py = drone.position.y ?? 0;
    const [tx, , tz] = toThree(px, py, 0);
    camStateRef.current.yaw = 0.72;
    camStateRef.current.pitch = 0.58;
    camStateRef.current.distance = 14;
    camStateRef.current.target.set(tx, 0.5, tz);
    setPreset('orbit');
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const scene = new THREE.Scene();
    const isLightInit = document.documentElement.dataset.theme === 'light';
    scene.background = new THREE.Color(isLightInit ? 0xdce2e2 : 0x0a0a0a);
    scene.fog = new THREE.FogExp2(isLightInit ? 0xdce2e2 : 0x0a0a0a, 0.016);

    const camera = new THREE.PerspectiveCamera(50, Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight), 0.1, 200);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    host.appendChild(renderer.domElement);

    // Subtle Obsidian Aqua studio lighting
    scene.add(new THREE.AmbientLight(0xc5c6c7, 0.55));
    const dirLight = new THREE.DirectionalLight(0x66fcf1, 0.9);
    dirLight.position.set(12, 24, 14);
    scene.add(dirLight);
    const backLight = new THREE.DirectionalLight(0x45a29e, 0.45);
    backLight.position.set(-14, 10, -10);
    scene.add(backLight);

    // Local NED reference grid (switches cleanly with Dark / Light theme)
    let grid = new THREE.GridHelper(
      40,
      40,
      isLightInit ? 0x8d9ca0 : 0x3a3a3a,
      isLightInit ? 0xc2cccc : 0x1c1c1c
    );
    grid.position.y = 0;
    scene.add(grid);

    // Origin reticle at (0, 0, 0)
    const originMat = new THREE.MeshBasicMaterial({
      color: isLightInit ? 0x0d9488 : 0xf97316,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
    });
    const originRing = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.36, 32), originMat);
    originRing.rotation.x = -Math.PI / 2;
    originRing.position.y = 0.01;
    scene.add(originRing);

    // Dynamic ground floor mesh for explored cells from /map_2d
    const floorCanvas = document.createElement('canvas');
    floorCanvas.width = 1;
    floorCanvas.height = 1;
    const floorTex = new THREE.CanvasTexture(floorCanvas);
    floorTex.magFilter = THREE.NearestFilter;
    floorTex.minFilter = THREE.NearestFilter;
    const floorGeo = new THREE.PlaneGeometry(1, 1);
    const floorMat = new THREE.MeshBasicMaterial({
      map: floorTex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0.005;
    floorMesh.visible = false;
    scene.add(floorMesh);

    // Batched 3D wall voxels from /map_2d occupied cells
    let voxelMesh: THREE.InstancedMesh | null = null;
    const voxelMat = new THREE.MeshStandardMaterial({
      color: isLightInit ? 0x0d9488 : 0xf97316,
      emissive: isLightInit ? 0x064e48 : 0x3b1502,
      roughness: 0.4,
      metalness: 0.15,
      transparent: true,
      opacity: isLightInit ? 0.62 : 0.68,
    });
    const edgeMat = new THREE.LineBasicMaterial({
      color: isLightInit ? 0x262a2d : 0xf97316,
      transparent: true,
      opacity: isLightInit ? 0.35 : 0.42,
    });
    let lastMapStamp = -1;
    let lastMapLen = -1;

    // Optional live 3D LiDAR point cloud layer (for future FAST-LIO / FUEL cloud stream)
    const cloudGeo = new THREE.BufferGeometry();
    const cloudMat = new THREE.PointsMaterial({
      color: 0x66fcf1,
      size: 0.09,
      transparent: true,
      opacity: 0.85,
      sizeAttenuation: true,
    });
    const cloudPts = new THREE.Points(cloudGeo, cloudMat);
    cloudPts.visible = false;
    scene.add(cloudPts);
    let lastCloudRef: Float32Array | null = null;

    // 3D drone model + drop-line + ground shadow ring
    const { group: droneGroup, rotors } = buildQuadcopter();
    scene.add(droneGroup);

    const dropGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const dropMat = new THREE.LineDashedMaterial({
      color: isLightInit ? 0x0d9488 : 0xf97316,
      dashSize: 0.15,
      gapSize: 0.1,
      transparent: true,
      opacity: 0.85,
    });
    const dropLine = new THREE.Line(dropGeo, dropMat);
    scene.add(dropLine);

    const shadowMat = new THREE.MeshBasicMaterial({
      color: isLightInit ? 0x0d9488 : 0xf97316,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const shadowRing = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.24, 24), shadowMat);
    shadowRing.rotation.x = -Math.PI / 2;
    shadowRing.position.y = 0.015;
    scene.add(shadowRing);

    // Trajectory 3D line
    const trailGeo = new THREE.BufferGeometry();
    const trailMat = new THREE.LineBasicMaterial({
      color: isLightInit ? 0x0d9488 : 0xf97316,
      transparent: true,
      opacity: 0.9,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    scene.add(trailLine);

    // Watch live data-theme changes so 3D viewport updates immediately on Sun/Moon toggle
    const applySceneTheme = () => {
      const light = document.documentElement.dataset.theme === 'light';
      const bg = light ? 0xdce2e2 : 0x0a0a0a;
      const accent = light ? 0x0d9488 : 0xf97316;
      scene.background = new THREE.Color(bg);
      scene.fog = new THREE.FogExp2(bg, 0.016);
      originMat.color.setHex(accent);
      voxelMat.color.setHex(accent);
      voxelMat.emissive.setHex(light ? 0x064e48 : 0x3b1502);
      edgeMat.color.setHex(light ? 0x262a2d : 0xf97316);
      dropMat.color.setHex(accent);
      shadowMat.color.setHex(accent);
      trailMat.color.setHex(accent);
      scene.remove(grid);
      grid = new THREE.GridHelper(40, 40, light ? 0x8d9ca0 : 0x3a3a3a, light ? 0xc2cccc : 0x1c1c1c);
      scene.add(grid);
    };
    const themeObs = new MutationObserver(applySceneTheme);
    themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // Marker group for next waypoint, planned waypoints, and survivors
    const markersGroup = new THREE.Group();
    scene.add(markersGroup);
    let lastMarkerSig = '';

    // Arena perimeter outline if available
    let arenaOutline: THREE.LineSegments | null = null;
    let priorGroup: THREE.Group | null = null;
    let lastPrior: ArenaPriorConfig | null = null;
    const dropPrior = () => {
      if (!priorGroup) return;
      scene.remove(priorGroup);
      priorGroup.children.forEach((o) => {
        const l = o as THREE.Line;
        l.geometry.dispose();
        (l.material as THREE.Material).dispose();
      });
      priorGroup = null;
    };
    const buildPrior = (c: ArenaPriorConfig) => {
      const group = new THREE.Group();
      const v = (p: { x: number; y: number }, z: number) => new THREE.Vector3(...toThree(p.x, p.y, z));
      const lines = (pts: THREE.Vector3[], color: number, opacity: number) => group.add(new THREE.LineSegments(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity }),
      ));
      const cs = arenaCorners(c);
      const walls: THREE.Vector3[] = [];
      cs.forEach((p, i) => {
        const q = cs[(i + 1) % 4];
        walls.push(v(p, 0.03), v(q, 0.03), v(p, c.heightZ), v(q, c.heightZ), v(p, 0.03), v(p, c.heightZ));
      });
      lines(walls, 0xf59e0b, 0.85);
      const e = entryGeometry(c);
      const top = Math.min(c.heightZ, 2);
      const h = (c.approachHeadingDeg * Math.PI) / 180;
      const along = (d: number, side = 0) => ({
        x: e.center.x + d * Math.cos(h) - side * Math.sin(h), y: e.center.y + d * Math.sin(h) + side * Math.cos(h),
      });
      const z = Math.min(c.cruiseZ, top);
      lines([
        v(e.a, 0.03), v(e.a, top), v(e.b, 0.03), v(e.b, top), v(e.a, top), v(e.b, top),
        v(along(-1.2), z), v(along(1.2), z), v(along(1.2), z), v(along(0.8, 0.25), z), v(along(1.2), z), v(along(0.8, -0.25), z),
      ], 0x34d399, 1);
      const pad = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => v({ x: c.padX + x, y: c.padY + y }, 0.03));
      lines(pad.flatMap((p, i) => [p, pad[(i + 1) % 4]]), 0xf59e0b, 1);
      return group;
    };
    let lastArenaSig = '';

    const rebuildMap = (grid: OccupancyGrid | null) => {
      if (!grid || !grid.data || grid.meta.width <= 0 || grid.meta.height <= 0) {
        if (voxelMesh) {
          voxelMesh.visible = false;
        }
        floorMesh.visible = false;
        setWallCount(0);
        return;
      }
      const { width, height, resolution, originX, originY } = grid.meta;
      const data = grid.data;

      // Subsample cleanly if grid is very large to stay well inside MAX_INSTANCES
      let occupied = 0;
      for (let i = 0; i < data.length; i++) {
        if (data[i] >= 50) occupied++;
      }
      const stride = occupied > MAX_INSTANCES ? Math.ceil(Math.sqrt(occupied / MAX_INSTANCES)) : 1;

      // Update explored ground texture
      floorCanvas.width = width;
      floorCanvas.height = height;
      const fctx = floorCanvas.getContext('2d');
      if (fctx) {
        const img = fctx.createImageData(width, height);
        const px = img.data;
        for (let gy = 0; gy < height; gy++) {
          const srcRow = (height - 1 - gy) * width;
          for (let gx = 0; gx < width; gx++) {
            const v = data[srcRow + gx];
            const dst = (gy * width + gx) * 4;
            if (v === 0) {
              px[dst] = 31;
              px[dst + 1] = 44;
              px[dst + 2] = 56;
              px[dst + 3] = 225;
            } else if (v === 75) {
              px[dst] = 102;
              px[dst + 1] = 252;
              px[dst + 2] = 241;
              px[dst + 3] = 140;
            } else if (v >= 50) {
              px[dst] = 69;
              px[dst + 1] = 162;
              px[dst + 2] = 158;
              px[dst + 3] = 255;
            } else {
              px[dst + 3] = 0;
            }
          }
        }
        fctx.putImageData(img, 0, 0);
        floorTex.needsUpdate = true;
        const mapW = width * resolution;
        const mapH = height * resolution;
        floorMesh.scale.set(mapW, mapH, 1);
        floorMesh.position.set(originX + mapW / 2, 0.006, -(originY + mapH / 2));
        floorMesh.visible = true;
      }

      // Collect occupied voxel positions
      const cells: [number, number][] = [];
      for (let gy = 0; gy < height; gy += stride) {
        const row = gy * width;
        for (let gx = 0; gx < width; gx += stride) {
          if (data[row + gx] >= 50) {
            cells.push([
              originX + (gx + stride * 0.5) * resolution,
              originY + (gy + stride * 0.5) * resolution,
            ]);
            if (cells.length >= MAX_INSTANCES) break;
          }
        }
        if (cells.length >= MAX_INSTANCES) break;
      }

      if (voxelMesh) {
        scene.remove(voxelMesh);
        voxelMesh.geometry.dispose();
        voxelMesh = null;
      }

      if (cells.length > 0) {
        const cellSize = resolution * stride;
        const boxGeo = new THREE.BoxGeometry(cellSize * 0.96, WALL_HEIGHT_M, cellSize * 0.96);
        voxelMesh = new THREE.InstancedMesh(boxGeo, voxelMat, cells.length);
        const dummy = new THREE.Object3D();
        for (let i = 0; i < cells.length; i++) {
          const [wx, wy] = cells[i];
          const [tx, , tz] = toThree(wx, wy, 0);
          dummy.position.set(tx, WALL_HEIGHT_M * 0.5, tz);
          dummy.updateMatrix();
          voxelMesh.setMatrixAt(i, dummy.matrix);
        }
        voxelMesh.instanceMatrix.needsUpdate = true;
        scene.add(voxelMesh);
      }

      setWallCount(cells.length);
    };

    // Pointer interaction (orbit / pan / wheel)
    const dom = renderer.domElement;
    const onDown = (e: PointerEvent) => {
      dom.setPointerCapture(e.pointerId);
      camStateRef.current.dragging = true;
      camStateRef.current.panning = e.button === 2 || e.shiftKey;
      camStateRef.current.lastX = e.clientX;
      camStateRef.current.lastY = e.clientY;
    };
    const onMove = (e: PointerEvent) => {
      if (!camStateRef.current.dragging) return;
      const dx = e.clientX - camStateRef.current.lastX;
      const dy = e.clientY - camStateRef.current.lastY;
      camStateRef.current.lastX = e.clientX;
      camStateRef.current.lastY = e.clientY;
      if (camStateRef.current.panning) {
        const s = camStateRef.current.distance * 0.0014;
        const right = new THREE.Vector3(Math.cos(camStateRef.current.yaw), 0, -Math.sin(camStateRef.current.yaw));
        const forward = new THREE.Vector3(Math.sin(camStateRef.current.yaw), 0, Math.cos(camStateRef.current.yaw));
        camStateRef.current.target.addScaledVector(right, -dx * s);
        camStateRef.current.target.addScaledVector(forward, -dy * s);
      } else {
        if (presetRef.current !== 'orbit') setPreset('orbit');
        camStateRef.current.yaw -= dx * 0.007;
        camStateRef.current.pitch = Math.max(0.08, Math.min(1.52, camStateRef.current.pitch + dy * 0.006));
      }
    };
    const onUp = (e: PointerEvent) => {
      camStateRef.current.dragging = false;
      if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      handleZoom(e.deltaY > 0 ? 1.12 : 0.89);
    };
    const onCtx = (e: MouseEvent) => e.preventDefault();

    dom.addEventListener('pointerdown', onDown);
    dom.addEventListener('pointermove', onMove);
    dom.addEventListener('pointerup', onUp);
    dom.addEventListener('pointercancel', onUp);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('contextmenu', onCtx);

    const resize = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);

    const smoothDronePos = new THREE.Vector3();
    let raf = 0;
    let prevTime = performance.now();

    const animate = (now: number) => {
      raf = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      const {
        drone: d,
        map: m,
        cloudPoints: cp,
        trajectory: traj,
        arena: ar,
        priorArena: prior,
        survivors: surv,
        nextWaypoint: nwp,
        plannedWaypoints: pwps,
      } = propsRef.current;

      // Rebuild /map_2d 3D voxels only when timestamp or length changes
      const stamp = m?.timestamp ?? -1;
      const len = m?.data?.length ?? -1;
      if (stamp !== lastMapStamp || len !== lastMapLen) {
        lastMapStamp = stamp;
        lastMapLen = len;
        rebuildMap(m);
      }

      // Update optional 3D LiDAR point cloud buffer
      if (cp !== lastCloudRef) {
        lastCloudRef = cp;
        if (cp && cp.length >= 3) {
          cloudGeo.setAttribute('position', new THREE.BufferAttribute(cp, 3));
          cloudPts.visible = true;
          setCloudCount(Math.floor(cp.length / 3));
        } else {
          cloudPts.visible = false;
          setCloudCount(0);
        }
      }

      // Arena perimeter outline (only if arena bounds are defined)
      const arenaSig = ar?.bounds
        ? `${ar.bounds.x_min},${ar.bounds.x_max},${ar.bounds.y_min},${ar.bounds.y_max}`
        : '';
      if (arenaSig !== lastArenaSig) {
        lastArenaSig = arenaSig;
        if (arenaOutline) {
          scene.remove(arenaOutline);
          arenaOutline.geometry.dispose();
          arenaOutline = null;
        }
        if (ar?.bounds) {
          const { x_min, x_max, y_min, y_max } = ar.bounds;
          const bGeo = new THREE.BoxGeometry(x_max - x_min, WALL_HEIGHT_M, y_max - y_min);
          const edges = new THREE.EdgesGeometry(bGeo);
          bGeo.dispose();
          arenaOutline = new THREE.LineSegments(edges, edgeMat);
          arenaOutline.position.set((x_min + x_max) / 2, WALL_HEIGHT_M / 2, -((y_min + y_max) / 2));
          scene.add(arenaOutline);
        }
      }

      if (prior !== lastPrior) {
        lastPrior = prior;
        dropPrior();
        if (prior) {
          priorGroup = buildPrior(prior);
          scene.add(priorGroup);
        }
      }

      // Drone pose + spinning rotors + drop-line
      const dx = d.position.x ?? 0;
      const dy = d.position.y ?? 0;
      const dz = Math.max(0.08, d.position.z ?? 0);
      const [tx, ty, tz] = toThree(dx, dy, dz);
      smoothDronePos.lerp(new THREE.Vector3(tx, ty, tz), 0.28);
      droneGroup.position.copy(smoothDronePos);

      const yawRad = ((d.attitude.yaw ?? 0) * Math.PI) / 180;
      const pitchRad = ((d.attitude.pitch ?? 0) * Math.PI) / 180;
      const rollRad = ((d.attitude.roll ?? 0) * Math.PI) / 180;
      droneGroup.rotation.set(pitchRad, -yawRad + Math.PI / 2, -rollRad, 'YXZ');

      for (let i = 0; i < rotors.length; i++) {
        rotors[i].rotation.z += dt * (i % 2 === 0 ? 28 : -28);
      }

      dropGeo.setFromPoints([
        new THREE.Vector3(smoothDronePos.x, smoothDronePos.y, smoothDronePos.z),
        new THREE.Vector3(smoothDronePos.x, 0.02, smoothDronePos.z),
      ]);
      dropLine.computeLineDistances();
      shadowRing.position.set(smoothDronePos.x, 0.015, smoothDronePos.z);

      // Update trajectory line
      if (traj.length >= 2) {
        const pts: THREE.Vector3[] = new Array(traj.length);
        for (let i = 0; i < traj.length; i++) {
          const p = traj[i];
          const [px, py, pz] = toThree(p.x, p.y, Math.max(0.06, p.z ?? dz));
          pts[i] = new THREE.Vector3(px, py, pz);
        }
        trailGeo.setFromPoints(pts);
        trailLine.visible = true;
      } else {
        trailLine.visible = false;
      }

      // Update waypoints & survivors markers only when changed
      const markerSig = `${nwp?.x},${nwp?.y}|${pwps.length}|${surv.length}`;
      if (markerSig !== lastMarkerSig) {
        lastMarkerSig = markerSig;
        while (markersGroup.children.length > 0) {
          markersGroup.remove(markersGroup.children[0]);
        }
        if (nwp) {
          const [nx, ny, nz] = toThree(nwp.x, nwp.y, nwp.z ?? 1.2);
          const orb = new THREE.Mesh(
            new THREE.OctahedronGeometry(0.18),
            new THREE.MeshBasicMaterial({ color: 0x66fcf1, wireframe: true })
          );
          orb.position.set(nx, ny, nz);
          markersGroup.add(orb);
        }
        for (const wp of pwps) {
          const [wx, wy, wz] = toThree(wp.x, wp.y, wp.z ?? 1.2);
          const pin = new THREE.Mesh(
            new THREE.SphereGeometry(0.12, 12, 12),
            new THREE.MeshBasicMaterial({ color: 0x45a29e })
          );
          pin.position.set(wx, wy, wz);
          markersGroup.add(pin);
        }
        for (const s of surv) {
          if (s.position.x == null || s.position.y == null) continue;
          const [sx, sy, sz] = toThree(s.position.x, s.position.y, s.position.z ?? 0.5);
          const ring = new THREE.Mesh(
            new THREE.TorusGeometry(0.22, 0.04, 8, 20),
            new THREE.MeshBasicMaterial({ color: 0xf59e0b })
          );
          ring.position.set(sx, sy, sz);
          markersGroup.add(ring);
        }
      }

      // Update camera from active preset
      const cs = camStateRef.current;
      if (presetRef.current === 'chase') {
        const backDist = 5.5;
        const heading = -yawRad + Math.PI / 2;
        const desiredPos = new THREE.Vector3(
          smoothDronePos.x + Math.sin(heading) * backDist,
          smoothDronePos.y + 2.4,
          smoothDronePos.z + Math.cos(heading) * backDist
        );
        camera.position.lerp(desiredPos, 0.12);
        camera.lookAt(smoothDronePos);
      } else if (presetRef.current === 'top') {
        cs.target.lerp(new THREE.Vector3(smoothDronePos.x, 0, smoothDronePos.z), 0.1);
        camera.position.lerp(new THREE.Vector3(cs.target.x, Math.max(8, cs.distance), cs.target.z + 0.01), 0.15);
        camera.lookAt(cs.target);
      } else {
        const r = cs.distance;
        const cx = cs.target.x + r * Math.cos(cs.pitch) * Math.sin(cs.yaw);
        const cy = cs.target.y + r * Math.sin(cs.pitch);
        const cz = cs.target.z + r * Math.cos(cs.pitch) * Math.cos(cs.yaw);
        camera.position.set(cx, cy, cz);
        camera.lookAt(cs.target);
      }

      renderer.render(scene, camera);
    };

    raf = requestAnimationFrame(animate);

    return () => {
      themeObs.disconnect();
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onDown);
      dom.removeEventListener('pointermove', onMove);
      dom.removeEventListener('pointerup', onUp);
      dom.removeEventListener('pointercancel', onUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('contextmenu', onCtx);
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      voxelMat.dispose();
      edgeMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      trailGeo.dispose();
      dropGeo.dispose();
      if (voxelMesh) voxelMesh.geometry.dispose();
      if (arenaOutline) arenaOutline.geometry.dispose();
      dropPrior();
      renderer.dispose();
      if (dom.parentNode === host) host.removeChild(dom);
    };
  }, []);

  const hasCloud = cloudCount > 0;
  const hasVoxels = wallCount > 0;

  return (
    <div ref={hostRef} className={`relative w-full h-full overflow-hidden select-none ${className}`} style={{ background: '#0B0C10' }}>
      {/* Honest source status chip */}
      <div
        className="absolute bottom-3 left-3 z-20 px-2.5 py-1 rounded border font-mono text-[10px] flex items-center gap-2 pointer-events-none"
        style={{ background: 'rgba(11, 12, 16, 0.85)', borderColor: '#2D3A47', color: '#C5C6C7' }}
      >
        <span
          className="w-1.5 h-1.5 rounded-full"
          style={{ background: hasCloud || hasVoxels ? '#66FCF1' : '#F59E0B' }}
        />
        {hasCloud
          ? `3D CLOUD · ${cloudCount.toLocaleString()} PTS`
          : hasVoxels
            ? `3D VOXEL (/map_2d) · ${wallCount.toLocaleString()} CELLS`
            : 'AWAITING /map_2d OR 3D CLOUD'}
      </div>

      {/* Right toolbar: Camera presets + Zoom + Reset + Clear */}
      <div
        className="absolute top-3 right-3 z-20 flex items-center gap-1 p-1 rounded-md border"
        style={{ background: 'rgba(31, 40, 51, 0.9)', borderColor: '#2D3A47', backdropFilter: 'blur(6px)' }}
      >
        {([
          { id: 'orbit' as const, label: 'Orbit', Icon: Box },
          { id: 'chase' as const, label: 'Chase', Icon: Crosshair },
          { id: 'top' as const, label: 'Top', Icon: Compass },
        ]).map(({ id, label, Icon }) => {
          const active = preset === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setPreset(id)}
              className="px-2 py-1 rounded text-[10px] font-mono font-semibold flex items-center gap-1 transition-colors"
              style={{
                background: active ? 'rgba(102, 252, 241, 0.16)' : 'transparent',
                color: active ? '#66FCF1' : '#C5C6C7',
              }}
              title={`${label} Camera`}
            >
              <Icon size={11} />
              {label}
            </button>
          );
        })}
        <div className="w-px h-4 mx-0.5" style={{ background: '#2D3A47' }} />
        <button type="button" onClick={() => handleZoom(0.8)} className="p-1 rounded hover:bg-[#263240] text-[#C5C6C7]" title="Zoom In">
          <ZoomIn size={12} />
        </button>
        <button type="button" onClick={() => handleZoom(1.25)} className="p-1 rounded hover:bg-[#263240] text-[#C5C6C7]" title="Zoom Out">
          <ZoomOut size={12} />
        </button>
        <button type="button" onClick={handleReset} className="p-1 rounded hover:bg-[#263240] text-[#C5C6C7]" title="Reset View">
          <RotateCcw size={12} />
        </button>
        {onClearTrail && (
          <button type="button" onClick={onClearTrail} className="p-1 rounded hover:bg-[#263240] text-[#C5C6C7]" title="Clear Trail">
            <Trash2 size={12} />
          </button>
        )}
      </div>
    </div>
  );
}
