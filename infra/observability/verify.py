"""Bridge each isolated scrape to a fresh local request. Never cache."""
import json
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import urlopen


mode = sys.argv[1]
ports = sys.argv[2:]


class Metrics(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/metrics":
            self.send_error(404)
            return
        if mode == "synthetic":
            data = "".join(
                f'pp_http_requests_total{{service="stream",status="{i}xx"}} {int(time.monotonic())}\n'
                for i in range(1, 6)
            ).encode()
        else:
            with socket.socket(socket.AF_UNIX) as relay:
                relay.settimeout(0.9)
                relay.connect("/samples/relay")
                relay.sendall(f"{self.server.server_port}\n".encode())
                data = relay.makefile("rb").read(4096)
        self.send_response(200 if data else 503)
        self.send_header("Content-Type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def read(path):
    with urlopen("http://127.0.0.1:3000/api/" + path, timeout=3) as response:
        return json.load(response)


def query(expr):
    result = read("datasources/proxy/uid/pp-local/api/v1/query?" + urlencode({"query": expr}))
    return result["data"]["result"]


for port in ports:
    server = HTTPServer(("127.0.0.1", int(port)), Metrics)
    threading.Thread(target=server.serve_forever, daemon=True).start()

phases = ["READY", "DOWN", "RECOVERED"] if mode == "cycle" else ["READY"]
for phase in phases:
    deadline = time.monotonic() + (40 if phase == "READY" else 180)
    expected = {"127.0.0.1:" + p: "0" if phase == "DOWN" and p == "4321" else "1" for p in ports}
    first = None
    while True:
        try:
            dashboard = read("dashboards/uid/pp-local-http")["dashboard"]
            rate, up, depth, lag, outcomes = [query(panel["targets"][0]["expr"]) for panel in dashboard["panels"]]
            if mode != "synthetic" and expected.get("127.0.0.1:4321") == "1":
                if len(query('{__name__=~"pp_campaign_.*",job="pp-local"}')) != 5:
                    raise URLError("missing campaign scan metrics")
                required = {f"pp_outbox_{key}_total" for key in (
                    "claimed", "acked", "retried", "dead", "stale",
                    "failed_batches", "fallback_batches",
                )}
                names = {sample["metric"].get("__name__") for sample in outcomes}
                if (len(depth) != 4 or len(lag) != 1 or names != required
                        or len(outcomes) != len(required)):
                    raise URLError("missing outbox metrics")
            actual = {s["metric"]["instance"]: s["value"][1] for s in up}
            samples = query('pp_http_requests_total{job="pp-local"}')
            count = 5 * sum(value == "1" for value in expected.values())
            reason = f"{actual}, rates={len(rate)}, samples={len(samples)}"
            firing = query('ALERTS{alertname="PPAdsUnavailable",alertstate="firing"}')
            alarm = len(firing)
            reason += f", firing={alarm}"
            if alarm == int(phase == "DOWN") and actual == expected and len(rate) >= count and len(samples) == count:
                stamps = query('timestamp(up{job="pp-local"})')
                current = {s["metric"]["instance"]: float(s["value"][1]) for s in stamps}
                if first and current.keys() == expected.keys() and all(current[k] > first[k] for k in expected):
                    print(phase, time.strftime("%FT%TZ", time.gmtime()), reason)
                    break
                if first is None and current.keys() == expected.keys():
                    first = current
            else:
                first = None
        except (URLError, TimeoutError, KeyError) as error:
            reason = str(error)
        if time.monotonic() > deadline:
            raise SystemExit("Grafana proxy failed: " + reason)
        time.sleep(0.5)
