"""Fixed caps on what a request may send. The API is GET only and needs neither
a long query string nor a body."""

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.exceptions import error_response
from app.security.origin import header_values

# The longest valid query, 80 percent-encoded 4-byte characters, is under this.
MAX_QUERY_BYTES = 1024
MAX_BODY_BYTES = 1024


def _declares_too_much(scope: Scope) -> bool:
    return any(
        value.isdigit() and int(value) > MAX_BODY_BYTES
        for value in header_values(scope, b"content-length")
    )


class RequestSizeLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        if len(scope["query_string"]) > MAX_QUERY_BYTES:
            await error_response(414, "query_too_long")(scope, receive, send)
            return
        too_large = error_response(413, "body_too_large")
        if _declares_too_much(scope):
            await too_large(scope, receive, send)
            return

        # Content-Length may be missing or wrong, so count what actually arrives,
        # and stop at the cap: at most one chunk past it is ever held.
        body = bytearray()
        more_body = True
        while more_body:
            message = await receive()
            if message["type"] != "http.request":  # the client went away
                return
            body += message.get("body", b"")
            if len(body) > MAX_BODY_BYTES:
                await too_large(scope, receive, send)
                return
            more_body = message.get("more_body", False)

        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if replayed:
                return await receive()
            replayed = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, replay, send)
