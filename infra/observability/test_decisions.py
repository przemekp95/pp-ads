"""Offline checks for the only decision series accepted by the monitor."""
import json
from pathlib import Path
import unittest

import relay


class Decisions(unittest.TestCase):
    def test_dashboard(self):
        panels = json.loads(Path(__file__).with_name("dashboard.json").read_text())["panels"]
        expressions = {p["id"]: p["targets"][0]["expr"] for p in panels}
        self.assertIn("pp_decision_requests_total", expressions[6])
        self.assertIn("histogram_quantile(0.95", expressions[7])
        self.assertIn('status=~"4xx|5xx"', expressions[8])
        self.assertIn("PPAdsUnavailable", expressions[9])

    def test_decisions(self):
        counts = [f'pp_decision_requests_total{{service="stream",status="{i}xx"}} {i}'
                  for i in range(1, 6)]
        buckets = [f'pp_decision_seconds_bucket{{service="stream",le="{le}"}} 15'
                   for le in ("0.001", "0.005", "0.01", "0.025", "0.05", "0.1",
                              "0.15", "0.25", "0.5", "1", "2", "5", "+Inf")]
        sample = "\n".join(counts + buckets + [
            'pp_decision_seconds_sum{service="stream"} 4.51e-5',
            'pp_decision_seconds_count{service="stream"} 15',
        ]).encode()
        extra = b'\npp_decision_seconds_bucket{service="stream",le="12.345"} 15'
        extra += b'\npp_decision_requests_total{service="stream",status="2xx",user="private"} 1'
        self.assertEqual(relay.decision_lines(sample + extra, "stream"), sample.splitlines())
        self.assertFalse(relay.decision_lines(sample, "ads"))
        self.assertFalse(relay.decision_lines(sample + b"\n" + sample, "stream"))
        self.assertFalse(relay.decision_lines(sample.replace(b" 4.51e-5", b" NaN"), "stream"))

    def test_outage_observations(self):
        import verify
        history = [{"values": [[10, "0"], [11, "1"], [12, "0"], [13.5, "0"],
                               [15.25, "1"], [17, "1"]]}]
        self.assertEqual(verify.outage_times(history, 11_000), (12000, 15250))
        self.assertEqual(verify.outage_times([{"values": [[12, "0"]]}], 11000), (12000, None))
        self.assertEqual(verify.outage_times(history, 16000), (None, None))
        summary = verify.timing_summary(12000, 15250, 20100)
        self.assertIn("observed_outage_ms=3250", summary)
        self.assertIn("confirmation_lag_ms=4850", summary)

    def test_errors_do_not_expose_addresses(self):
        from unittest.mock import patch
        from urllib.error import URLError
        import verify
        address = "192.0.2.12"
        with patch.object(verify, "read", side_effect=URLError(address)), \
                patch.object(verify.time, "monotonic", side_effect=[0, 100]):
            with self.assertRaises(SystemExit) as caught:
                verify.check("synthetic", ["4322"])
        self.assertNotIn(address, str(caught.exception))
        self.assertIn("URLError", str(caught.exception))

    def test_cycle_logs_only_aggregates_and_scrape_timing(self):
        import verify
        from io import StringIO
        from contextlib import redirect_stdout, redirect_stderr
        from unittest.mock import patch

        ports = ["4321", "4322", "18093"]
        dashboard = json.loads(Path(__file__).with_name("dashboard.json").read_text())
        ids = {p["targets"][0]["expr"]: p["id"] for p in dashboard["panels"]}
        ticks = iter(range(1, 7))

        def sample(value=1, **metric):
            return {"metric": metric, "value": [0, str(value)]}

        def query(expr):
            nonlocal tick
            panel = ids.get(expr)
            if panel == 1:
                tick = next(ticks)
            down = tick in (3, 4)
            count = 10 if down else 15
            if expr.endswith("[10m]"):
                return [{"values": [[2, "1"], [2.5, "0"], [4, "0"], [4.75, "1"]]}]
            if expr.startswith("timestamp") or panel == 2:
                return [sample(tick if not panel else int(not (down and p == "4321")),
                               instance="127.0.0.1:" + p) for p in ports]
            if panel == 5:
                return [sample(__name__="pp_outbox_" + k + "_total") for k in (
                    "claimed", "acked", "retried", "dead", "stale", "failed_batches", "fallback_batches")]
            if panel == 6:
                totals = [0, 100 if down else 101 if tick > 4 else 0, 0, 0, int(tick > 2)]
                return [sample(v, service=s, status=f"{i}xx") for i, v in enumerate(totals, 1)
                        for s in (["stream"] if down else ["stream", "ads"])]
            if panel == 7:
                return [sample(service=s) for s in ["ads", "stream", "192.0.2.12"]]
            if panel == 8:
                return [sample(service="stream", status="5xx")]
            if panel == 9:
                return [sample(int(down))]
            return [sample()] * {3: 4, 4: 1}.get(panel, 5 if "campaign" in expr else count)

        tick = 0
        output = StringIO()
        with patch.object(verify, "read", return_value={"dashboard": dashboard}), \
                patch.object(verify, "query", side_effect=query), \
                patch.object(verify.time, "sleep"), patch.object(verify.time, "time_ns", return_value=6_000_000_000), \
                redirect_stdout(output), redirect_stderr(output):
            verify.check("cycle", ports)
            verify.ProbeServer.handle_error(None, None, ("192.0.2.12", 1234))
        log = output.getvalue()
        self.assertIn("RECOVERED", log)
        self.assertIn("observed_outage_ms=2250", log)
        self.assertIn("confirmation_lag_ms=1250", log)
        self.assertNotRegex(log, r"(?:\d{1,3}\.){3}\d{1,3}")
