#!/usr/bin/env python3
"""23 Dec 2026: operator HOLD / RESUME / RETURN (behaviours.OperatorCommands).

Hold never outranks abort, safety, the clock reserve, FUEL recovery or the pilot; with the switch
off the tree refuses every operator command."""
import math
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'src'))
sys.path.insert(0, HERE)

from nidar_mission_bt import params                                         # noqa: E402
from nidar_mission_bt.logic import command_owner                            # noqa: E402
from test_active import CFG, Sim                                            # noqa: E402


class OpSim(Sim):
    """In EXPLORATION with FUEL publishing coverage every 2 s."""

    def __init__(self, enabled=True, max_hold_s=60.0, on_timeout='return'):
        super(OpSim, self).__init__()
        self.p.operator_commands.update(enabled=enabled, max_hold_s=max_hold_s,
                                        on_timeout=on_timeout)
        self.pct, self.age = 50.0, 100.0
        self.step(3)
        self.c.on_state(self.t, True, 'OFFBOARD')
        for k in range(15):
            self.step(pose=(0.0, 0.0, 0.1 * (k + 1)))
        self.step(5, pose=(0.0, 0.0, 1.5))
        self.out.subs = 1
        self.follow(400)
        self.run_s(2.0)
        assert self.ctx.phase == 'EXPLORATION', self.ctx.phase

    def run_s(self, seconds, pose=None, fuel=True, stop=None):
        for _ in range(int(round(seconds / self.ctx.dt))):
            if fuel and self.t - getattr(self, 'cov_t', -9.0) >= 2.0:
                self.cov_t = self.t
                self.age += 2.0
                data = [0.0] * 11
                data[7], data[10] = self.pct, self.age
                self.c.on_coverage(self.t, data)
            self.step(pose=pose)
            if stop is not None and stop():
                return True
        return False

    def ask(self, what):
        return self.ctx.op.request(what)

    def owner(self):
        x = self.ctx
        return command_owner(x.phase, x.fuel_recovering, x.relocalising, x.unsticking, x.sweeping,
                             x.op_holding)

    def state(self):
        return self.ctx.op.status()['state']


class TestSwitch(unittest.TestCase):
    def test_default_off_and_refused(self):
        self.assertFalse(params.load(lambda k, d: CFG.get(k, d)).operator_commands['enabled'])
        s = OpSim(enabled=False)
        for w in ('hold', 'resume', 'return'):
            ok, why = s.ask(w)
            self.assertFalse(ok)
            self.assertIn('switched off', why)
        n = len(s.out.cmds)
        s.run_s(2.0)
        self.assertEqual(len(s.out.cmds), n)
        self.assertEqual(s.owner(), 'planner')

    def test_parameters(self):
        def load(oc, env=''):
            d = dict(CFG)
            d['~operator_commands'] = env
            d['/nidar/mission_bt'] = {'operator_commands': oc}
            return params.load(lambda k, dflt: d.get(k, dflt)).operator_commands
        self.assertTrue(load({}, '1')['enabled'])
        self.assertFalse(load({'enabled': True}, '0')['enabled'])
        self.assertTrue(load({'enabled': True})['enabled'])
        self.assertFalse(load('junk')['enabled'])
        self.assertEqual(load({'max_hold_s': 9999})['max_hold_s'], 300.0)
        self.assertEqual(load({'max_hold_s': 0})['max_hold_s'], 5.0)
        self.assertEqual(load({'on_timeout': 'nonsense'})['on_timeout'], 'return')


class TestHold(unittest.TestCase):
    def test_hold_confirms_then_resumes(self):
        s = OpSim()
        self.assertEqual(s.owner(), 'planner')
        here = s.pose
        self.assertTrue(s.ask('hold')[0])
        self.assertNotEqual(s.state(), 'HOLDING', 'not claimed before the tree does it')
        s.run_s(30.0)
        self.assertEqual((s.state(), s.owner(), s.ctx.phase), ('HOLDING', 'mission', 'EXPLORATION'))
        cmds = [c for _, c in s.out.cmds[-500:]]
        self.assertTrue(all(math.hypot(c['x'] - here[0], c['y'] - here[1]) < 1e-6 and
                            abs(c['z'] - here[2]) < 1e-6 for c in cmds))
        trig = s.out.would.count('fuel_trigger')
        self.assertTrue(s.ask('resume')[0])
        s.run_s(0.2)
        n = len(s.out.cmds)
        s.run_s(5.0)
        self.assertEqual((s.state(), s.owner()), ('IDLE', 'planner'))
        self.assertEqual(len(s.out.cmds), n, 'FUEL has the vehicle again')
        self.assertEqual(s.out.would.count('fuel_trigger'), trig + 1)
        self.assertIn('revive_retired', s.out.would)
        self.assertIsNone(s.ctx.return_reason)

    def test_double_press_and_resume_without_hold(self):
        s = OpSim()
        self.assertEqual(s.ask('resume'), (False, 'not holding'))
        s.ask('hold')
        s.run_s(3.0)
        self.assertEqual(s.ask('hold'), (True, 'already holding'))
        s.run_s(1.0)
        self.assertAlmostEqual(s.ctx.op.status()['held_s'], 4.0, delta=0.2)

    def test_hold_refused_outside_exploration(self):
        s = Sim()
        s.p.operator_commands['enabled'] = True
        self.assertFalse(s.ctx.op.request('hold')[0])
        s.c.on_state(s.t, True, 'OFFBOARD')
        s.step(3)
        for w in ('hold', 'return'):
            ok, why = s.ctx.op.request(w)
            self.assertFalse(ok)
            self.assertIn('only available while exploring', why)

    def test_no_dwell_while_held(self):
        s = OpSim(max_hold_s=300.0)
        s.ask('hold')
        s.run_s(s.p.dwell_s + 20.0)
        self.assertEqual(s.ctx.dwell_trips, 0)
        self.assertEqual(s.state(), 'HOLDING')

    def test_fuel_completed_during_hold_waits_for_resume(self):
        s = OpSim()
        s.ask('hold')
        s.run_s(5.0)
        s.pct = 99.0
        s.c.on_completed(s.t, True)
        s.run_s(5.0)
        self.assertIsNone(s.ctx.return_reason)
        s.ask('resume')
        s.run_s(1.0)
        self.assertIsNone(s.ctx.return_reason)
        s.run_s(s.p.complete_rearm_cooldown_s + 1.0)
        s.c.on_completed(s.t, True)
        s.run_s(1.0)
        self.assertEqual(s.ctx.return_reason, 'FUEL completed')

    def test_time_limit_returns_or_resumes(self):
        s = OpSim(max_hold_s=10.0)
        s.ask('hold')
        s.run_s(9.0)
        self.assertEqual(s.state(), 'HOLDING')
        s.run_s(2.0)
        self.assertEqual(s.ctx.return_reason, 'operator hold limit reached')
        s = OpSim(max_hold_s=10.0, on_timeout='resume')
        s.ask('hold')
        s.run_s(11.0)
        self.assertIsNone(s.ctx.return_reason)
        self.assertEqual((s.state(), s.owner()), ('IDLE', 'planner'))


class TestPriority(unittest.TestCase):
    def held(self, **kw):
        s = OpSim(**kw)
        s.ask('hold')
        s.run_s(3.0)
        self.assertEqual(s.state(), 'HOLDING')
        return s

    def test_abort_wins(self):
        s = self.held()
        s.c.on_abort(s.t, True)
        s.run_s(0.2)
        self.assertEqual(s.ctx.safety_reason, 'operator abort')
        self.assertNotEqual(s.state(), 'HOLDING')
        self.assertFalse(s.ask('hold')[0])
        self.assertFalse(s.ask('return')[0])

    def test_clock_reserve_wins(self):
        s = self.held(max_hold_s=300.0)
        s.c.mission_s = lambda: s.p.clock_limit_s - s.p.clock_return_margin_s + 1.0
        s.run_s(0.2)
        self.assertEqual(s.ctx.return_reason, 'mission clock reserve')

    def test_pilot_wins(self):
        s = self.held()
        s.c.pilot_latched = True
        s.c.update_pilot = lambda *a: None
        n = len(s.out.cmds)
        s.run_s(1.0)
        self.assertEqual(s.state(), 'IDLE')
        self.assertEqual(len(s.out.cmds), n, 'no setpoint against the pilot')
        self.assertIn('pilot', s.ask('hold')[1])

    def test_fuel_restart_during_hold_does_not_resume(self):
        s = self.held(max_hold_s=300.0)
        self.assertTrue(s.run_s(60.0, fuel=False, stop=lambda: s.ctx.fuel_recovering))
        self.assertEqual((s.state(), s.owner()), ('HOLD_PENDING', 'mission'))
        s.age = 1.0                     # a new exploration_node: map age starts again
        self.assertTrue(s.run_s(60.0, stop=lambda: not s.ctx.fuel_recovering))
        self.assertIsNone(s.ctx.return_reason)
        s.run_s(5.0)
        self.assertEqual((s.state(), s.owner()), ('HOLDING', 'mission'))


class TestReturn(unittest.TestCase):
    def test_return_while_exploring(self):
        s = OpSim()
        self.assertTrue(s.ask('return')[0])
        s.run_s(0.2)
        self.assertEqual(s.ctx.return_reason, 'operator return')
        self.assertIsNone(s.ctx.safety_reason)
        self.assertEqual(s.out.would.count('stop_exploration'), 1)
        s.c.on_completed(s.t, True)
        s.follow(100)
        self.assertNotEqual(s.ctx.phase, 'EXPLORATION')
        self.assertIn('already returning', s.ask('return')[1])
        self.assertIn('already returning', s.ask('hold')[1])

    def test_return_out_of_a_hold_stays_put_until_fuel_stops(self):
        s = OpSim()
        here = s.pose
        s.ask('hold')
        s.run_s(3.0)
        s.ask('return')
        s.run_s(1.0)
        self.assertEqual((s.ctx.phase, s.owner()), ('EXPLORATION', 'mission'))
        c = s.out.cmds[-1][1]
        self.assertLess(math.hypot(c['x'] - here[0], c['y'] - here[1]), 1e-6)
        s.c.on_completed(s.t, True)
        s.run_s(1.0)
        self.assertFalse(s.ctx.op_holding)
        self.assertNotEqual(s.ctx.phase, 'EXPLORATION')

    def test_return_with_fuel_lost(self):
        s = OpSim()
        self.assertTrue(s.run_s(60.0, fuel=False, stop=lambda: s.ctx.fuel_recovering))
        self.assertTrue(s.ask('return')[0])
        s.run_s(0.5, fuel=False)
        self.assertEqual(s.ctx.return_reason, 'operator return')
        self.assertFalse(s.ctx.handover_needed)

    def test_return_refused_with_pilot(self):
        s = OpSim()
        s.c.pilot_latched = True
        self.assertFalse(s.ask('return')[0])


if __name__ == '__main__':
    unittest.main()
