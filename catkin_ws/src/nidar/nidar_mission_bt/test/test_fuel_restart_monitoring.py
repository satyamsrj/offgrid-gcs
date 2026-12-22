#!/usr/bin/env python3
"""23 Dec 2026: the exploration checks (drift, dwell, stuck, plateau) and the breadcrumbs must run
again once a restarted FUEL has the vehicle back. RecoverFuel used to stay RUNNING after its
hand-back, so MonitorExploration never ran again in that flight."""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'src'))
sys.path.insert(0, os.path.dirname(__file__))

from py_trees.common import Status                                          # noqa: E402
from test_operator_commands import OpSim                                    # noqa: E402


def status(s, name):
    return [n for n in s.tree.root.iterate() if n.name == name][0].status


class TestMonitoringAfterFuelRestart(unittest.TestCase):
    def fly(self, s, dx, seconds=8.0):
        """FUEL flies the vehicle dx along x."""
        x, y, z = s.pose
        n = 16
        for k in range(1, n + 1):
            s.run_s(seconds / n, pose=(x + dx * k / n, y, z))

    def restart(self, s):
        """FUEL dies, comes back and is re-triggered."""
        n = s.ctx.fuel_restarts
        self.assertTrue(s.run_s(60.0, fuel=False, stop=lambda: s.ctx.fuel_recovering))
        s.age = 1.0                     # a new exploration_node: map age starts again
        self.assertTrue(s.run_s(60.0, stop=lambda: not s.ctx.fuel_recovering))
        self.assertEqual(s.ctx.fuel_restarts, n + 1)
        self.assertIsNone(s.ctx.return_reason)

    def restarted(self, **kw):
        s = OpSim(**kw)
        self.fly(s, 4.0)
        self.restart(s)
        return s

    def test_monitor_takes_over_and_fuel_keeps_the_lease(self):
        s = self.restarted()
        n = len(s.out.cmds)
        s.run_s(1.0)
        self.assertEqual(status(s, 'MonitorExploration'), Status.RUNNING)
        self.assertNotEqual(status(s, 'RecoverFuel'), Status.RUNNING)
        self.assertEqual((s.ctx.phase, s.owner()), ('EXPLORATION', 'planner'))
        self.assertEqual(len(s.out.cmds), n, 'FUEL flies: the tree commands nothing')
        self.assertEqual(s.ctx.fuel_restarts, 1)

    def test_breadcrumbs_continue(self):
        s = self.restarted()
        n = len(s.ctx.crumbs.history)
        self.fly(s, 3.0)
        self.assertGreater(len(s.ctx.crumbs.history), n)
        self.assertLessEqual(abs(s.ctx.crumbs.history[-1][0] - s.pose[0]), s.ctx.crumbs.spacing)

    def test_dwell_counts_from_the_hand_back(self):
        s = OpSim()
        self.fly(s, 4.0)
        s.run_s(s.p.dwell_s - 15.0)     # in place before FUEL dies: this time must not count
        self.restart(s)
        s.run_s(s.p.dwell_s - 2.0)
        self.assertEqual(s.ctx.dwell_trips, 0, 'time held during the restart counted as a dwell')
        s.run_s(4.0)
        self.assertEqual(s.ctx.dwell_trips, 1)

    def test_drift_alarm_reacts(self):
        s = self.restarted()
        s.run_s(1.0)
        self.assertEqual(s.ctx.slip_trips, 0)
        s.c.lio_slipped = lambda: True
        s.run_s(0.2)
        self.assertEqual(s.ctx.slip_trips, 1)
        self.assertEqual((s.ctx.relocalising, s.owner()), (True, 'mission'))

    def test_stuck_starts_a_back_off(self):
        s = self.restarted()
        self.fly(s, 3.0)
        s.c.on_fuel_stuck(s.t, True)
        s.run_s(s.p.unstick_after_s + 0.5)
        self.assertEqual((s.ctx.unsticks, s.owner()), (1, 'mission'))

    def test_stuck_flag_of_the_dead_fuel_counts_from_the_hand_back(self):
        s = OpSim()
        self.fly(s, 4.0)
        s.c.on_fuel_stuck(s.t, True)    # FUEL dies with the flag set and nothing clears it
        s.ctx.unsticks = s.p.unstick_max
        self.assertTrue(s.run_s(60.0, fuel=False, stop=lambda: s.ctx.fuel_recovering))
        s.ctx.unsticks = 0
        s.age = 1.0
        self.assertTrue(s.run_s(60.0, stop=lambda: not s.ctx.fuel_recovering))
        s.run_s(s.p.unstick_after_s - 0.5)
        self.assertEqual(s.ctx.unsticks, 0)
        s.run_s(1.0)
        self.assertEqual(s.ctx.unsticks, 1)

    def test_plateau_is_fed_with_a_fresh_window(self):
        s = OpSim()
        s.run_s(20.0)
        old = s.ctx.plateau.hist[0][0]
        self.restart(s)
        s.run_s(10.0)
        self.assertGreater(s.ctx.plateau.hist[0][0], old)
        self.assertGreater(s.ctx.plateau.hist[-1][0], s.t - 3.0)

    def test_a_second_restart_works_when_allowed(self):
        s = OpSim()
        s.p.fuel_restart_max = 2
        self.fly(s, 4.0)
        self.restart(s)
        self.fly(s, 2.0)
        self.restart(s)
        s.run_s(1.0)
        self.assertEqual(status(s, 'MonitorExploration'), Status.RUNNING)

    def test_death_right_after_the_hand_back_returns_home(self):
        s = self.restarted()
        s.run_s(s.p.fuel_silence_s + 3.0, fuel=False)
        self.assertTrue(s.ctx.return_reason.startswith('FUEL lost again'), s.ctx.return_reason)


if __name__ == '__main__':
    unittest.main()
