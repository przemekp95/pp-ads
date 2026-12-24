"""Check the rate gates offline. No real cluster or traffic is needed."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).parent
ACCEPTED = ("1", "64", "65", "80", "128", "257", "500")
REJECTED = ("0", "63", "501", "80.5", "080", "-1", "9999999999999999999999")


class StepBounds(unittest.TestCase):
    def test_explicit_rate_is_validated_before_cluster_access(self):
        for rate in ACCEPTED + REJECTED:
            with self.subTest(rate=rate):
                result = subprocess.run(
                    ["/bin/bash", "kube-steps.sh", "unused", rate],
                    cwd=ROOT, env={"PATH": "/nonexistent", "LC_ALL": "C"},
                    capture_output=True, text=True, timeout=3)
                self.assertEqual("hostname" in result.stderr, rate in ACCEPTED)

    @unittest.skipUnless(shutil.which("k6"), "requires local k6 inspect")
    def test_k6_profile_matches_shell(self):
        inspect = subprocess.check_output(
            ["k6", "inspect", "-e", "PP_WINDOW=10s", "-e", "PP_RATE=256",
             "-e", "PP_VUS=64", "steps.js"],
            cwd=ROOT, env={"PATH": os.environ["PATH"]}, timeout=5)
        self.assertEqual(json.loads(inspect)["scenarios"]["pairs"]["preAllocatedVUs"], 64)
        for rate in ACCEPTED + REJECTED:
            with self.subTest(rate=rate):
                result = subprocess.run(
                    ["k6", "inspect", "-e", "PP_WINDOW=10s", "-e", f"PP_RATE={rate}", "steps.js"],
                    cwd=ROOT, env={"PATH": os.environ["PATH"]},
                    capture_output=True, text=True, timeout=5)
                if rate in ACCEPTED:
                    self.assertEqual(result.returncode, 0, result.stderr)
                    options = json.loads(result.stdout)["scenarios"]["pairs"]
                    self.assertEqual(options["duration"], "30s")
                    self.assertEqual(options["rate"], int(rate))
                    self.assertEqual(options["preAllocatedVUs"], 24)
                else:
                    self.assertIn("Unsupported step", result.stderr)
