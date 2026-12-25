#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Render locally, without discovery or access to a cluster.
export KUBECONFIG=/dev/null
kubectl kustomize infra/kubernetes | python3 -E -B -c '
import sys, yaml
docs = list(yaml.safe_load_all(sys.stdin))
assert sorted(d["kind"] for d in docs) == ["NetworkPolicy", "Pod"], "expected isolated Pod only"
assert all(d["metadata"]["namespace"] == "pp-demo" for d in docs)
pod, policy = sorted(docs, key=lambda d:d["kind"], reverse=True)
assert policy["spec"] == dict(podSelector={}, policyTypes=["Ingress","Egress"])
spec = pod["spec"]
assert not spec.get("hostNetwork") and spec["automountServiceAccountToken"] is False
containers = {c["name"]:c for c in spec["containers"]}
assert set(containers) == {"api","oracle"}
for c in containers.values():
    assert c["imagePullPolicy"] == "Never" and "ports" not in c
    assert c["securityContext"]["allowPrivilegeEscalation"] is False
    assert "readinessProbe" in c
assert containers["oracle"]["image"] == yaml.safe_load(open("compose.yaml"))["services"]["oracle"]["image"]
oracle = containers["oracle"]
data, = [v for v in spec["volumes"] if v["name"] == "oradata"]
assert data["emptyDir"] == dict(medium="Memory", sizeLimit="6Gi")
assert dict(name="oradata", mountPath="/opt/oracle/oradata") in oracle["volumeMounts"]
seed, = spec["initContainers"]
assert seed["image"] == oracle["image"] and seed["imagePullPolicy"] == "Never"
assert seed["volumeMounts"] == [dict(name="oradata", mountPath="/seed")]
assert spec["securityContext"]["fsGroup"] == seed["securityContext"]["runAsUser"] == 54321
assert seed["securityContext"]["allowPrivilegeEscalation"] is False
assert "/opt/oracle/oradata/FREE" in seed["command"][-1]
for c in [seed, oracle]:
    for level in ["requests", "limits"]:
        assert c["resources"][level]["memory"] == "9Gi"
    assert "tmpfs" in c["command"][-1] and "memory.swap.max" in c["command"][-1]
assert "STREAM_CATALOG" in str(containers["api"].get("command")), "API must wait for catalog bootstrap"
env = {v["name"]:v for v in containers["api"]["env"]}
assert env["PP_DB_CONNECT"]["value"] == "127.0.0.1:1521/FREEPDB1"
assert env["PP_PROFILE"]["value"] == "local"
for key in ["DB_PASS","STREAM_PASS","ISSUER_KEY","AUTHOR_TOKEN","REVIEWER_TOKEN"]:
    assert env[key]["valueFrom"]["secretKeyRef"] == dict(name="pp-local",key=key)
'
valid=$(printf 'STREAM_PASS=S%028d\n' 0 | bash scripts/stream-bootstrap.sh)
[[ $valid == *'create user PP_STREAM'* && $valid == *'exit success'* ]]
if printf 'STREAM_PASS=invalid\n' | bash scripts/stream-bootstrap.sh >/dev/null 2>&1; then
  echo 'Invalid credential accepted' >&2
  exit 1
fi
echo 'Local profile rendered and bootstrap checked'
