"""Bridge each isolated scrape to a fresh local request. Never cache."""
import json
from http.client import HTTPException
import math
import socket
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import urlencode
from urllib.request import urlopen


class ProbeServer(HTTPServer):
    def handle_error(self, request, client_address):
        # The default socketserver traceback includes the peer's address.
        print("Metrics request failed", file=sys.stderr)


class Metrics(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/metrics":
            self.send_error(404)
            return
        if self.server.mode == "synthetic":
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


class Pending(Exception):
    """Only locally constructed diagnostics without raw targets or payloads."""


def outage_times(history, baseline_ms):
    if len(history) != 1:
        raise Pending("missing or ambiguous Ads history")
    down = None
    for timestamp, value in history[0]["values"]:
        stamp = round(timestamp * 1000)
        if stamp <= baseline_ms:
            continue
        if down is None and value == "0":
            down = stamp
        elif down is not None and value == "1" and stamp > down:
            return down, stamp
    return down, None


def timing_summary(down, up, confirmed):
    return (f"first_down_ms={down}, first_up_ms={up}, observed_outage_ms={up-down}, "
            f"confirmed_at_ms={confirmed}, confirmation_lag_ms={confirmed-up}")


def check(mode, ports):
    phases = ["READY", "DOWN", "RECOVERED"] if mode == "cycle" else ["READY"]
    baseline_ms = None
    baseline = {}
    outage = {}
    for phase in phases:
        deadline = time.monotonic() + (40 if phase == "READY" else 180)
        expected = {"127.0.0.1:" + p: "0" if phase == "DOWN" and p == "4321" else "1" for p in ports}
        first = None
        while True:
            try:
                dashboard = read("dashboards/uid/pp-local-http")["dashboard"]
                panels = {p["id"]: query(p["targets"][0]["expr"]) for p in dashboard["panels"]}
                rate, up, depth, lag, outcomes = (panels[i] for i in range(1, 6))
                if mode != "synthetic" and expected.get("127.0.0.1:4321") == "1":
                    if len(query('{__name__=~"pp_campaign_.*",job="pp-local"}')) != 5:
                        raise Pending("missing campaign scan metrics")
                    required = {f"pp_outbox_{key}_total" for key in (
                        "claimed", "acked", "retried", "dead", "stale",
                        "failed_batches", "fallback_batches",
                    )}
                    names = {sample["metric"].get("__name__") for sample in outcomes}
                    if (len(depth) != 4 or len(lag) != 1 or names != required
                            or len(outcomes) != len(required)):
                        raise Pending("missing outbox metrics")
                actual = {s["metric"]["instance"]: s["value"][1] for s in up}
                samples = query('pp_http_requests_total{job="pp-local"}')
                count = 5 * sum(value == "1" for value in expected.values())
                reason = f"targets_up={sum(v == '1' for v in actual.values())}, rates={len(rate)}, samples={len(samples)}"
                signal = [s["value"][1] for s in panels[9]]
                if "4321" in ports and signal not in (["0"], ["1"]):
                    raise Pending("missing or ambiguous Ads alert signal")
                alarm = int(signal == ["1"])
                reason += f", firing={alarm}"
                if mode == "cycle" and actual == expected:
                    counts = {(s["metric"]["service"], s["metric"]["status"]): int(s["value"][1])
                              for s in panels[6]}
                    if len(counts) != (5 if phase == "DOWN" else 10):
                        raise Pending("missing decision counters")
                    success = counts["stream", "2xx"]
                    failures = counts["stream", "5xx"]
                    reason += f", stream decisions 2xx={success}, 5xx={failures}"
                    if phase == "READY":
                        baseline = counts
                    elif phase == "DOWN":
                        # Rates still include the most recent pre-outage Ads samples.
                        p95 = {s["metric"]["service"]: float(s["value"][1]) for s in panels[7]}
                        errors = {(s["metric"]["service"], s["metric"]["status"]): float(s["value"][1])
                                  for s in panels[8]}
                        if (success - baseline["stream", "2xx"] < 100
                                or failures <= baseline["stream", "5xx"]
                                or not errors.get(("stream", "5xx"), 0) > 0
                                or not all(math.isfinite(p95[key]) and p95[key] > 0
                                           for key in ("ads", "stream"))):
                            raise Pending("missing decision or latency evidence: " + reason)
                        reason += f", p95 seconds ads={p95['ads']}, stream={p95['stream']}, stream 5xx/s={errors['stream', '5xx']}"
                        outage = counts
                    elif success <= outage["stream", "2xx"]:
                        raise Pending("no successful Stream decision after outage")
                if alarm == int(phase == "DOWN") and actual == expected and len(rate) >= count and len(samples) == count:
                    stamps = query('timestamp(up{job="pp-local"})')
                    current = {s["metric"]["instance"]: float(s["value"][1]) for s in stamps}
                    if first and current.keys() == expected.keys() and all(current[k] > first[k] for k in expected):
                        if mode == "cycle":
                            if phase == "READY":
                                baseline_ms = round(current["127.0.0.1:4321"] * 1000)
                            else:
                                # An instant query with a range selector returns exact scrape times.
                                history = query('up{job="pp-local",instance="127.0.0.1:4321"}[10m]')
                                down, up_at = outage_times(history, baseline_ms)
                                if down is None:
                                    raise Pending("missing Ads outage sample")
                                if phase == "DOWN":
                                    reason += f", first_down_ms={down}"
                                else:
                                    if up_at is None:
                                        raise Pending("missing Ads recovery sample")
                                    reason += ", " + timing_summary(down, up_at, time.time_ns() // 1_000_000)
                        print(phase, time.strftime("%FT%TZ", time.gmtime()), reason)
                        break
                    if first is None and current.keys() == expected.keys():
                        first = current
                else:
                    first = None
            except Pending as error:
                reason = str(error)
            except (OSError, HTTPException, LookupError, TypeError, ValueError, OverflowError) as error:
                reason = type(error).__name__
            if time.monotonic() > deadline:
                raise SystemExit("Grafana proxy failed: " + reason)
            time.sleep(0.5)


if __name__ == "__main__":
    mode, *ports = sys.argv[1:]
    for port in ports:
        server = ProbeServer(("127.0.0.1", int(port)), Metrics)
        server.mode = mode
        threading.Thread(target=server.serve_forever, daemon=True).start()
    check(mode, ports)
