"""A fresh, bounded loopback request per scrape. No redirects, no proxy."""
import http.client
import re
import socketserver
import sys


def decision_lines(data, service):
    # Match the entire, bounded schema. Never pass through arbitrary labels.
    keys = [f'pp_decision_requests_total{{service="{service}",status="{i}xx"}}'
            for i in range(1, 6)]
    keys += [f'pp_decision_seconds_bucket{{service="{service}",le="{le}"}}'
             for le in ("0.001", "0.005", "0.01", "0.025", "0.05", "0.1",
                        "0.15", "0.25", "0.5", "1", "2", "5", "+Inf")]
    keys += [f'pp_decision_seconds_{suffix}{{service="{service}"}}'
             for suffix in ("sum", "count")]
    result = []
    for key in keys:
        number = (rb"[0-9]{1,20}(?:[.][0-9]{1,24})?(?:e[+-]?[0-9]{1,2})?"
                  if "_sum{" in key else rb"[0-9]{1,20}")
        matches = re.findall(rb"^" + re.escape(key.encode()) + b" " + number + b"$", data, re.M)
        if len(matches) != 1:
            return []
        result.extend(matches)
    return result


class Relay(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(1)
        port = self.rfile.readline(8).strip().decode("ascii")
        if port not in sys.argv[2:]:
            return
        connection = http.client.HTTPConnection("127.0.0.1", int(port), timeout=0.6)
        try:
            connection.request("GET", "/metrics")
            response = connection.getresponse()
            if response.status != 200:
                return
            data = response.read(8193)
            if len(data) > 8192:
                return
            service = {"4321": "ads", "4322": "stream", "18093": "hub"}[port]
            lines = []
            for status in range(1, 6):
                label = f'pp_http_requests_total{{service="{service}",status="{status}xx"}}'
                matches = re.findall(rb"^" + re.escape(label.encode()) + rb" [0-9]+$", data, re.M)
                if len(matches) != 1:
                    return
                lines.extend(matches)
            if service in ("ads", "stream"):
                decisions = decision_lines(data, service)
                if not decisions:
                    return
                lines.extend(decisions)
            if service == "ads":
                lines.extend(re.findall(
                    rb"^pp_campaign_(?:scans_total|rechecks_reused_total|scans_over_500_total|choices_over_150ms_total|scan_max_rows) [0-9]+$", data, re.M))
                for metric in ("claimed_total", "acked_total", "retried_total", "dead_total",
                               "stale_total", "failed_batches_total", "fallback_batches_total", "snapshot_ok", "pending",
                               "retry", "processing", "dead", "due_seconds"):
                    matches = re.findall(rb"^pp_outbox_" + metric.encode() + rb" [0-9]+$", data, re.M)
                    if len(matches) == 1:
                        lines.extend(matches)
            body = b"\n".join(lines) + b"\n"
            if len(body) <= 4096:
                self.wfile.write(body)
        except (OSError, http.client.HTTPException):
            return
        finally:
            connection.close()


if __name__ == "__main__":
    with socketserver.ThreadingUnixStreamServer(sys.argv[1], Relay) as server:
        server.serve_forever()
