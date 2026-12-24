"""Offline harness for a lost release response. No VM or cluster access."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class SoakCapture(unittest.TestCase):
    def test_late_expiry_cannot_turn_a_failed_drain_green(self):
        source = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "io-check.sh").write_text("exit 0\n")
            for name, body in {
                "hostname": "echo pp-hpa",
                "id": "echo lab",
                "sleep": "echo \"$1\" >> elapsed",
                "k6": "exit 99",
                "sudo": """
case "$*" in
  *"get nodes"*) echo node/pp-hpa ;;
  *"get service pp-ads"*) echo 10.43.1.1 ;;
  *"get service pp-stream"*) echo 10.43.1.2 ;;
  *"get hpa"*) echo "${@: -3:1}" ;;
  *"get pods,hpa"*) echo ready ;;
  *"exec -i pp-demo"*)
    cat >/dev/null
    echo 20261201000000
    if [[ -e trial/expired.time ]]; then printf '2\\n2\\n2\\n'
    elif [[ -e trial/after.time ]]; then printf '2\\n1\\n1\\n'
    else printf '1\\n1\\n1\\n'; fi ;;
  *) exit 88 ;;
esac""",
            }.items():
                command = root / name
                command.write_text("#!/bin/bash\n" + body + "\n")
                command.chmod(0o700)
            result = subprocess.run(
                ["bash", str(source / "kube-soak.sh"), "trial"], cwd=root,
                env={"PATH": f"{root}:/usr/bin:/bin", "PYTHONPATH": str(source)},
                capture_output=True, timeout=5,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertTrue((root / "trial/expired.sqlout").exists(), result.stderr)
            self.assertEqual((root / "elapsed").read_text().split(), ["10", "60"])
            self.assertNotEqual((root / "trial/status").read_text().strip(), "0")
