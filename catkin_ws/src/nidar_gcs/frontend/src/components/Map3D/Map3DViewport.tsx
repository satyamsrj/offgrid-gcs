import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { CustomLayerInterface } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import * as THREE from 'three';
import { LocateFixed, Minus, Plus, Trash2 } from 'lucide-react';
import { API_BASE } from '@/services/apiBase';
import type { DroneState } from '@/types';

type LayerId = 'satellite' | 'street' | 'dark';
type CameraMode = 'orbit' | 'chase' | 'top';

export interface GpsTelemetry {
  connected: boolean;
  lat: number | null;
  lon: number | null;
  alt_msl: number | null;
  alt_agl: number | null;
  hdg?: number | null;
  fix_type: number;
  sats: number;
  hdop: number | null;
  home_lat?: number | null;
  home_lon?: number | null;
}

export type GpsPlanTool = 'pan' | 'waypoint' | 'survey' | 'geofence' | 'home';

export interface GpsPlanWaypointOverlay {
  id: number;
  lat: number;
  lon: number;
  alt: number;
  cmd: string;
}

interface Map3DViewportProps {
  drone: DroneState;
  onClearTrail?: () => void;
  className?: string;
  planTool?: GpsPlanTool;
  planWaypoints?: GpsPlanWaypointOverlay[];
  surveyPolygon?: [number, number][]; // [lon, lat]
  geofencePolygon?: [number, number][]; // [lon, lat]
  homeLngLat?: [number, number] | null;
  onPlanMapClick?: (lat: number, lon: number) => void;
}

const DEFAULT_CENTER: [number, number] = [77.209, 28.6139]; // lng, lat (no Null Island)

function loadSavedCenter(): [number, number] {
  try {
    const raw = window.localStorage.getItem('offgrid_home_lnglat_v1');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === 2 && Number.isFinite(parsed[0]) && Number.isFinite(parsed[1])) {
        return [parsed[0], parsed[1]];
      }
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_CENTER;
}

function makeDroneMarkerEl(color: string, label: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;pointer-events:none;';
  wrap.innerHTML = `<div style="width:30px;height:30px;border-radius:999px;background:rgba(11,12,16,0.82);border:1.5px solid ${color};display:flex;align-items:center;justify-content:center;box-shadow:0 0 12px ${color}88;">
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round">
      <line x1="5" y1="5" x2="19" y2="19"/>
      <line x1="19" y1="5" x2="5" y2="19"/>
      <circle cx="5" cy="5" r="2.6"/>
      <circle cx="19" cy="5" r="2.6"/>
      <circle cx="5" cy="19" r="2.6"/>
      <circle cx="19" cy="19" r="2.6"/>
      <circle cx="12" cy="12" r="2.1" fill="${color}"/>
    </svg>
  </div>
  <span style="margin-top:2px;padding:1px 5px;border-radius:4px;background:rgba(11,12,16,0.88);border:1px solid ${color}66;color:${color};font:700 8px JetBrains Mono,monospace;letter-spacing:0.06em;">${label}</span>`;
  return wrap;
}

function tileUrl(layer: LayerId | 'terrain') {
  const base = API_BASE || window.location.origin;
  return `${base}/api/tiles/${layer}/{z}/{x}/{y}`;
}

function buildQuadcopter(): THREE.Group {
  const root = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1f2833, metalness: 0.55, roughness: 0.35 });
  const aquaMat = new THREE.MeshBasicMaterial({ color: 0x66fcf1 });
  const tealMat = new THREE.MeshBasicMaterial({ color: 0x45a29e, transparent: true, opacity: 0.55 });

  // Central fuselage
  const core = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.28), bodyMat);
  root.add(core);

  // 4 diagonal arms + glowing LED strips + rotor discs
  const armAngles = [Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4, (-3 * Math.PI) / 4];
  for (const ang of armAngles) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 0.1), bodyMat);
    arm.position.set(Math.cos(ang) * 0.7, Math.sin(ang) * 0.7, 0);
    arm.rotation.z = ang;
    root.add(arm);

    const led = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.06, 0.04), aquaMat);
    led.position.set(Math.cos(ang) * 0.7, Math.sin(ang) * 0.7, 0.08);
    led.rotation.z = ang;
    root.add(led);

    const rotor = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.48, 20), tealMat);
    rotor.position.set(Math.cos(ang) * 1.25, Math.sin(ang) * 1.25, 0.14);
    root.add(rotor);
  }

  // Forward heading cone
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.55, 4), new THREE.MeshBasicMaterial({ color: 0xf59e0b }));
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, 0.78, 0.05);
  root.add(nose);

  return root;
}

export default function Map3DViewport({
  drone,
  onClearTrail,
  className = '',
  planTool = 'pan',
  planWaypoints = [],
  surveyPolygon = [],
  geofencePolygon = [],
  homeLngLat = null,
  onPlanMapClick,
}: Map3DViewportProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const liveDroneMarkerRef = useRef<maplibregl.Marker | null>(null);
  const wpMarkersRef = useRef<maplibregl.Marker[]>([]);
  const gpsRef = useRef<GpsTelemetry | null>(null);
  const camModeRef = useRef<CameraMode>('orbit');
  const layerRef = useRef<LayerId>('satellite');
  const droneAttRef = useRef(drone.attitude);
  droneAttRef.current = drone.attitude;
  const planToolRef = useRef<GpsPlanTool>(planTool);
  planToolRef.current = planTool;
  const onPlanMapClickRef = useRef(onPlanMapClick);
  onPlanMapClickRef.current = onPlanMapClick;

  const [layer, setLayer] = useState<LayerId>('satellite');
  const [camMode, setCamMode] = useState<CameraMode>('orbit');
  const [gps, setGps] = useState<GpsTelemetry | null>(null);
  const [userLoc, setUserLoc] = useState<[number, number] | null>(loadSavedCenter);
  const [locInput, setLocInput] = useState('');
  const [cursor, setCursor] = useState<{ lat: number; lng: number } | null>(null);
  const trailCoordsRef = useRef<[number, number][]>([]);

  camModeRef.current = camMode;
  layerRef.current = layer;

  const placeUserDroneMarker = (lngLat: [number, number]) => {
    const map = mapRef.current;
    if (!map) return;
    setUserLoc(lngLat);
    try {
      window.localStorage.setItem('offgrid_home_lnglat_v1', JSON.stringify(lngLat));
    } catch {
      /* ignore */
    }
    if (!userMarkerRef.current) {
      userMarkerRef.current = new maplibregl.Marker({ element: makeDroneMarkerEl('#66FCF1', 'HOME / GCS') })
        .setLngLat(lngLat)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(lngLat);
    }
  };

  const locateOperator = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lngLat: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        placeUserDroneMarker(lngLat);
        mapRef.current?.flyTo({ center: lngLat, zoom: 16, pitch: camModeRef.current === 'top' ? 0 : 52, duration: 900 });
      },
      () => {
        /* permission denied — keep saved marker visible */
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  };

  // Poll real MAVLink GPS status (zero synthetic coordinates)
  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/gps/status`);
        if (!res.ok) return;
        const d = (await res.json()) as GpsTelemetry;
        if (!alive) return;
        gpsRef.current = d;
        setGps(d);
        if (d.fix_type >= 3 && d.lat !== null && d.lon !== null) {
          const pt: [number, number] = [d.lon, d.lat];
          if (mapRef.current) {
            if (!liveDroneMarkerRef.current) {
              liveDroneMarkerRef.current = new maplibregl.Marker({ element: makeDroneMarkerEl('#34D399', 'DRONE') })
                .setLngLat(pt)
                .addTo(mapRef.current);
            } else {
              liveDroneMarkerRef.current.setLngLat(pt);
            }
          }
          const last = trailCoordsRef.current[trailCoordsRef.current.length - 1];
          if (!last || Math.hypot(last[0] - pt[0], last[1] - pt[1]) > 1e-6) {
            trailCoordsRef.current.push(pt);
            const src = mapRef.current?.getSource('drone-trail') as maplibregl.GeoJSONSource | undefined;
            src?.setData({
              type: 'Feature',
              properties: {},
              geometry: { type: 'LineString', coordinates: trailCoordsRef.current },
            });
          }
          if (camModeRef.current === 'chase' && mapRef.current) {
            mapRef.current.easeTo({
              center: pt,
              bearing: d.hdg ?? ((droneAttRef.current.yaw ?? 0) * 180) / Math.PI,
              pitch: 62,
              duration: 180,
            });
          }
        }
      } catch {
        /* backend offline */
      }
    };
    void poll();
    const id = window.setInterval(poll, 500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // Initialize MapLibre GL 3D Terrain + Satellite + Three.js Drone Layer
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter = loadSavedCenter();
    const map = new maplibregl.Map({
      container: containerRef.current,
      center: initialCenter,
      zoom: 13,
      pitch: 56,
      bearing: -18,
      maxPitch: 80,
      style: {
        version: 8,
        sources: {
          satellite: {
            type: 'raster',
            tiles: [tileUrl('satellite')],
            tileSize: 256,
            maxzoom: 19,
            attribution: 'Esri World Imagery',
          },
          street: {
            type: 'raster',
            tiles: [tileUrl('street')],
            tileSize: 256,
            maxzoom: 19,
            attribution: 'OpenStreetMap',
          },
          dark: {
            type: 'raster',
            tiles: [tileUrl('dark')],
            tileSize: 256,
            maxzoom: 19,
            attribution: 'CARTO',
          },
          terrain: {
            type: 'raster-dem',
            tiles: [tileUrl('terrain')],
            tileSize: 256,
            encoding: 'terrarium',
            maxzoom: 15,
          },
        },
        layers: [
          { id: 'layer-satellite', type: 'raster', source: 'satellite', layout: { visibility: 'visible' } },
          { id: 'layer-street', type: 'raster', source: 'street', layout: { visibility: 'none' } },
          { id: 'layer-dark', type: 'raster', source: 'dark', layout: { visibility: 'none' } },
        ],
        terrain: { source: 'terrain', exaggeration: 1.35 },
      },
    });

    map.on('mousemove', (e: maplibregl.MapMouseEvent) => setCursor({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
    map.on('click', (e: maplibregl.MapMouseEvent) => {
      if (onPlanMapClickRef.current && planToolRef.current !== 'pan') {
        onPlanMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
      }
    });

    map.on('style.load', () => {
      styleReadyRef.current = true;
      (['satellite', 'street', 'dark'] as LayerId[]).forEach((id) => {
        if (map.getLayer(`layer-${id}`)) {
          map.setLayoutProperty(`layer-${id}`, 'visibility', id === layerRef.current ? 'visible' : 'none');
        }
      });
      map.addSource('drone-trail', {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
      });
      map.addLayer({
        id: 'drone-trail-line',
        type: 'line',
        source: 'drone-trail',
        paint: { 'line-color': '#66FCF1', 'line-width': 3, 'line-opacity': 0.9 },
      });

      // Plan Mode GeoJSON Sources & Layers (Survey Area, Geofence, Mission Path)
      map.addSource('plan-survey', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'plan-survey-fill',
        type: 'fill',
        source: 'plan-survey',
        paint: { 'fill-color': '#45A29E', 'fill-opacity': 0.22 },
      });
      map.addLayer({
        id: 'plan-survey-line',
        type: 'line',
        source: 'plan-survey',
        paint: { 'line-color': '#66FCF1', 'line-width': 2, 'line-dasharray': [2, 1.5] },
      });

      map.addSource('plan-geofence', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'plan-geofence-fill',
        type: 'fill',
        source: 'plan-geofence',
        paint: { 'fill-color': '#F59E0B', 'fill-opacity': 0.08 },
      });
      map.addLayer({
        id: 'plan-geofence-line',
        type: 'line',
        source: 'plan-geofence',
        paint: { 'line-color': '#F59E0B', 'line-width': 2.2, 'line-dasharray': [4, 2] },
      });

      map.addSource('plan-path', {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
      });
      map.addLayer({
        id: 'plan-path-line',
        type: 'line',
        source: 'plan-path',
        paint: { 'line-color': '#66FCF1', 'line-width': 2.6, 'line-opacity': 0.95 },
      });

      // Three.js custom 6-DOF Drone Layer
      const scene = new THREE.Scene();
      const camera = new THREE.Camera();
      const light = new THREE.DirectionalLight(0xffffff, 1.8);
      light.position.set(10, 10, 30);
      scene.add(light);
      scene.add(new THREE.AmbientLight(0x66fcf1, 0.7));
      const quad = buildQuadcopter();
      scene.add(quad);

      let renderer: THREE.WebGLRenderer | null = null;
      const customLayer: CustomLayerInterface = {
        id: 'three-drone-layer',
        type: 'custom',
        renderingMode: '3d',
        onAdd(_m, gl) {
          renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
          renderer.autoClear = false;
        },
        render(_gl, matrix) {
          const g = gpsRef.current;
          if (!renderer || !g || g.fix_type < 3 || g.lat === null || g.lon === null) return;
          const alt = Math.max(0.5, g.alt_agl ?? 10);
          const merc = maplibregl.MercatorCoordinate.fromLngLat([g.lon, g.lat], alt);
          const s = merc.meterInMercatorCoordinateUnits() * 4.5;

          const rotX = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(1, 0, 0), Math.PI / 2);
          const rotZ = new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(0, 0, 1), -(droneAttRef.current.yaw ?? 0));
          const m = new THREE.Matrix4().fromArray(matrix as unknown as number[]);
          const l = new THREE.Matrix4()
            .makeTranslation(merc.x, merc.y, merc.z ?? 0)
            .scale(new THREE.Vector3(s, -s, s))
            .multiply(rotX)
            .multiply(rotZ);

          camera.projectionMatrix = m.multiply(l);
          renderer.resetState();
          renderer.render(scene, camera);
          map.triggerRepaint();
        },
      };
      map.addLayer(customLayer);
    });

    mapRef.current = map;
    placeUserDroneMarker(initialCenter);
    const ro = new ResizeObserver(() => map.resize());
    ro.observe(containerRef.current);

    // Center on operator location if permitted (no fake drone fix created)
    locateOperator();

    return () => {
      styleReadyRef.current = false;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      liveDroneMarkerRef.current?.remove();
      liveDroneMarkerRef.current = null;
      wpMarkersRef.current.forEach((m) => m.remove());
      wpMarkersRef.current = [];
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync cursor style when drawing in Plan mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = planTool === 'pan' ? '' : 'crosshair';
  }, [planTool]);

  // Sync explicit home marker when updated from Plan mode
  useEffect(() => {
    if (homeLngLat && mapRef.current) {
      placeUserDroneMarker(homeLngLat);
    }
  }, [homeLngLat]);

  // Sync mission waypoints, survey polygon, and geofence GeoJSON layers
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    const surveySrc = map.getSource('plan-survey') as maplibregl.GeoJSONSource | undefined;
    if (surveySrc) {
      if (surveyPolygon.length >= 3) {
        const ring = [...surveyPolygon, surveyPolygon[0]];
        surveySrc.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
      } else if (surveyPolygon.length === 2) {
        surveySrc.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: surveyPolygon } });
      } else {
        surveySrc.setData({ type: 'FeatureCollection', features: [] });
      }
    }

    const fenceSrc = map.getSource('plan-geofence') as maplibregl.GeoJSONSource | undefined;
    if (fenceSrc) {
      if (geofencePolygon.length >= 3) {
        const ring = [...geofencePolygon, geofencePolygon[0]];
        fenceSrc.setData({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } });
      } else if (geofencePolygon.length === 2) {
        fenceSrc.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geofencePolygon } });
      } else {
        fenceSrc.setData({ type: 'FeatureCollection', features: [] });
      }
    }

    const pathSrc = map.getSource('plan-path') as maplibregl.GeoJSONSource | undefined;
    if (pathSrc) {
      const coords = planWaypoints.map((w) => [w.lon, w.lat] as [number, number]);
      pathSrc.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
    }

    // Update numbered waypoint pins
    wpMarkersRef.current.forEach((m) => m.remove());
    wpMarkersRef.current = planWaypoints.map((wp, idx) => {
      const el = document.createElement('div');
      const isHome = wp.cmd === 'TAKEOFF';
      const color = wp.cmd === 'RTL' || wp.cmd === 'LAND' ? '#F59E0B' : '#66FCF1';
      el.style.cssText = `min-width:22px;height:22px;padding:0 5px;border-radius:999px;background:#0B0C10;border:2px solid ${color};color:${color};font:700 10px JetBrains Mono,monospace;display:flex;align-items:center;justify-content:center;box-shadow:0 0 8px ${color}66;pointer-events:none;`;
      el.textContent = isHome ? 'T' : String(idx + 1);
      return new maplibregl.Marker({ element: el }).setLngLat([wp.lon, wp.lat]).addTo(map);
    });
  }, [planWaypoints, surveyPolygon, geofencePolygon]);

  // Layer switcher — apply immediately using styleReadyRef (never blocked by pending tiles)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;
    (['satellite', 'street', 'dark'] as LayerId[]).forEach((id) => {
      if (map.getLayer(`layer-${id}`)) {
        map.setLayoutProperty(`layer-${id}`, 'visibility', id === layer ? 'visible' : 'none');
      }
    });
    map.triggerRepaint();
  }, [layer]);

  const applyCameraMode = (mode: CameraMode) => {
    setCamMode(mode);
    const map = mapRef.current;
    if (!map) return;
    if (mode === 'top') map.easeTo({ pitch: 0, bearing: 0, duration: 350 });
    else if (mode === 'orbit') map.easeTo({ pitch: 56, duration: 350 });
    else if (mode === 'chase' && gps?.lat && gps?.lon) {
      map.easeTo({ center: [gps.lon, gps.lat], pitch: 64, zoom: Math.max(map.getZoom(), 17), duration: 400 });
    }
  };

  const hasFix = Boolean(gps && gps.fix_type >= 3 && gps.lat !== null && gps.lon !== null);
  const btn = 'flex items-center justify-center h-7 min-w-[28px] px-2 rounded border text-[10px] font-mono font-semibold transition-colors hover:bg-[#263240]';
  const idle = { color: '#C5C6C7', borderColor: '#2D3A47', background: 'rgba(31, 40, 51, 0.90)' };
  const activeSt = { color: '#0B0C10', borderColor: '#66FCF1', background: '#66FCF1' };

  return (
    <div className={`relative w-full h-full overflow-hidden ${className}`} style={{ background: '#0B0C10' }}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Top-Left GNSS Status Badge */}
      <div
        className="absolute top-3 left-3 z-20 px-2.5 py-1 rounded-md border text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1.5 backdrop-blur-sm"
        style={{
          background: 'rgba(31, 40, 51, 0.88)',
          borderColor: hasFix ? '#34D399' : '#F59E0B',
          color: hasFix ? '#34D399' : '#F59E0B',
        }}
      >
        <span className="w-1.5 h-1.5 rounded-full" style={{ background: hasFix ? '#34D399' : '#F59E0B' }} />
        {hasFix
          ? `GNSS 3D · ${gps!.sats} SATS · AGL ${gps!.alt_agl?.toFixed(1) ?? '--'}m`
          : `AWAITING 3D GNSS FIX · SATS: ${gps?.sats ?? 0}`}
      </div>

      {/* Top-Right Controls: Layer + Camera + Zoom */}
      <div className="absolute top-3 right-3 z-20 flex flex-wrap items-center gap-1">
        {(['satellite', 'street', 'dark'] as LayerId[]).map((id) => (
          <button key={id} type="button" className={btn} style={layer === id ? activeSt : idle} onClick={() => setLayer(id)}>
            {id === 'satellite' ? 'Sat 3D' : id === 'street' ? 'Street' : 'Dark'}
          </button>
        ))}
        <span className="w-px h-4 bg-[#2D3A47] mx-0.5" />
        {(['orbit', 'chase', 'top'] as CameraMode[]).map((m) => (
          <button key={m} type="button" className={btn} style={camMode === m ? activeSt : idle} onClick={() => applyCameraMode(m)}>
            {m === 'orbit' ? 'Orbit' : m === 'chase' ? 'Chase' : 'Top'}
          </button>
        ))}
        <button type="button" className={btn} style={idle} title="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
          <Minus size={12} />
        </button>
        <button type="button" className={btn} style={idle} title="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
          <Plus size={12} />
        </button>
        <button
          type="button"
          className={btn}
          style={idle}
          title="Center on my location / drone"
          onClick={() => {
            if (hasFix) {
              mapRef.current?.easeTo({ center: [gps!.lon!, gps!.lat!], zoom: 18 });
            } else if (userLoc) {
              mapRef.current?.easeTo({ center: userLoc, zoom: 16 });
            } else {
              locateOperator();
            }
          }}
        >
          <LocateFixed size={12} />
        </button>
        <button
          type="button"
          className={btn}
          style={idle}
          title="Clear trail"
          onClick={() => {
            trailCoordsRef.current = [];
            const src = mapRef.current?.getSource('drone-trail') as maplibregl.GeoJSONSource | undefined;
            src?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } });
            onClearTrail?.();
          }}
        >
          <Trash2 size={11} />
        </button>
      </div>

      {/* Bottom-Left Cursor Lat/Lon + Manual Coordinate Jump */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const parts = locInput.split(',').map((s) => Number(s.trim()));
          if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
            const lngLat: [number, number] = [parts[1], parts[0]];
            placeUserDroneMarker(lngLat);
            mapRef.current?.flyTo({ center: lngLat, zoom: 16, duration: 700 });
            setLocInput('');
          }
        }}
        className="absolute bottom-3 left-3 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] font-mono tabular-nums backdrop-blur-sm"
        style={{ background: 'rgba(11, 12, 16, 0.88)', borderColor: '#2D3A47', color: '#C5C6C7' }}
      >
        <span>{cursor ? `${cursor.lat.toFixed(5)}, ${cursor.lng.toFixed(5)}` : 'Drag Orbit · Scroll Zoom'}</span>
        <span className="w-px h-3 bg-[#2D3A47]" />
        <input
          type="text"
          value={locInput}
          onChange={(e) => setLocInput(e.target.value)}
          placeholder="lat, lon"
          className="w-28 bg-transparent outline-none text-[#66FCF1] placeholder-[#5C6570]"
        />
        <button type="submit" className="text-[#66FCF1] font-bold uppercase hover:underline">Go</button>
      </form>
    </div>
  );
}
