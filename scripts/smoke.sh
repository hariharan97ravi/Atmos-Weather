#!/usr/bin/env bash
# Smoke test for a production-mode Atmos backend.
# Usage: ORIGIN_SECRET=... scripts/smoke.sh <base-url>
# ORIGIN_SECRET (optional, from the environment, never argv) enables the checks that must pass the
# origin lock. It is never printed, and xtrace is turned off so `bash -x` cannot leak it either.
{ set +x; } 2>/dev/null
set -euo pipefail

base="${1:-}"
secret="${ORIGIN_SECRET:-}"
[ -n "$base" ] || { echo "usage: ORIGIN_SECRET=... $0 <base-url>" >&2; exit 2; }
command -v curl >/dev/null 2>&1 || { echo "FAIL: curl is required but not installed" >&2; exit 2; }
base="${base%/}"

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok:   $*"; }

# status <expected> <label> <curl args...>; body of last call left in $body.
status() {
  local want="$1" label="$2" out got
  shift 2
  out="$(curl -sS -m 10 -w '\n%{http_code}' "$@")" || fail "$label: request failed (is the server up at $base?)"
  got="${out##*$'\n'}"
  body="${out%$'\n'*}"
  [ "$got" = "$want" ] || fail "$label: expected HTTP $want, got $got"
  pass "$label -> $got"
}

status 200 "/health" "$base/health"
case "$body" in *'"status"'*'"ok"'*) ;; *) fail "/health: unexpected body" ;; esac

api="$base/api/v1/weather?lat=1&lon=1"
# The origin lock covers everything but /health, so /ready, docs and the API all answer 403 without the secret.
status 403 "/ready without secret" "$base/ready"
status 403 "api without secret" "$api"
status 403 "api with wrong secret" -H "X-Origin-Secret: wrong-secret-value" "$api"

if [ -n "$secret" ]; then
  # The secret goes to curl through a config on stdin so it never shows in the process list.
  with_secret() { printf 'header = "X-Origin-Secret: %s"\n' "$secret" | curl -sS -m 20 -K - "$@"; }
  # Status code only: the body is discarded through tail (curl -o /dev/null fails on native Windows curl).
  code_of() { with_secret -w '\n%{http_code}' "$1" | tail -n 1; }
  [ "$(code_of "$base/ready")" = "200" ] || fail "/ready with secret: expected 200"
  pass "/ready with secret -> 200"
  [ "$(code_of "$base/docs")" = "404" ] || fail "/docs reachable: production must disable docs"
  [ "$(code_of "$base/openapi.json")" = "404" ] || fail "/openapi.json reachable"
  pass "/docs and /openapi.json -> 404"
  # Anything but 403 means the lock let us in (the upstream may legitimately answer 200/502/503).
  code="$(code_of "$api")" || fail "api with secret: request failed"
  [ "$code" != "403" ] || fail "api with correct secret still returns 403"
  pass "api with correct secret -> $code (not 403)"
else
  echo "note: ORIGIN_SECRET not set; /ready and docs-disabled checks skipped"
fi

echo "SMOKE PASSED"
