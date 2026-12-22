import { useCallback, useEffect, useState } from 'react';
import { loadStoredPrior, type ArenaPriorConfig } from '@/config/arenaPriorConfig';
import type { PlannedWaypointPin } from '@/components/maps/OccupancyGridMap';

export type CockpitView = 'fly' | 'plan' | 'setup' | 'params' | 'analyze' | 'settings';
export type DataSource = 'simulation' | 'hardware';
export type OperatingProfile = 'gps_denied' | 'gps_enabled' | 'simulation';

export interface LocalMissionPlan {
  waypoints: (PlannedWaypointPin & { z: number; note?: string })[];
  customOrigin: { x: number; y: number } | null;
}

const PLAN_KEY = 'nidar_local_mission_plan_v1';

function loadPlan(): LocalMissionPlan {
  try {
    const raw = window.localStorage.getItem(PLAN_KEY);
    if (!raw) return { waypoints: [], customOrigin: null };
    const parsed = JSON.parse(raw) as Partial<LocalMissionPlan>;
    return {
      waypoints: Array.isArray(parsed.waypoints) ? parsed.waypoints : [],
      customOrigin: parsed.customOrigin ?? null,
    };
  } catch {
    return { waypoints: [], customOrigin: null };
  }
}

export function useMissionPlan() {
  const [plan, setPlan] = useState<LocalMissionPlan>(loadPlan);

  useEffect(() => {
    try {
      window.localStorage.setItem(PLAN_KEY, JSON.stringify(plan));
    } catch {
      /* ignore storage errors */
    }
  }, [plan]);

  const addWaypoint = useCallback((x: number, y: number, z = 1.2, note?: string) => {
    setPlan((prev) => ({
      ...prev,
      waypoints: [
        ...prev.waypoints,
        { id: Date.now() + prev.waypoints.length, x: Number(x.toFixed(2)), y: Number(y.toFixed(2)), z, note },
      ],
    }));
  }, []);

  const updateWaypoint = useCallback((id: number, patch: Partial<PlannedWaypointPin & { z: number; note?: string }>) => {
    setPlan((prev) => ({
      ...prev,
      waypoints: prev.waypoints.map((w) => (w.id === id ? { ...w, ...patch } : w)),
    }));
  }, []);

  const removeWaypoint = useCallback((id: number) => {
    setPlan((prev) => ({
      ...prev,
      waypoints: prev.waypoints.filter((w) => w.id !== id),
    }));
  }, []);

  const clearWaypoints = useCallback(() => {
    setPlan((prev) => ({ ...prev, waypoints: [] }));
  }, []);

  const setCustomOrigin = useCallback((origin: { x: number; y: number } | null) => {
    setPlan((prev) => ({
      ...prev,
      customOrigin: origin ? { x: Number(origin.x.toFixed(2)), y: Number(origin.y.toFixed(2)) } : null,
    }));
  }, []);

  const replacePlan = useCallback((next: LocalMissionPlan) => {
    setPlan(next);
  }, []);

  return {
    plan,
    addWaypoint,
    updateWaypoint,
    removeWaypoint,
    clearWaypoints,
    setCustomOrigin,
    replacePlan,
  };
}

const PRIOR_KEY = 'offgrid_prior_arena_v1';

/** The planned arena applied from the GPS-denied Plan view; kept on this computer only. */
export function usePriorArena() {
  const [priorArena, setPriorArena] = useState<ArenaPriorConfig | null>(() => {
    try { return loadStoredPrior(window.localStorage.getItem(PRIOR_KEY)); } catch { return null; }
  });
  const applyPrior = useCallback((next: ArenaPriorConfig | null) => {
    setPriorArena(next);
    try {
      if (next) window.localStorage.setItem(PRIOR_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(PRIOR_KEY);
    } catch { /* private mode: applied until the page closes */ }
  }, []);
  return { priorArena, applyPrior };
}
