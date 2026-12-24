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
                    decision_ms={"p(95)": 50},
                )
                self.assertEqual(validate(data, 1), ok)

    def test_two_hours_require_ledger_delta_and_latency(self):
        from kube_summary import soak_ok
        metrics = dict(
            iterations=dict(count=28800),
            http_reqs=dict(count=86400),
            checks=dict(passes=86400, fails=0),
            http_req_failed=dict(value=0),
            dropped_iterations=dict(count=0),
            decision_ms={"p(95)": 150, "p(99)": 300, "max": 400},
        )
        self.assertTrue(soak_ok(metrics, 28800))
        self.assertFalse(soak_ok(metrics, 28799))
        for key in metrics["decision_ms"]:
            metrics["decision_ms"][key] += 1
            self.assertFalse(soak_ok(metrics, 28800))
            metrics["decision_ms"][key] -= 1
        metrics["iterations"]["count"] = 28799
        metrics["checks"]["passes"] = metrics["http_reqs"]["count"] = 86397
        self.assertFalse(soak_ok(metrics, 28799))
        metrics["iterations"]["count"] = 28800
        metrics["checks"]["passes"] = metrics["http_reqs"]["count"] = 86400
        del metrics["dropped_iterations"]
        self.assertFalse(soak_ok(metrics, 28800))
