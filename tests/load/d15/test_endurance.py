import unittest

from endurance import assess, distribution


class Acceptance(unittest.TestCase):
    def test_outliers_do_not_vanish(self):
        self.assertEqual(distribution([4] * 98 + [150, 500])["p99"], 150)
        self.assertEqual(distribution([4] * 98 + [150, 500])["max"], 500)

    def test_only_completed_profile_accepted(self):
        good = {
            "duration": 7200,
            "pairs": 28800,
            "failures": 0,
            "dropped": 0,
            "latency": distribution([10, 14]),
            "http": 86400,
        }
        self.assertEqual(assess(**good), [])
        for change in (
            {"duration": 500},
            {"pairs": 0},
            {"failures": 1},
            {"dropped": 1},
            {"http": 86399},
            {"latency": distribution([404])},
        ):
            self.assertTrue(assess(**(good | change)), change)

    def test_slow_generator_fails(self):
        self.assertIn(
            "duration", assess(10800, 28800, 0, None, distribution([14]), None)
        )

    def test_interrupted_window_fails(self):
        from endurance import report

        samples = [(i / 4, 9.0) for i in range(28800)]
        samples[3200:3400] = [(0, 9.0)] * 200
        self.assertIn("cadence", report(samples, 0, None, None)["misses"])

    def test_interruption_preserves_evidence_but_fails(self):
        from endurance import playback
        from pathlib import Path
        import tempfile

        with tempfile.TemporaryDirectory() as root:
            path = Path(root)
            (path / "qoe.log").write_text("AssertionError\n")
            (path / "qoe-continuation.log").write_text('{"run":37,"failure":"timeout"}')
            video = playback(path)
            self.assertEqual(video["runs"], 1)
            self.assertIn("interrupted", video["misses"])
            self.assertIn(37, video["misses"])
