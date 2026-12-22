#!/usr/bin/env python3
"""mission_bt.operator_commands (operator HOLD / RESUME / RETURN) in apply_mission_config.validate.
  python3 catkin_ws/src/nidar/nidar_config/test/test_operator_commands_validation.py"""
import copy
import os
import sys
import unittest

import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'scripts'))
import apply_mission_config as amc  # noqa: E402

with open(os.path.join(HERE, '..', 'config', 'mission_config.yaml'), encoding='utf-8') as f:
    CFG = yaml.safe_load(f)['nidar']


def errs(**over):
    cfg = copy.deepcopy(CFG)
    cfg['mission_bt']['operator_commands'].update(over)
    return [e for e in amc.validate(cfg)[0] if 'operator_commands' in e]


class OperatorCommandsValidation(unittest.TestCase):
    def test_shipped_values_are_off_and_valid(self):
        oc = CFG['mission_bt']['operator_commands']
        self.assertEqual((oc['enabled'], oc['on_timeout']), (False, 'return'))
        self.assertEqual(errs(), [])

    def test_a_config_without_the_block_is_valid(self):
        cfg = copy.deepcopy(CFG)
        del cfg['mission_bt']['operator_commands']
        self.assertEqual([e for e in amc.validate(cfg)[0] if 'operator_commands' in e], [])

    def test_limits(self):
        for ok in (5, 60.0, 300):
            self.assertEqual(errs(max_hold_s=ok), [])
        for bad in (0, 4.9, 301, -1, None, True, '60', float('nan')):
            self.assertTrue(errs(max_hold_s=bad), bad)

    def test_words(self):
        self.assertEqual(errs(on_timeout='resume', enabled=True), [])
        for bad in ('land', '', None):
            self.assertTrue(errs(on_timeout=bad), bad)
        self.assertTrue(errs(enabled='yes please'))


if __name__ == '__main__':
    unittest.main()
