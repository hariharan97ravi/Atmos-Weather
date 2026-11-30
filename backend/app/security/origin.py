"""Origin lock: only requests that came through Cloudflare reach the API.

Cloudflare adds `X-Origin-Secret` to every request it forwards. The value is a
secret: nothing here may log it.
"""

import hmac
import ipaddress

from starlette.requests import Request
from starlette.types import ASGIApp, Receive, Scope, Send

from app.exceptions import error_response

SECRET_HEADER = b"x-origin-secret"
# Set only by the middleware; nothing a client sends can reach a scope key.
VERIFIED = "atmos.origin_verified"


def header_values(scope: Scope, name: bytes) -> list[bytes]:
    return [value for key, value in scope["headers"] if key == name]


class OriginLockMiddleware:
    """With a secret configured, everything but /health needs it, or gets a 403."""

    def __init__(self, app: ASGIApp, secret: str | None) -> None:
        self.app = app
        self._secret = secret.encode() if secret else None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and self._secret is not None:
            sent = header_values(scope, SECRET_HEADER)
            # Exactly one: with duplicates, which one counts would be a guess.
            if len(sent) == 1 and hmac.compare_digest(sent[0], self._secret):
                scope[VERIFIED] = True
            elif scope["path"] != "/health":
                await error_response(403, "forbidden")(scope, receive, send)
                return
        await self.app(scope, receive, send)


def _ip_key(value: str) -> str | None:
    """One IPv4 address, or the /64 an IPv6 client is free to rotate within."""
    try:
        ip = ipaddress.ip_address(value)
    except ValueError:
        return None
    if isinstance(ip, ipaddress.IPv4Address):
        return str(ip)
    if ip.ipv4_mapped is not None:
        return str(ip.ipv4_mapped)
    return str(ipaddress.IPv6Network((int(ip), 64), strict=False))


def client_ip(request: Request) -> str:
    """The key to rate limit this client by.

    `CF-Connecting-IP` is believed only on requests that proved they came through
    Cloudflare. `X-Forwarded-For` is never read; run uvicorn with
    `--no-proxy-headers` so that it does not read it for us.
    """
    if request.scope.get(VERIFIED):
        sent = header_values(request.scope, b"cf-connecting-ip")
        if len(sent) == 1:
            key = _ip_key(sent[0].decode("latin-1").strip())
            if key is not None:
                return key
    if request.client is None:
        return "unknown"
    return _ip_key(request.client.host) or request.client.host
