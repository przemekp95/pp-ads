import unittest
from kube_summary import validate


class Completeness(unittest.TestCase):
    def test_partial_and_complete(self):
        for iterations, requests, passes, failed, ok in [
            (30, 90, 90, 0, True),
            (31, 93, 93, 0, True),
            (29, 87, 87, 0, False),
            (32, 96, 96, 0, False),
            (30, 89, 89, 0, False),
            (30, 90, 89, 0, False),
            (30, 90, 90, 1, False),
        ]:
            with self.subTest(iterations=iterations, requests=requests, passes=passes):
                data = dict(
                    iterations=dict(count=iterations),
                    http_reqs=dict(count=requests),
                    checks=dict(passes=passes, fails=0),
                    http_req_failed=dict(value=failed),
                    dropped_iterations=dict(count=0),
                    decision_ms={"p(95)": 50, "p(99)": 100, "max": 150},
                )
                self.assertEqual(validate(data, 1), ok)

    def test_one_minute_require_ledger_delta_and_latency(self):
        from kube_summary import soak_ok
        metrics = dict(
            iterations=dict(count=240),
            http_reqs=dict(count=720),
            checks=dict(passes=720, fails=0),
            http_req_failed=dict(value=0),
            dropped_iterations=dict(count=0),
            decision_ms={"p(95)": 150, "p(99)": 300, "max": 400},
        )
        self.assertTrue(soak_ok(metrics, 240))
        self.assertFalse(soak_ok(metrics, 239))
        for key in metrics["decision_ms"]:
            metrics["decision_ms"][key] += 1
            self.assertFalse(validate(metrics, 8), key)
            self.assertFalse(soak_ok(metrics, 240))
            metrics["decision_ms"][key] -= 1
        metrics["iterations"]["count"] = 239
        metrics["checks"]["passes"] = metrics["http_reqs"]["count"] = 717
        self.assertFalse(soak_ok(metrics, 239))
        metrics["iterations"]["count"] = 240
        metrics["checks"]["passes"] = metrics["http_reqs"]["count"] = 720
        del metrics["dropped_iterations"]
        self.assertFalse(soak_ok(metrics, 240))


class SettledCycles(unittest.TestCase):
    def test_require_complete_traffic_and_exact_settlements(self):
        from kube_summary import settled_ok

        def snapshot(n):
            return [n, n, n, *([n * 20000] * 4), n, 0, 0]

        before, after = snapshot(41), snapshot(1482)
        data = dict(
            iterations=dict(count=1441), checks=dict(passes=5764, fails=0),
            confirmed=dict(count=1441), deduped=dict(count=1441),
            http_reqs=dict(count=5764), http_req_failed=dict(value=0),
            dropped_iterations=dict(count=0),
            decision_ms={"p(95)": 150, "p(99)": 300, "max": 400},
        )
        self.assertTrue(settled_ok(data, before, after, 24, 60))
        for index in range(len(after)):
            changed = after.copy()
            changed[index] += 1
            self.assertFalse(settled_ok(data, before, changed, 24, 60))
            self.assertFalse(settled_ok(data, changed, after, 24, 60))
        for key in ["confirmed", "deduped", "http_reqs", "iterations", "dropped_iterations"]:
            self.assertFalse(settled_ok(data | {key: dict(count=1)}, before, after, 24, 60))
        self.assertFalse(settled_ok(data, before, after, 32, 60))
        self.assertFalse(settled_ok(data | {"decision_ms": dict(data["decision_ms"], max=401)},
                                 before, after, 24, 60))
        self.assertFalse(settled_ok(data, [], after, 24, 60))
        self.assertFalse(settled_ok(data, before, after[:-1], 24, 60))

        # A previous aborted run can leave durable zero-debit releases.
        def released(snapshot, count):
            a = snapshot.copy()
            a[0] += count
            a[1] += count
            return a + [count]
        self.assertTrue(settled_ok(data, released(before, 2), released(after, 2), 24, 60))
        self.assertFalse(settled_ok(data, released(before, 2), released(after, 3), 24, 60))
        self.assertFalse(settled_ok(data, released(before, 2), after + [0], 24, 60))

    def test_three_campaigns(self):
        from kube_summary import mix_ok
        base = [5, 6, 9]
        self.assertTrue(mix_ok(base, [326, 326, 329], 961))
        self.assertFalse(mix_ok(base, [325, 327, 329], 961))
        self.assertFalse(mix_ok(base, [966, 6, 9], 961))
        self.assertFalse(mix_ok(base, [326, 326], 961))


class ArrivalDiagnostics(unittest.TestCase):
    def test_abort_distinguishes_skipped_starts_from_http_errors(self):
        from kube_summary import arrival_summary
        metrics = {"vus_max": {"max": 64}, "iteration_duration": {"p(95)": 247.63, "avg": 160.63},
                   "http_req_failed": {"passes": 0}, "dropped_iterations": {"count": 45}}
        self.assertEqual(arrival_summary(metrics, 352),
                         "VU limit 64, mean cycle budget 181.82 ms, cycle avg 160.63 ms, cycle p95 247.63 ms, missed starts 45, HTTP failures 0")
        metrics["dropped_iterations"]["count"] = 0
        metrics["http_req_failed"]["passes"] = 3
        self.assertIn("missed starts 0, HTTP failures 3", arrival_summary(metrics, 352))
        del metrics["dropped_iterations"]
        self.assertIn("missed starts missing", arrival_summary(metrics, 352))
