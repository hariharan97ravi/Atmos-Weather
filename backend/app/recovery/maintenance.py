"""Maintenance mode: set MAINTENANCE_MODE=true and redeploy.

Every /api/ request gets a 503 that tells clients when to retry, /ready fails so
a platform stops routing to the instance, and /health stays up so it is not
restarted in a loop.
"""

from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app.exceptions import NO_STORE

RETRY_AFTER_S = 300


class MaintenanceMiddleware:
    """Add it just inside the origin lock: a direct hit still gets the lock's
    403, and the 503 still passes out through the CORS, security header and
    request id middleware."""

    def __init__(self, app: ASGIApp, enabled: bool) -> None:
        self.app = app
        self._enabled = enabled

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if (
            self._enabled
            and scope["type"] == "http"
            and (path.startswith("/api/") or path == "/ready")
        ):
            response = JSONResponse(
                {"error": "maintenance", "retry_after": RETRY_AFTER_S},
                status_code=503,
                headers=NO_STORE | {"Retry-After": str(RETRY_AFTER_S)},
            )
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)
