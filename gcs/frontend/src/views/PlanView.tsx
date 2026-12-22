import { memo } from 'react';
import { Sim3DView } from '@/components/maps/Sim3DView';
import { GpsDeniedPlanView } from '@/views/GpsDeniedPlanView';
import { GpsPlanView } from '@/views/GpsPlanView';
import { WaypointPanel, type WaypointPanelProps } from '@/views/WaypointPanel';
import type { ArenaPriorConfig } from '@/config/arenaPriorConfig';
import type { OperatingProfile } from '@/config/cockpitTypes';
import type { PendingConfirmation } from '@/components/shared';
import type { DroneState, OccupancyGrid, Survivor, TrajectoryPoint } from '@/types';

export interface PlanViewProps extends WaypointPanelProps {
  profile: OperatingProfile;
  map: OccupancyGrid | null;
  drone: DroneState;
  trajectory: TrajectoryPoint[];
  survivors: Survivor[];
  /** GPS-denied only: the planned arena shown in Fly and Analyze. */
  priorArena: ArenaPriorConfig | null;
  onApplyPrior: (next: ArenaPriorConfig | null) => void;
  onNotice?: (msg: string) => void;
  onRequestConfirm: (c: PendingConfirmation) => void;
}

/** Routes to the planner of the active profile. */
export const PlanView = memo(function PlanView(props: PlanViewProps) {
  const { profile, arena, map, drone, trajectory, survivors, plan } = props;

  if (profile === 'gps_enabled') {
    return <GpsPlanView drone={drone} />;
  }
  if (profile === 'gps_denied') {
    return <GpsDeniedPlanView {...props} />;
  }

  return (
    <div className="flex-1 flex overflow-hidden min-h-0" style={{ background: '#0B0C10' }}>
      <div className="flex-1 relative overflow-hidden border-r" style={{ borderColor: '#2D3A47' }}>
        <Sim3DView
          key={`plan-arena-${profile}`}
          mode="arena"
          drone={drone}
          map={map}
          trajectory={trajectory}
          arena={arena}
          survivors={survivors}
          plannedWaypoints={plan.waypoints}
          className="w-full h-full"
        />
      </div>
      <WaypointPanel
        arena={arena}
        plan={plan}
        onAddWaypoint={props.onAddWaypoint}
        onUpdateWaypoint={props.onUpdateWaypoint}
        onRemoveWaypoint={props.onRemoveWaypoint}
        onClearWaypoints={props.onClearWaypoints}
        onSetCustomOrigin={props.onSetCustomOrigin}
        onReplacePlan={props.onReplacePlan}
      />
    </div>
  );
});
