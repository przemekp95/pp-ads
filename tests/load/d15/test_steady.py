import io
import json
import os
import subprocess
import sys
import tempfile
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

import steady
import unittest
from steady import assess


class SteadyTest(unittest.TestCase):
    def test_strict(self):
        m = {k: {"count": 30000} for k in ("iterations", "confirmed", "deduped")}
        m.update(decision_ms={"p(95)": 50, "p(99)": 90, "max": 220},
                 checks={"value": 1, "passes": 120000}, http_req_failed={"value": 0},
                 dropped_iterations={"count": 0})
        self.assertEqual(assess(m, 30000, 90000), [])
        for key in m:
            self.assertTrue(assess({k:v for k,v in m.items() if k != key}, 30000, 90000))
        self.assertTrue(assess(m, 30001, 90000))
        self.assertTrue(assess(m, 30000, 89999))
        self.assertTrue(assess(m, 30000, 90000, 40))
        m["dropped_iterations"]["count"] = 1
        self.assertTrue(assess(m, 30000, 90000))

    def test_baseline_and_burst(self):
        m = {k: {"count": 500} for k in ("iterations", "confirmed", "deduped")}
        m.update(decision_ms={"p(95)": 110, "p(99)": 200, "max": 320},
                 checks={"value": 1, "passes": 2000}, http_req_failed={"value": 0})
        self.assertEqual(assess(m, 500, 1500, 100, True), [])
        self.assertTrue(assess(m, 500, 1500, 99, True))
        m["decision_ms"]["max"] = 401
        self.assertTrue(assess(m, 500, 1500, None, True))

    def test_compare_like_for_like_without_blessing_a_failed_run(self):
        from steady import comparison
        result = {"profile":[500,60],"io":"direct","decision_ms":{"p(95)":50},
                  "confirmed":{"count":29000},"events":87000,"errors":["drops"]}
        improved = dict(result,decision_ms={"p(95)":40},confirmed={"count":30000},events=90000)
        self.assertEqual(comparison(result,improved),{"p95_ms":-10,"confirmed":1000,"events":3000})
        for mismatch in (dict(result,profile=[600,60]),dict(result,io="default")):
            with self.assertRaises(ValueError):
                comparison(mismatch,improved)

    def test_wait_counters_use_only_current_window(self):
        from steady import wait_delta
        before = {"commit": (200, 200000, 4), "lock": (0, 0, 0)}
        after = {"commit": (204, 220000, 5), "lock": (0, 0, 0)}
        delta = wait_delta(before, after)
        self.assertEqual(delta["commit"], {"waits":4, "mean_ms":5, "over_128ms":1})
        self.assertIsNone(delta["lock"]["mean_ms"])
        with self.assertRaises(ValueError):
            wait_delta(after, before)

    def test_commit_count_is_not_log_file_sync(self):
        from steady import commit_delta
        self.assertEqual(commit_delta(100, 149), 49)
        with self.assertRaises(ValueError):
            commit_delta(150, 100)

    def test_disk_results_cannot_be_compared_with_ram(self):
        from steady import comparison
        result = dict(profile=[500,10], io="direct", confirmed={"count":5000},
                      decision_ms={"p(95)":50}, events=15000)
        with self.assertRaises(ValueError):
            comparison(result,dict(result,storage="tmpfs"))

    def test_incompatible_generator_pool(self):
        from steady import comparison
        result = dict(profile=[500,10], storage="tmpfs", io="direct", confirmed={"count":5000},
                      decision_ms={"p(95)":50}, events=15000, vus=96)
        with self.assertRaises(ValueError):
            comparison(result,dict(result,vus=256))

    def test_external_runner_keeps_its_own_oracle(self):
        import steady
        self.assertEqual(getattr(steady, "DB_CONTAINER", None), "pp-steady500-db")


class MainTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name) / "run"
        self.source = self.out.parent / "old.json"
        self.old = dict(profile=[500, 0], storage="external", io="default", vus=500,
                        build="local", errors=[], decision_ms={"p(95)": 80},
                        events=1500, confirmed={"count": 500})
        self.source.write_text(json.dumps(self.old))
        self.metrics = {k: {"count": 500} for k in ("iterations", "confirmed", "deduped")}
        self.metrics.update(decision_ms={"p(95)": 100, "p(99)": 120, "max": 200},
                            checks={"value": 1, "passes": 2000}, http_req_failed={"value": 0})
        self.summary = json.dumps({"metrics": self.metrics})
        self.exit_code = 0
        self.enterContext(patch.dict(os.environ, {"PP_STEADY": "dual-local"}, clear=True))
        self.enterContext(patch.object(steady, "RAM", False))
        self.snap = self.enterContext(patch.object(steady, "snapshot"))
        self.snap.side_effect = [(0, 0, {}, 0), (1500, 1500, {}, 2)]
        self.run_k6 = self.enterContext(patch.object(subprocess, "run", side_effect=self.fake_run))

    def fake_run(self, cmd, **kwargs):
        if self.summary is not None:
            Path(cmd[cmd.index("--summary-export") + 1]).write_text(self.summary)
        return subprocess.CompletedProcess(cmd, self.exit_code)

    def invoke(self, *extra, rate=500, seconds=0):
        argv = ["steady", str(self.out), str(rate), str(seconds), *map(str, extra)]
        with patch.object(sys, "argv", argv), redirect_stdout(io.StringIO()) as stdout, redirect_stderr(io.StringIO()):
            code = steady.main()
        report = json.loads((self.out / "report.json").read_text())
        self.assertEqual(json.loads(stdout.getvalue()), report)
        self.assertEqual(code, int(bool(report["errors"])))
        return report

    def test_invalid_cli(self):
        for opts in (dict(rate=550), dict(seconds=1)):
            with self.assertRaises(SystemExit) as exc:
                self.invoke(**opts)
            self.assertEqual(exc.exception.code, 2)
        with self.assertRaises(SystemExit):
            self.invoke("--previous", self.source, "--baseline", self.source)
        del os.environ["PP_STEADY"]
        with self.assertRaises(SystemExit):
            self.invoke()
        self.snap.assert_not_called()
        self.run_k6.assert_not_called()

    def test_baseline_requires_pass_and_matching_profile(self):
        with self.assertRaises(SystemExit):
            self.invoke("--baseline", self.source)
        (self.source.parent / "passed").touch()
        with self.assertRaises(SystemExit):
            self.invoke("--previous", self.source, seconds=10)
        self.source.write_text(json.dumps(dict(self.old, errors=["drops"])))
        with self.assertRaises(SystemExit):
            self.invoke("--baseline", self.source)
        self.run_k6.assert_not_called()

    def test_baseline_enforces_regression(self):
        (self.source.parent / "passed").touch()
        report = self.invoke("--baseline", self.source)
        self.assertEqual(report["errors"], ["p95 regression >10%"])
        self.assertEqual(report["baseline_p95"], 80)

    def test_previous_only_compares(self):
        self.source.write_text(json.dumps(dict(self.old, errors=["drops"])))
        report = self.invoke("--previous", self.source)
        self.assertEqual(report["errors"], [])
        self.assertIsNone(report["baseline_p95"])
        self.assertEqual(report["delta"]["p95_ms"], 20)

    def test_initial_backlog(self):
        self.snap.side_effect = [(1, 0, {}, 0)]
        with self.assertRaisesRegex(SystemExit, "fixture backlog"):
            self.invoke()
        self.run_k6.assert_not_called()

    def test_final_backlog_and_exit(self):
        self.snap.side_effect = [(0, 0, {}, 0), (1501, 1500, {}, 2)]
        self.exit_code = 7
        report = self.invoke()
        self.assertEqual(report["pending"], 1)
        self.assertCountEqual(report["errors"], ["backlog", "k6 exit 7"])
        self.assertEqual(report["confirmed"]["count"], 500)

    def test_missing_summary(self):
        self.exit_code = 7
        self.summary = None
        report = self.invoke("--previous", self.source)
        self.assertIn("k6 exit 7", report["errors"])
        self.assertIn("k6 summary missing", report["errors"])
        self.assertNotIn("delta", report)

    def test_broken_summary(self):
        self.summary = "{"
        self.assertIn("k6 summary invalid", self.invoke()["errors"])

    def test_incomplete_metrics(self):
        self.summary = '{"metrics":{}}'
        report = self.invoke("--previous", self.source)
        self.assertTrue(report["errors"])
        self.assertNotIn("delta", report)

    def test_timeout(self):
        self.run_k6.side_effect = subprocess.TimeoutExpired("k6", 90)
        self.assertIn("k6 timeout", self.invoke()["errors"])

    def test_missing_binary(self):
        self.run_k6.side_effect = FileNotFoundError()
        self.assertIn("k6 launch failed", self.invoke()["errors"])

    def test_timed_profiles(self):
        for ram, vus in ((True, 320), (False, 96)):
            with self.subTest(ram=ram), patch.object(steady, "RAM", ram):
                self.out = self.source.parent / str(vus)
                self.snap.side_effect = [(0, 0, {}, 0), (15000, 15000, {}, 2)]
                for key in ("iterations", "confirmed", "deduped"):
                    self.metrics[key]["count"] = 5000
                self.metrics["checks"]["passes"] = 20000
                self.metrics["dropped_iterations"] = {"count": 0}
                self.summary = json.dumps({"metrics": self.metrics})
                report = self.invoke(seconds=10)
                self.assertEqual(report["errors"], [])
                self.assertEqual(report["vus"], vus)
                self.assertEqual(self.run_k6.call_args.kwargs["env"]["PP_STEADY_VUS"], str(vus))
                self.assertNotIn("delta", report)

    def test_invalid_metric_shape(self):
        self.summary = '{"metrics":{"decision_ms":null}}'
        self.assertIn("k6 summary invalid", self.invoke()["errors"])
