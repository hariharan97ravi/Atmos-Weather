"""Tests for scripts/scan_secrets.py. Run: python scripts/test_scan_secrets.py (needs git)."""
import pathlib
import subprocess
import sys
import tempfile

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from scan_secrets import ALLOW, scan

# Built by joining parts so this file never matches the scanner itself.
FAKES = {
    "aws.txt": "key = " + "AKIA" + "Z" * 16,
    "pem.txt": "-----BEGIN " + "RSA PRIVATE KEY-----",
    "hex.env.example": "ORIGIN_SECRET=" + "ab12" * 16,
    "conf.py": "API_KEY = '" + "k9" * 10 + "'",
    "github.md": "token: " + "ghp_" + "a1" * 20,
    "jwt.ts": "const t = '" + "eyJ" + "hbGciOiJIUzI1" + "." + "eyJ" + "zdWIiOiIxMjM0" + "." + "SflKxwRJSMeKKF2QT4fw" + "';",
    "bearer.sh": "curl -H 'Authorization: " + "Bearer " + "x7Yq2" * 5 + "'",
    "pgp.asc": "-----BEGIN PGP " + "PRIVATE KEY BLOCK-----",
    "upper_hex.env.example": "SECRET_KEY=" + "AB12" * 6,
    "digit_hex.yml": "auth_token: " + "1234" * 5,
    "upper_long_hex.txt": "value " + "C0FFEE" * 9,
}


def repo_with(files: dict[str, str]) -> pathlib.Path:
    root = pathlib.Path(tempfile.mkdtemp())
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    for name, text in files.items():
        (root / name).write_text(text)
    subprocess.run(["git", "-C", str(root), "add", "."], check=True)
    return root


def test_clean_repo_passes() -> None:
    root = repo_with({"a.py": "secret = settings.origin_secret\nORIGIN_SECRET=replace-with-a-long-random-value\n",
                      "b.txt": "image@sha256:" + "0f" * 32,
                      "c.md": "Send `Authorization: Bearer <token>`; TOKEN=${TOKEN}; LOG_ID(\"run\")\n"})
    assert scan(root) == []


def test_each_fake_secret_is_found() -> None:
    root = repo_with(FAKES)
    found = scan(root)
    for name in FAKES:
        assert any(f.startswith(name + ":") for f in found), (name, found)
    assert not any("k9k9" in f or "ab12" in f for f in found), "values must not be printed"


def test_tracked_env_file_fails() -> None:
    assert scan(repo_with({".env": "APP_ENV=production\n"}))


def test_allow_list_is_exact_to_path() -> None:
    _, value = next(iter(ALLOW))
    assert scan(repo_with({"other.py": f'SECRET = "{value}"\n'}))


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            sys.stdout.write(f"ok {name}\n")
