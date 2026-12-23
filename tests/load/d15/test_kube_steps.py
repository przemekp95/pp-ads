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
