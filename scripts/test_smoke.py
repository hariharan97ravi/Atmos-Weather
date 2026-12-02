"""Tests for scripts/smoke.sh. Run: python scripts/test_smoke.py (needs bash and curl)."""
import http.server
import os
import pathlib
import subprocess
import threading

SCRIPT = pathlib.Path(__file__).with_name("smoke.sh")
GIT_BASH = pathlib.Path("C:/Program Files/Git/bin/bash.exe")  # Windows: plain "bash" may be WSL
BASH = str(GIT_BASH) if GIT_BASH.exists() else "bash"
SECRET = "throwaway-0123456789abcdef"


class Fake(http.server.BaseHTTPRequestHandler):
    """Mimics the production origin lock: only /health is public."""

    def do_GET(self) -> None:
        ok = self.headers.get("X-Origin-Secret") == SECRET
        path = self.path.split("?")[0]
        if path == "/health":
            code, body = 200, b'{"status":"ok"}'
        elif not ok:
            code, body = 403, b'{"error":"forbidden"}'
        elif path == "/ready":
            code, body = 200, b'{"status":"ok"}'
        elif path in ("/docs", "/openapi.json"):
            code, body = 404, b"{}"
        else:
            code, body = 200, b"{}"
        self.send_response(code)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


def run(*bash_args: str, secret: str | None) -> subprocess.CompletedProcess[str]:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = {k: v for k, v in os.environ.items() if k != "ORIGIN_SECRET"}
    if secret:
        env["ORIGIN_SECRET"] = secret
    try:
        return subprocess.run(
            [BASH, *bash_args, str(SCRIPT), f"http://127.0.0.1:{server.server_port}"],
            capture_output=True, text=True, env=env, timeout=60,
        )
    finally:
        server.shutdown()


def test_no_carriage_returns() -> None:
    assert b"\r" not in SCRIPT.read_bytes()


def test_passes_with_secret_from_env() -> None:
    r = run(secret=SECRET)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "SMOKE PASSED" in r.stdout and "/ready with secret" in r.stdout


def test_wrong_secret_fails() -> None:
    r = run(secret="wrong-secret")
    assert r.returncode != 0


def test_xtrace_never_shows_secret() -> None:
    r = run("-x", secret=SECRET)
    assert r.returncode == 0, r.stdout + r.stderr
    assert SECRET not in r.stdout + r.stderr


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
