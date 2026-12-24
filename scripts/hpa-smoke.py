"""Run inside the disposable pp-hpa K3s VM only. Read cluster state, exercise ClusterIPs."""
import http.client
import ipaddress
import json
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor

PORTS = {"pp-ads": 4321, "pp-stream": 4322}


def get(resource):
    return json.loads(subprocess.check_output(
        ["sudo", "-n", "k3s", "kubectl", "--request-timeout=8s", "-n", "pp-d15",
         "get", resource, "-o", "json"], timeout=12
    ))


def traffic(stop, name, address, *, health=False):
    port = PORTS[name]
    count = 0
    while not stop.is_set():
        start = time.monotonic()
        client = http.client.HTTPConnection(address, port, timeout=3)
        try:
            headers = {"Host": f"127.0.0.1:{port}"}
            if name == "pp-stream" and not health:
                headers["Range"] = "bytes=0-63"
                client.request("GET", "/media/film.webm", headers=headers)
                response = client.getresponse()
                data = response.read()
                ok = response.status == 206 and len(data) == 64 and data[:4].hex() == "1a45dfa3"
            else:
                client.request("GET", "/api/health", headers=headers)
                response = client.getresponse()
                body = json.loads(response.read())
                service_ok = body.get("service") == "stream" if health else "version" in body
                ok = response.status == 200 and body.get("database") == "Oracle" and service_ok
            if not ok:
                raise RuntimeError(f"{name} HTTP {response.status} after {count} successful requests")
            count += 1
        finally:
            client.close()
        stop.wait(max(0, 0.01 - (time.monotonic() - start)))
    return count


def observe(stage, replicas, workers=()):
    start = time.monotonic()
    while time.monotonic() - start < 180:
        for worker in workers:
            if worker.done():
                worker.result()
                raise RuntimeError("load stopped prematurely")
        items = get("hpa,deployment")["items"]
        samples = {}
        for name in PORTS:
            statuses = {i["kind"]: i.get("status", {}) for i in items
                        if i["metadata"]["name"] == name}
            hpa = statuses["HorizontalPodAutoscaler"]
            deployment = statuses["Deployment"]
            cpu = next((m["resource"]["current"].get("averageUtilization")
                        for m in hpa.get("currentMetrics", [])
                        if m.get("resource", {}).get("name") == "cpu"), None)
            samples[name] = dict(cpu=cpu, desired=hpa.get("desiredReplicas"),
                                 available=deployment.get("availableReplicas", 0),
                                 current=hpa.get("currentReplicas"), scale=hpa.get("lastScaleTime"))
        print(json.dumps(dict(stage=stage, elapsed=round(time.monotonic()-start), samples=samples)),
              flush=True)
        if all(s["cpu"] is not None and s["current"] == s["desired"] == s["available"] == replicas
               and (s["cpu"] >= 40 if stage == "load" else s["cpu"] < 40)
               and (stage == "idle" or s["scale"]) for s in samples.values()):
            return samples
        time.sleep(4)
    raise RuntimeError(f"timeout during {stage}")


def main():
    if socket.gethostname() != "pp-hpa" or [n["metadata"]["name"] for n in get("nodes")["items"]] != ["pp-hpa"]:
        raise RuntimeError("expected isolated pp-hpa VM")
    addresses = {}
    for name in PORTS:
        spec = get(f"service/{name}")["spec"]
        address = spec["clusterIP"]
        if spec["selector"] != {"app": name} or ipaddress.ip_address(address) not in ipaddress.ip_network("10.43.0.0/16"):
            raise RuntimeError("unexpected service")
        addresses[name] = address
    before = observe("idle", 1)
    stop = threading.Event()
    with ThreadPoolExecutor(max_workers=3) as pool:
        workers = {name: pool.submit(traffic, stop, name, ip) for name, ip in addresses.items()}
        workers["stream-health"] = pool.submit(
            traffic, stop, "pp-stream", addresses["pp-stream"], health=True
        )
        try:
            peak = observe("load", 2, workers.values())
        finally:
            stop.set()
    counts = {name: worker.result() for name, worker in workers.items()}
    after = observe("recovery", 1)
    for name in PORTS:
        if not all(counts.values()) or len({stage[name]["scale"] for stage in (before, peak, after)}) != 3:
            raise RuntimeError(f"{name} missing scale transitions")
    print(json.dumps(dict(result="PASS", requests=counts)))


if __name__ == "__main__":
    main()
