"""Offline D15 topology checks. No cluster discovery."""
import os
import subprocess
from pathlib import Path

import yaml

if not __debug__:
    raise RuntimeError("Run with assertions enabled")
root = Path(__file__).resolve().parents[2]
render = subprocess.check_output(
    ["kubectl", "kustomize", "infra/d15"], cwd=root,
    env={**os.environ, "KUBECONFIG": os.devnull},
)
resources = list(yaml.safe_load_all(render))
assert all(d["metadata"]["namespace"] == "pp-d15" for d in resources)


def specs(kind):
    return {d["metadata"]["name"]: d["spec"] for d in resources if d["kind"] == kind}


ports = {"pp-ads": 4321, "pp-stream": 4322, "pp-hub": 18093}
deployments = specs("Deployment")
assert deployments.keys() == ports.keys(), "expected three separate Deployments"
services = specs("Service")
assert services.keys() == {*ports, "pp-oracle"}
assert specs("NetworkPolicy")["deny-all"] == dict(podSelector={}, policyTypes=["Ingress", "Egress"])
oracle_pod = specs("Pod")["pp-demo"]
oracle, = oracle_pod["containers"]
data, = [v for v in oracle_pod["volumes"] if v["name"] == "oradata"]
assert data["emptyDir"] == dict(medium="Memory", sizeLimit="6Gi")
assert dict(name="oradata", mountPath="/opt/oracle/oradata") in oracle["volumeMounts"]
seed, = oracle_pod["initContainers"]
assert seed["image"] == oracle["image"]
assert seed["volumeMounts"] == [dict(name="oradata", mountPath="/seed")]
marker = "/opt/oracle/oradata/.d15-schema-ready"
assert marker in oracle["readinessProbe"]["exec"]["command"][-1]
assert f"touch {marker}" in (root / "infra/d15/init.sh").read_text()
bootstrap, = [v["configMap"] for v in oracle_pod["volumes"] if v["name"] == "bootstrap"]
assert {v["key"]: v["path"] for v in bootstrap.get("items", [])} == {
    name: name for name in ("init.sh", "catalog.txt", "bootstrap.txt", "ingest.txt")
}, "D15 must require catalog and media schema before starting Oracle"

assert oracle["name"] == "oracle" and oracle["imagePullPolicy"] == "Never"
assert services["pp-oracle"]["selector"] == {"app": "pp-oracle"}
for name, port in ports.items():
    service = services[name]
    spec = deployments[name]
    labels = spec["template"]["metadata"]["labels"]
    assert service["selector"] == spec["selector"]["matchLabels"] == {"app": name}
    assert labels == service["selector"] and service["type"] == "ClusterIP"
    assert service["ports"] == [{"port": port, "targetPort": "http"}]
    assert spec["strategy"]["rollingUpdate"] == {"maxSurge": 1, "maxUnavailable": 0}
    pod = spec["template"]["spec"]
    assert not pod["automountServiceAccountToken"] and not pod.get("hostNetwork")
    container, = pod["containers"]
    assert container["ports"] == [{"name": "http", "containerPort": port}]
    assert container["imagePullPolicy"] == "Never"
    for probe in ["startupProbe", "livenessProbe"]:
        assert container[probe]["tcpSocket"]["port"] == "http"
    env = {item["name"]: item for item in container["env"]}
    ready = container["readinessProbe"]
    assert spec.get("minReadySeconds", 0) >= 4, f"{name} must remain ready before retiring old pods"
    stop = container.get("lifecycle", {}).get("preStop", {})
    drain = stop.get("sleep", {}).get("seconds", 0)
    assert 5 <= drain < pod.get("terminationGracePeriodSeconds", 30), f"{name} needs time to drain and stop"
    if name == "pp-hub":
        assert ready["tcpSocket"]["port"] == "http"
        assert env["SERVER_ADDRESS"]["value"] == "0.0.0.0"
        assert len(env) == 1
        continue
    assert ready["httpGet"] == dict(port="http", path="/api/health",
        httpHeaders=[dict(name="Host", value=f"127.0.0.1:{port}")])
    assert env["PP_SERVICE"]["value"] == name[3:]
    assert env["PP_BIND_POD"]["value"] == "1"
    assert env["PP_DB_CONNECT"]["value"] == "pp-oracle:1521/FREEPDB1"
    required = {"DB_PASS", "AUTHOR_TOKEN", "REVIEWER_TOKEN"} if name == "pp-ads" else {"STREAM_PASS", "MEDIA_ADMIN_TOKEN"}
    assert {key for key, entry in env.items() if "valueFrom" in entry} == required | {"ISSUER_KEY"}
    for key in required | {"ISSUER_KEY"}:
        assert env[key]["valueFrom"]["secretKeyRef"] == dict(name="pp-local", key=key)

policies = list(specs("NetworkPolicy").values())
stream = {"matchLabels": {"app": "pp-stream"}}
hub = {"matchLabels": {"app": "pp-hub"}}
assert any(
    policy["podSelector"] == stream
    and {"to": [{"podSelector": hub}], "ports": [{"port": 18093}]} in policy.get("egress", [])
    for policy in policies
), "missing Stream to Hub egress"
assert [policy for policy in policies if policy["podSelector"] == hub] == [{
    "podSelector": hub,
    "policyTypes": ["Ingress"],
    "ingress": [{"from": [{"podSelector": stream}], "ports": [{"port": 18093}]}],
}], "Hub must accept Stream only"
print("D15 offline topology OK")

# HPA is opt-in. Manual chaos and rollout tests own the base replica counts.
assert not specs("HorizontalPodAutoscaler")
profile = root / "infra/d15/hpa"
assert profile.is_dir(), "missing opt-in HPA profile"
rendered = subprocess.check_output(
    ["kubectl", "kustomize", str(profile)], env={**os.environ, "KUBECONFIG": os.devnull}
)
resources = list(yaml.safe_load_all(rendered))
assert len(resources) == 2
autoscalers = specs("HorizontalPodAutoscaler")
assert autoscalers.keys() == {"pp-ads", "pp-stream"}
for item in resources:
    assert item["apiVersion"] == "autoscaling/v2"
    assert item["metadata"]["namespace"] == "pp-d15"
    name = item["metadata"]["name"]
    spec = autoscalers[name]
    assert spec["scaleTargetRef"] == dict(apiVersion="apps/v1", kind="Deployment", name=name)
    assert (spec["minReplicas"], spec["maxReplicas"]) == (1, 2)
    assert spec["behavior"]["scaleDown"]["stabilizationWindowSeconds"] == 45
    assert spec["metrics"] == [dict(type="Resource", resource=dict(
        name="cpu", target=dict(type="Utilization", averageUtilization=40)
    ))]
    for container in deployments[name]["template"]["spec"]["containers"]:
        assert container["resources"]["requests"]["cpu"] == "100m"
print("D15 offline autoscaling OK")
