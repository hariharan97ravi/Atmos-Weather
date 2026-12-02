"""Fails when a tracked file looks like it holds a secret.

Usage: python scripts/scan_secrets.py [repo-dir]   (exit 1 on a finding, 0 when clean)

Scans the files Git tracks (the working-tree copy), not history. Findings print the
file, line and kind, never the value itself. Known gaps: see docs/SECURITY.md.
"""

import re
import subprocess
import sys
from pathlib import Path

PATTERNS = {
    "private key": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----"),
    "JWT": re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"),
    "bearer token": re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._~+/-]{16,}=*"),
    "AWS access key": re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"),
    "GitHub token": re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})"),
    "Slack token": re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"),
    "Google API key": re.compile(r"\bAIza[0-9A-Za-z_\-]{35}"),
    "API secret key": re.compile(r"\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}|[sr]k_live_[A-Za-z0-9]{16,})"),
    "Sentry DSN with key": re.compile(r"https://[0-9a-f]{32}@"),
    # `openssl rand -hex 32` output. Image digests follow "sha256:", which the look-behind skips.
    "long hex value": re.compile(r"(?<![0-9a-fA-F:])(?:[0-9a-f]{48,}|[0-9A-F]{48,})(?![0-9a-fA-F])"),
}
# NAME=value or "name": "value" where the name says secret. Placeholders and variable
# names (no digit) are skipped; see _looks_secret.
ASSIGNMENT = re.compile(
    r"(?i)[a-z0-9_]*(?:secret|token|password|passwd|api_?key|private_?key|dsn)[a-z0-9_]*['\"]?"
    r"\s*[:=]\s*['\"]?([^\s'\"`#,;()]+)"
)
FORBIDDEN_FILE = re.compile(r"(?:^|/)(?:\.env(?:\.(?!example$)[^/]+)?|id_rsa[^/]*|[^/]+\.(?:pem|key|p12|pfx))$")

# (path, exact value): why it is not a secret. Keep this list short and justified.
ALLOW = {
    ("backend/tests/test_health.py", "s3cret-origin-value"): "test fixture origin secret",
    ("backend/tests/test_security.py", "s3cret-origin-value"): "test fixture origin secret",
    ("backend/tests/test_sentry.py", "s3cret-origin-value"): "test fixture origin secret",
    ("backend/tests/test_sentry.py", "https://public@sentry.example.invalid/1"): "fake DSN on a reserved .invalid host",
    ("scripts/test_smoke.py", "throwaway-0123456789abcdef"): "fake secret for the smoke script's own fake server",
    ("docs/DEPLOY.md", "atmos-origin-secret:1"): "name and version of a Secret Manager entry, not its value",
    ("docs/RUNBOOK.md", "atmos-origin-secret:2"): "name and version of a Secret Manager entry, not its value",
}


def _looks_secret(value: str) -> bool:
    if value.startswith(("$", "{", "<", "%")):
        return False  # a variable or template reference, not a value
    if re.fullmatch(r"[0-9a-fA-F]{16,}", value):
        return True  # hex of any case, even all digits
    return len(value) >= 12 and any(c.isdigit() for c in value) and any(c.isalpha() for c in value)


def scan_text(path: str, text: str) -> list[str]:
    found = []
    for number, line in enumerate(text.splitlines(), 1):
        hits = [(kind, m.group(0)) for kind, rx in PATTERNS.items() for m in rx.finditer(line)]
        hits += [("secret-like assignment", m.group(1)) for m in ASSIGNMENT.finditer(line) if _looks_secret(m.group(1))]
        found += [f"{path}:{number}: {kind}" for kind, value in hits if (path, value) not in ALLOW]
    return found


def scan(root: Path) -> list[str]:
    listed = subprocess.run(["git", "-C", str(root), "ls-files", "-z"], capture_output=True, check=True).stdout
    found = []
    for path in filter(None, listed.decode().split("\0")):
        if FORBIDDEN_FILE.search(path):
            found.append(f"{path}: file type that holds secrets must not be tracked")
            continue
        file = root / path
        if not file.is_file():
            continue
        data = file.read_bytes()
        if b"\0" not in data:  # skip binaries
            found += scan_text(path, data.decode("utf-8", errors="ignore"))
    return found


def main() -> int:
    findings = scan(Path(sys.argv[1] if len(sys.argv) > 1 else "."))
    for finding in findings:
        sys.stdout.write(f"FAIL: {finding}\n")
    sys.stdout.write(f"secret scan: {len(findings)} finding(s)\n")
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
