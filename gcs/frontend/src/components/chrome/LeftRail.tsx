import { memo } from 'react';
import {
  Home, Pause, Play, PlaneLanding, PlaneTakeoff, Radio, ShieldAlert, Wifi,
} from 'lucide-react';
import type { DataSource, OperatingProfile } from '@/config/cockpitTypes';
import { holdButton, returnButton, type Diag } from '@/config/gpsDeniedStatus';
import type { OnboardAction } from '@/store';
import type { PendingConfirmation } from '@/components/shared';

interface LeftRailProps {
  profile: OperatingProfile;
  /** GPS-denied: what the mission tree offers right now, and whether the checklist is done. */
  diag: Diag | null;
  operatorReady: boolean;
  source: DataSource;
  canSwitchSource: boolean;
  onToggleSource: () => void;
  simState: string;
  simAvailable: boolean;
  hwConnected: boolean;
  armed: boolean;
  readyForTakeoff: boolean;
  show3D: boolean;
  onToggle3D: () => void;
  onOpenConnect: () => void;
  onRequestConfirm: (c: PendingConfirmation) => void;
  onSimControl: (action: 'start' | 'pause' | 'reset') => void;
  onHwCommand: (action: OnboardAction) => void;
  onNotice?: (msg: string) => void;
}

export const LeftRail = memo(function LeftRail({
  profile,
  diag,
  operatorReady,
  source,
  canSwitchSource,
  onToggleSource,
  simState,
  simAvailable,
  hwConnected,
  armed,
  readyForTakeoff,
  show3D: _show3D,
  onToggle3D: _onToggle3D,
  onOpenConnect,
  onRequestConfirm,
  onSimControl,
  onHwCommand,
  onNotice,
}: LeftRailProps) {
  const isHw = source === 'hardware';
  const denied = profile === 'gps_denied';
  const simRunning = simState === 'RUNNING' || simState === 'PAUSED' || simState === 'STARTING';
  const airborne = isHw ? armed : simState === 'RUNNING';

  const railBtn = (
    key: string,
    icon: React.ReactNode,
    label: string,
    onClick: () => void,
    opts?: { accent?: string; active?: boolean; disabled?: boolean; blocked?: string; title?: string }
  ) => {
    // `blocked`: looks disabled, but a click still says why.
    const color = opts?.disabled || opts?.blocked ? '#94A3B8' : opts?.accent ?? '#9EA4AA';
    return (
      <button
        key={key}
        type="button"
        onClick={opts?.blocked ? () => onNotice?.(opts.blocked!) : onClick}
        disabled={opts?.disabled}
        aria-disabled={opts?.blocked ? true : undefined}
        title={opts?.blocked ?? opts?.title ?? label}
        className="w-12 h-12 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-all border disabled:cursor-not-allowed disabled:opacity-45 aria-disabled:cursor-not-allowed aria-disabled:opacity-45 hover:bg-[#263240]"
        style={{
          background: opts?.active ? 'rgba(102, 252, 241, 0.10)' : '#1F2833',
          borderColor: opts?.active ? '#66FCF1' : '#2D3A47',
          color,
        }}
      >
        {icon}
        <span className="text-[8px] font-mono font-semibold tracking-wider uppercase leading-none">{label}</span>
      </button>
    );
  };

  const deniedButtons = () => {
    const hold = holdButton(hwConnected ? diag : null);
    const back = returnButton(hwConnected ? diag : null);
    const resume = hold.mode === 'resume';
    return (
      <>
        {railBtn(
          'hold',
          resume ? <Play size={18} /> : <Pause size={18} />,
          resume ? 'Resume' : 'Hold',
          () => {
            if (!resume) { onHwCommand('hold'); return; }     // stopping needs no slide
            onRequestConfirm({
              id: 'rail-resume',
              label: 'RESUME EXPLORATION',
              detail: hold.pending ? 'Cancels the hold and continues exploring' : 'The drone starts to move again on its own',
              wrap: true,
              severity: 'nav',
              onConfirm: () => onHwCommand('resume'),
            });
          },
          { accent: resume ? '#F59E0B' : '#66FCF1', active: resume, blocked: hold.ok ? undefined : hold.why, title: hold.why }
        )}
        {railBtn(
          'return',
          <Home size={18} />,
          'Return',
          () => onRequestConfirm({
            id: 'rail-return',
            label: 'RETURN TO PAD',
            detail: 'Ends exploration, flies back through the entry and lands on the pad',
            wrap: true,
            severity: 'caution',
            onConfirm: () => onHwCommand('return'),
          }),
          { accent: '#66FCF1', blocked: back.ok ? undefined : back.why, title: back.why }
        )}
        {railBtn(
          'abort',
          <ShieldAlert size={18} />,
          'Abort',
          () => onRequestConfirm({
            id: 'rail-abort',
            label: 'ABORT / LAND HERE',
            detail: 'Brakes and lands where the drone is now. It does not return to the pad.',
            wrap: true,
            severity: 'critical',
            onConfirm: () => onHwCommand('abort'),
          }),
          { accent: '#EF4444', disabled: !hwConnected, title: 'Abort: brake and land here. The drone will not return to the pad.' }
        )}
      </>
    );
  };

  return (
    <aside className="glass-panel rounded-xl p-1.5 flex flex-col items-center gap-1.5">
      {/* 1. Primary Flight Action: morphs Takeoff -> Land cleanly */}
      {!airborne
        ? railBtn(
            'takeoff',
            <PlaneTakeoff size={18} />,
            isHw ? 'Takeoff' : 'Start',
            () => {
              if (isHw) {
                if (!hwConnected) {
                  onOpenConnect();
                  return;
                }
                if (!readyForTakeoff) {
                  onNotice?.('Onboard commander reports preflight checks incomplete. Check Checks tab.');
                  return;
                }
                if (denied && !operatorReady) {
                  onNotice?.('Tick the operator checklist in the Checks tab first.');
                  return;
                }
                onRequestConfirm({
                  id: 'rail-takeoff',
                  label: 'CONFIRM TAKEOFF',
                  detail: 'Arms motors -> AUTO.TAKEOFF -> Autonomous mission tree',
                  severity: 'nav',
                  onConfirm: () => onHwCommand('takeoff'),
                });
              } else {
                if (!simAvailable) {
                  onNotice?.('Gazebo/PX4 SITL requires Ubuntu/Docker ROS runtime (python run.py gcs).');
                }
                onRequestConfirm({
                  id: 'rail-sim-start',
                  label: 'START SIMULATION STACK',
                  detail: 'Launches Gazebo + PX4 SITL + FAST-LIO2 + FUEL autonomous exploration',
                  severity: 'nav',
                  onConfirm: () => onSimControl('start'),
                });
              }
            },
            {
              accent: isHw ? (readyForTakeoff ? '#34D399' : '#66FCF1') : '#34D399',
              title: isHw ? 'Takeoff (triggers Slide-to-Confirm)' : 'Start Simulation Stack',
            }
          )
        : railBtn(
            'land',
            <PlaneLanding size={18} />,
            'Land',
            () => {
              onRequestConfirm({
                id: 'rail-land',
                label: 'CONFIRM LAND NOW',
                detail: 'Commands immediate PX4 AUTO.LAND in place',
                severity: 'caution',
                onConfirm: () => (isHw ? onHwCommand('land') : onSimControl('reset')),
              });
            },
            { accent: '#F59E0B', active: true, title: 'Land vehicle immediately' }
          )}

      {/* 2-3. GPS-denied: Hold / Resume, Return to pad, Abort */}
      {denied && deniedButtons()}

      {/* 2. Return to Origin / Reset */}
      {!denied && railBtn(
        'rto',
        <Home size={18} />,
        isHw ? 'Abort' : 'Reset',
        () => {
          onRequestConfirm({
            id: 'rail-rto',
            label: isHw ? 'ABORT / LAND HERE' : 'RESET SIMULATION',
            detail: isHw
              ? 'Lands where the drone is now. It does not return.'
              : 'Stops Gazebo, PX4 SITL, FAST-LIO2 and resets mission state',
            severity: 'caution',
            onConfirm: () => (isHw ? onHwCommand('abort') : onSimControl('reset')),
          });
        },
        {
          accent: '#9EA4AA',
          disabled: isHw ? !hwConnected : false,
          title: isHw ? 'Abort and land here (no return)' : 'Stop & reset simulation',
        }
      )}

      {/* 3. Pause / Hold */}
      {!denied && railBtn(
        'hold',
        simState === 'PAUSED' ? <Play size={18} /> : <Pause size={18} />,
        simState === 'PAUSED' ? 'Resume' : 'Hold',
        () => {
          if (!isHw) {
            if (!simRunning) {
              onNotice?.('Start the simulation before pausing physics.');
              return;
            }
            onSimControl('pause');
          } else {
            onNotice?.('Hold is not available from this screen and nothing was sent. Use the RC transmitter to hold position.');
          }
        },
        {
          active: simState === 'PAUSED',
          accent: simState === 'PAUSED' ? '#F59E0B' : '#9EA4AA',
          disabled: isHw && !hwConnected,
          title: isHw ? 'Hold is not available from this screen' : (simState === 'PAUSED' ? 'Resume Gazebo physics' : 'Pause Gazebo physics'),
        }
      )}

      {/* 4. Hardware Connect (only in hardware profiles) */}
      {isHw &&
        railBtn(
          'connect',
          <Wifi size={18} />,
          hwConnected ? 'Links' : 'Connect',
          onOpenConnect,
          {
            accent: hwConnected ? '#34D399' : '#66FCF1',
            active: !hwConnected,
            title: 'Open Wi-Fi ROS & Telemetry Radio Connection',
          }
        )}

      {/* 5. Sim / Hardware Source Toggle (only when disarmed/stopped) */}
      {canSwitchSource &&
        railBtn(
          'src',
          <Radio size={18} />,
          isHw ? 'To Sim' : 'To HW',
          onToggleSource,
          {
            accent: '#66FCF1',
            title: isHw ? 'Switch OffGrid GCS telemetry source to Simulation' : 'Switch OffGrid GCS telemetry source to Real Hardware',
          }
        )}
    </aside>
  );
});
