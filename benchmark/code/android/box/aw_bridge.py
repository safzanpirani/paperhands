"""Runs AndroidWorld's own tasks and checkers against any Android that adb reaches, without its emulator.

AndroidWorld (Apache-2.0) is imported from a checkout. It normally wants an emulator with a gRPC port and a
helper app; its tasks need only adb, plus a reading of the screen while an app is set up."""
import os, random, sys
import numpy as np

AW = os.path.expanduser("~/android_world")
sys.path.insert(0, AW)
from absl import logging
logging.set_verbosity(logging.ERROR)
import dm_env
from android_env.components import adb_call_parser, adb_controller, config_classes
from android_world.env import android_world_controller, device_constants, interface
from android_world.utils import datetime_utils

# The container shares its clock with the machine it runs on, so AndroidWorld's fixed date (October 2023) is not set.
datetime_utils.set_datetime = lambda *a, **k: None
datetime_utils.setup_datetime = lambda *a, **k: None

# Android removes folders of unknown apps from /data/data when it starts, and with them AndroidWorld's saved app states.
device_constants.SNAPSHOT_DATA = "/data/local/handbench/apps"


class AdbOnly:
    """The part of android_env's interface that AndroidWorld's tasks use."""

    def __init__(self, serial):
        cfg = config_classes.AdbControllerConfig(adb_path="/usr/bin/adb", device_name=serial)
        self._parser = adb_call_parser.AdbCallParser(adb_controller.AdbController(cfg))

    def execute_adb_call(self, call): return self._parser.parse(call)
    def _step(self): return dm_env.TimeStep(dm_env.StepType.MID, 0.0, 1.0, {"pixels": np.zeros((2, 2, 3), np.uint8)})
    def reset(self): return self._step()
    def step(self, action): return self._step()
    def close(self): pass


def env(serial="emulator-5554"):
    method = android_world_controller.A11yMethod.UIAUTOMATOR
    return interface.AsyncAndroidEnv(android_world_controller.AndroidWorldController(AdbOnly(serial), a11y_method=method))


def task(name, seed):
    from android_world import registry
    cls = registry.TaskRegistry().get_registry("android_world")[name]
    random.seed(seed); np.random.seed(seed)
    return cls(cls.generate_random_params())
