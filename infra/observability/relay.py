"""A fresh, bounded loopback request per scrape. No redirects, no proxy."""
import http.client
import re
import socketserver
import sys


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
            data = response.read(4097)
            if len(data) > 4096:
                return
            service = {"4321": "ads", "4322": "stream", "18093": "hub"}[port]
            lines = []
            for status in range(1, 6):
                label = f'pp_http_requests_total{{service="{service}",status="{status}xx"}}'
                matches = re.findall(rb"^" + re.escape(label.encode()) + rb" [0-9]+$", data, re.M)
                if len(matches) != 1:
                    return
                lines.extend(matches)
            if service == "ads":
                lines.extend(re.findall(
                    rb"^pp_campaign_(?:scans_total|rechecks_reused_total|scans_over_500_total|choices_over_150ms_total|scan_max_rows) [0-9]+$", data, re.M))
                for metric in ("claimed_total", "acked_total", "retried_total", "dead_total",
                               "stale_total", "failed_batches_total", "fallback_batches_total", "snapshot_ok", "pending",
                               "retry", "processing", "dead", "due_seconds"):
                    matches = re.findall(rb"^pp_outbox_" + metric.encode() + rb" [0-9]+$", data, re.M)
                    if len(matches) == 1:
                        lines.extend(matches)
            self.wfile.write(b"\n".join(lines) + b"\n")
        except (OSError, http.client.HTTPException):
            return
        finally:
            connection.close()


with socketserver.ThreadingUnixStreamServer(sys.argv[1], Relay) as server:
    server.serve_forever()
