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
