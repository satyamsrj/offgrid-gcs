import { operatorChecksDone, StatusBanner, type OperatorChecks } from '@/components/chrome/GpsDeniedStatus';
import { SlideToConfirm } from '@/components/shared';
import { useTelemetryRecorder } from '@/hooks/useTelemetryRecorder';
import type { OnboardAction } from '@/store';
import { useCallback, useEffect, useState } from 'react';
import {
  useSimulationStore,
  useHardwareStore,
} from '@/store';
import { useSimulationBackend, SIM_API_BASE } from '@/hooks/useSimulationBackend';
import { useHardwareBackend } from '@/hooks/useHardwareBackend';
import { useAirMouse } from '@/hooks/useAirMouse';
import { SimulationProvider } from '@/providers/SimulationProvider';
import { ConnectDroneModal } from '@/components/modals/ConnectDroneModal';
import { AirMouseOverlay } from '@/components/airmouse/AirMouseOverlay';
import { TopBar } from '@/components/chrome/TopBar';
import { FlyView } from '@/views/FlyView';
import { PlanView } from '@/views/PlanView';
import { SetupView } from '@/views/SetupView';
import { ParamsView } from '@/views/ParamsView';
import { AnalyzeView } from '@/views/AnalyzeView';
import { SettingsView } from '@/views/SettingsView';
import {
  useMissionPlan,
  usePriorArena,
  type CockpitView,
  type DataSource,
  type OperatingProfile,
} from '@/config/cockpitTypes';
import type { PendingConfirmation } from '@/components/shared';

const simProvider = new SimulationProvider(SIM_API_BASE);

function SimBackendMount() {
  useSimulationBackend();
  return null;
}

function HwBackendMount() {
  useHardwareBackend();
  return null;
}

export interface CockpitProps {
  initialSource?: DataSource;
}

export default function Cockpit({ initialSource }: CockpitProps) {
  const [profile, setProfile] = useState<OperatingProfile>(() => {
    try {
      const saved = window.localStorage.getItem('offgrid_gcs_profile_v1');
      if (saved === 'gps_denied' || saved === 'gps_enabled' || saved === 'simulation') return saved;
    } catch {
      /* ignore */
    }
    return initialSource === 'simulation' ? 'simulation' : 'gps_denied';
  });
  const source: DataSource = profile === 'simulation' ? 'simulation' : 'hardware';

  useEffect(() => {
    try {
      window.localStorage.setItem('offgrid_gcs_profile_v1', profile);
    } catch {
      /* ignore */
    }
  }, [profile]);

  const [view, setView] = useState<CockpitView>('fly');
  const [simAvailable, setSimAvailable] = useState(true);
  const [logsOpen, setLogsOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmation | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const airMouse = useAirMouse(false);
  const {
    plan,
    addWaypoint,
    updateWaypoint,
    removeWaypoint,
    clearWaypoints,
    setCustomOrigin,
    replacePlan,
  } = useMissionPlan();

  useEffect(() => {
    if (initialSource === 'simulation') setProfile('simulation');
    else if (initialSource === 'hardware') setProfile((p) => (p === 'simulation' ? 'gps_denied' : p));
  }, [initialSource]);

  useEffect(() => {
    fetch(`${SIM_API_BASE}/api/system/status`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d && typeof d.sim_available === 'boolean') {
          setSimAvailable(d.sim_available);
        }
      })
      .catch(() => {});
  }, [initialSource]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Simulation store selectors
  const simDrone        = useSimulationStore((s) => s.drone);
  const simMissionState = useSimulationStore((s) => s.missionState);
  const simPhases       = useSimulationStore((s) => s.missionPhases);
  const simTimer        = useSimulationStore((s) => s.missionTimer);
  const simAutonomy     = useSimulationStore((s) => s.autonomy);
  const simSurvivors    = useSimulationStore((s) => s.survivors);
  const simHealth       = useSimulationStore((s) => s.health);
  const simEvents       = useSimulationStore((s) => s.events);
  const simMap          = useSimulationStore((s) => s.map);
  const simTraj         = useSimulationStore((s) => s.trajectory);
  const simArena        = useSimulationStore((s) => s.arena);
  const simClearance    = useSimulationStore((s) => s.clearance);
  const simClearanceMin = useSimulationStore((s) => s.clearanceMin);
  const simNextWp       = useSimulationStore((s) => s.nextWaypoint);
  const simConfig       = useSimulationStore((s) => s.simConfig);
  const simClearTraj    = useSimulationStore((s) => s.clearTrajectory);

  // Hardware store selectors
  const hwDrone         = useHardwareStore((s) => s.drone);
  const hwMissionState  = useHardwareStore((s) => s.missionState);
  const hwPhases        = useHardwareStore((s) => s.missionPhases);
  const hwTimer         = useHardwareStore((s) => s.missionTimer);
  const hwAutonomy      = useHardwareStore((s) => s.autonomy);
  const hwSurvivors     = useHardwareStore((s) => s.survivors);
  const hwHealth        = useHardwareStore((s) => s.health);
  const hwEvents        = useHardwareStore((s) => s.events);
  const hwMap           = useHardwareStore((s) => s.map);
  const hwTraj          = useHardwareStore((s) => s.trajectory);
  const hwArena         = useHardwareStore((s) => s.arena);
  const hwClearance     = useHardwareStore((s) => s.clearance);
  const hwClearanceMin  = useHardwareStore((s) => s.clearanceMin);
  const hwState         = useHardwareStore((s) => s.hwConnectionState);
  const hwLinks         = useHardwareStore((s) => s.links);
  const hwArmed         = useHardwareStore((s) => s.armed);
  const hwOnboard       = useHardwareStore((s) => s.onboard);
  const hwDiag          = useHardwareStore((s) => s.diag);
  const isConnectOpen   = useHardwareStore((s) => s.isConnectModalOpen);
  const setConnectOpen  = useHardwareStore((s) => s.setConnectModalOpen);
  const hwSendCommand   = useHardwareStore((s) => s.sendCommand);
  const hwDisconnect    = useHardwareStore((s) => s.disconnectDrone);
  const hwClearTraj     = useHardwareStore((s) => s.clearTrajectory);

  const denied = profile === 'gps_denied';
  const { priorArena, applyPrior } = usePriorArena();
  const recorder = useTelemetryRecorder(denied);

  // Ticked by hand before each takeoff: cleared when the drone arms, so the next flight starts empty.
  const [operatorChecks, setOperatorChecks] = useState<OperatorChecks>({});
  useEffect(() => { if (hwArmed) setOperatorChecks({}); }, [hwArmed]);

  const isHw = source === 'hardware';
  const drone        = isHw ? hwDrone : simDrone;
  const missionState = isHw ? hwMissionState : simMissionState;
  const phases       = isHw ? hwPhases : simPhases;
  const timer        = isHw ? hwTimer : simTimer;
  const autonomy     = isHw ? hwAutonomy : simAutonomy;
  const survivors    = isHw ? hwSurvivors : simSurvivors;
  const health       = isHw ? hwHealth : simHealth;
  const events       = isHw ? hwEvents : simEvents;
  const map          = isHw ? hwMap : simMap;
  const trajectory   = isHw ? hwTraj : simTraj;
  const arena        = isHw ? hwArena : simArena;
  const clearance    = isHw ? hwClearance : simClearance;
  const clearanceMin = isHw ? hwClearanceMin : simClearanceMin;
  const nextWaypoint = isHw ? null : simNextWp;
  const clearTrail   = isHw ? hwClearTraj : simClearTraj;

  const canSwitchSource = isHw ? !hwArmed : simConfig.state === 'STOPPED';

  const handleSimControl = useCallback(
    (action: 'start' | 'pause' | 'reset') => {
      if (action === 'start') {
        void simProvider.sendSimControl('start', { scenario: simConfig.scenario });
      } else {
        void simProvider.sendSimControl(action);
      }
    },
    [simConfig.scenario]
  );

  const handleHwCommand = useCallback(
    (action: OnboardAction) => {
      if (!denied) { void hwSendCommand(action); return; }
      if (action === 'takeoff' && !operatorChecksDone(operatorChecks)) {
        showNotice('Takeoff was not sent: tick the operator checklist in the Checks tab first.');
        return;
      }
      const name = action === 'return' ? 'RETURN TO PAD' : action.toUpperCase();
      showNotice(`${name} sent, waiting for the drone's answer...`);
      void hwSendCommand(action).then((r) => showNotice(`${name} ${r.ok ? 'accepted' : 'REFUSED'}: ${r.detail}`));
    },
    [denied, hwSendCommand, operatorChecks, showNotice]
  );

  const cancelConfirm = useCallback(() => setPendingConfirm(null), []);

  const handleEmergencyStop = useCallback(() => {
    if (denied) {
      handleHwCommand('abort');
    } else if (isHw) {
      void hwSendCommand('abort');
      showNotice('EMERGENCY ABORT SENT TO ONBOARD COMMANDER / PX4 AUTO.LAND');
    } else {
      void simProvider.triggerAbort();
      showNotice('SIMULATION EMERGENCY ABORT / AUTO.LAND TRIGGERED');
    }
  }, [denied, handleHwCommand, isHw, hwSendCommand, showNotice]);

  return (
    <div
      className="flex flex-col h-screen w-screen overflow-hidden"
      style={{ background: '#0B0C10', color: '#C5C6C7', fontFamily: 'IBM Plex Sans, sans-serif' }}
    >
      {source === 'simulation' ? <SimBackendMount /> : <HwBackendMount />}

      <TopBar
        profile={profile}
        diag={hwDiag}
        onLand={() => handleHwCommand('land')}
        view={view}
        onChangeView={setView}
        source={source}
        drone={drone}
        health={health}
        missionState={missionState}
        clearance={clearance}
        clearanceMin={clearanceMin}
        events={events}
        simState={simConfig.state}
        simAvailable={simAvailable}
        hwState={hwState}
        links={hwLinks}
        armed={hwArmed}
        onboard={hwOnboard}
        logsOpen={logsOpen}
        onToggleLogs={() => setLogsOpen((v) => !v)}
        onRequestConfirm={setPendingConfirm}
        onEmergencyStop={handleEmergencyStop}
        onOpenConnect={() => setConnectOpen(true)}
        onDisconnectHw={() => void hwDisconnect()}
        onSimControl={handleSimControl}
        onNotice={showNotice}
      />

      {denied && <StatusBanner diag={hwState === 'CONNECTED' ? hwDiag : null} />}

      {view === 'fly' && (
        <FlyView
          key={`fly-${profile}`}
          profile={profile}
          source={source}
          canSwitchSource={canSwitchSource}
          onToggleSource={() => {
            if (!canSwitchSource) {
              showNotice('Stop vehicle/simulation before switching operating profile.');
              return;
            }
            setProfile((p) => (p === 'simulation' ? 'gps_denied' : 'simulation'));
          }}
          drone={drone}
          map={map}
          trajectory={trajectory}
          survivors={survivors}
          arena={arena}
          nextWaypoint={nextWaypoint}
          missionState={missionState}
          missionPhases={phases}
          missionTimer={timer}
          autonomy={autonomy}
          health={health}
          clearance={clearance}
          clearanceMin={clearanceMin}
          events={events}
          simState={simConfig.state}
          simAvailable={simAvailable}
          hwConnected={hwState === 'CONNECTED'}
          armed={hwArmed}
          onboard={hwOnboard}
          plan={plan}
          onAddWaypoint={addWaypoint}
          onSetCustomOrigin={setCustomOrigin}
          onClearTrail={clearTrail}
          onOpenConnect={() => setConnectOpen(true)}
          pendingConfirm={pendingConfirm}
          onRequestConfirm={setPendingConfirm}
          onCancelConfirm={cancelConfirm}
          onSimControl={handleSimControl}
          onHwCommand={handleHwCommand}
          diag={hwDiag}
          priorArena={priorArena}
          operatorChecks={operatorChecks}
          onOperatorChecks={setOperatorChecks}
          logsOpen={logsOpen}
          onToggleLogs={() => setLogsOpen((v) => !v)}
          notice={notice}
          onNotice={showNotice}
          airMouse={airMouse}
        />
      )}

      {view === 'plan' && (
        <PlanView
          key={`plan-${profile}`}
          profile={profile}
          arena={arena}
          map={map}
          drone={drone}
          trajectory={trajectory}
          survivors={survivors}
          plan={plan}
          onAddWaypoint={addWaypoint}
          onUpdateWaypoint={updateWaypoint}
          onRemoveWaypoint={removeWaypoint}
          onClearWaypoints={clearWaypoints}
          onSetCustomOrigin={setCustomOrigin}
          onReplacePlan={replacePlan}
          priorArena={priorArena}
          onApplyPrior={applyPrior}
          onNotice={showNotice}
          onRequestConfirm={setPendingConfirm}
        />
      )}

      {view === 'setup' && (
        <SetupView
          key={`setup-${profile}`}
          profile={profile}
          drone={drone}
          hwConnected={hwState === 'CONNECTED'}
          armed={hwArmed}
          links={hwLinks}
          onOpenConnect={() => setConnectOpen(true)}
          onOpenParams={() => setView('params')}
          onNotice={showNotice}
        />
      )}

      {view === 'params' && (
        <ParamsView key={`params-${profile}`} profile={profile} onNotice={showNotice} />
      )}

      {view === 'analyze' && (
        <AnalyzeView
          key={`analyze-${profile}`}
          profile={profile}
          drone={drone}
          clearance={clearance}
          health={health}
          events={events}
          map={map}
          trajectory={trajectory}
          survivors={survivors}
          arena={arena}
          priorArena={priorArena}
          missionState={missionState}
          onboard={hwOnboard}
          armed={hwArmed}
          diag={hwDiag}
          linked={hwState === 'CONNECTED'}
          recorder={recorder}
        />
      )}

      {view === 'settings' && (
        <SettingsView
          key={`settings-${profile}`}
          profile={profile}
          canSwitchSource={canSwitchSource}
          onChangeProfile={(next) => {
            setProfile(next);
            setPendingConfirm(null);
            showNotice(`Loaded ${next.replace('_', '-').toUpperCase()} stack & parameters.`);
          }}
          links={hwLinks}
          onOpenConnectModal={() => setConnectOpen(true)}
        />
      )}

      {/* The Fly view has its own slide control. */}
      {denied && view !== 'fly' && (
        <div className="fixed bottom-14 left-1/2 -translate-x-1/2 z-50">
          <SlideToConfirm action={pendingConfirm} onCancel={cancelConfirm} />
        </div>
      )}

      {view !== 'fly' && notice && (
        <div
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg border text-[11px] font-mono font-semibold shadow-sm"
          style={{ background: '#1F2833', borderColor: '#66FCF1', color: '#C5C6C7' }}
        >
          {notice}
        </div>
      )}

      <ConnectDroneModal isOpen={isConnectOpen} onClose={() => setConnectOpen(false)} />

      <AirMouseOverlay
        isActive={airMouse.isActive}
        subscribeCursor={airMouse.subscribeCursor}
      />
    </div>
  );
}
