"""Replay only known PP counters in the isolated Prometheus network."""
import json
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import urlopen


class Snapshot(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/metrics":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(self.server.sample)

    def log_message(self, *args):
        pass


def read(path):
    with urlopen("http://127.0.0.1:3000/api/" + path, timeout=3) as response:
        return json.load(response)


def query(expr):
    result = read("datasources/proxy/uid/pp-local/api/v1/query?" + urlencode({"query": expr}))
    return result["data"]["result"]


services = {"4321": "ads", "4322": "stream", "18093": "hub"}
expected = {}
for port in sys.argv[1:]:
    service = services[port]
    lines = Path("/samples", port).read_text().splitlines()
    for status in range(1, 6):
        label = f'pp_http_requests_total{{service="{service}",status="{status}xx"}}'
        values = [line[len(label)+1:] for line in lines if line.startswith(label + " ")]
        if len(values) != 1 or not re.fullmatch("[0-9]+", values[0]):
            raise ValueError(f"Missing or invalid {service} counter")
        expected[service, f"{status}xx"] = int(values[0])
    server = HTTPServer(("127.0.0.1", int(port)), Snapshot)
    server.sample = "".join(
        f'pp_http_requests_total{{service="{name}",status="{status}"}} {value}\n'
        for (name, status), value in expected.items() if name == service
    ).encode()
    threading.Thread(target=server.serve_forever, daemon=True).start()

deadline = time.monotonic() + 40
while True:
    try:
        dashboard = read("dashboards/uid/pp-local-http")["dashboard"]
        rate, up = [query(panel["targets"][0]["expr"]) for panel in dashboard["panels"]]
        samples = query('pp_http_requests_total{job="pp-local"}')
        actual = {(s["metric"]["service"], s["metric"]["status"]): float(s["value"][1]) for s in samples}
        if (len(up) == len(sys.argv)-1 and all(s["value"][1] == "1" for s in up)
                and len(rate) == len(expected) and actual == expected):
            print(f"Grafana pp-local-http OK, both panels queried, {len(up)} targets up, {len(actual)} counters matched")
            break
        reason = f"{len(up)} targets, {len(rate)} rates, {len(samples)} samples"
    except (URLError, TimeoutError, KeyError) as error:
        reason = str(error)
    if time.monotonic() > deadline:
        raise SystemExit("Grafana proxy failed: " + reason)
    time.sleep(1)
