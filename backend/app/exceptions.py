"""API errors and their handlers. No error response is cacheable or echoes input."""

import structlog
from fastapi import FastAPI, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException
from starlette.types import ASGIApp, Message, Receive, Scope, Send

NO_STORE = {"Cache-Control": "no-store"}


class ApiError(Exception):
    status_code = 500
    error = "error"

    def __init__(self, retry_after: int) -> None:
        super().__init__(self.error)
        self.retry_after = retry_after


class RateLimitedError(ApiError):
    status_code = 429
    error = "rate_limited"


class BusyError(ApiError):
    status_code = 503
    error = "busy"


def error_response(status_code: int, error: str) -> JSONResponse:
    return JSONResponse({"error": error}, status_code=status_code, headers=NO_STORE)


class UnhandledErrorMiddleware:
    """Turns a crash into a generic 500. Must be the innermost middleware, so the
    response still gets CORS and security headers.

    Starlette's own 500 handling sits outside all middleware and re-raises to the
    server, so it is not used.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = False

        async def tracked_send(message: Message) -> None:
            nonlocal started
            started = started or message["type"] == "http.response.start"
            await send(message)

        try:
            await self.app(scope, receive, tracked_send)
        except Exception:  # noqa: BLE001  # the last line of defence; it is logged
            structlog.get_logger().exception("unhandled_error")
            if not started:
                await error_response(500, "internal_error")(scope, receive, send)


async def _api_error(request: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(
        {"error": exc.error, "retry_after": exc.retry_after},
        status_code=exc.status_code,
        headers=NO_STORE | {"Retry-After": str(exc.retry_after)},
    )


async def _validation_error(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    # FastAPI's default body includes `input` and `ctx`, which can hold precise
    # coordinates.
    detail = [
        {key: error[key] for key in ("type", "loc", "msg")} for error in exc.errors()
    ]
    return JSONResponse({"detail": detail}, status_code=422, headers=NO_STORE)


async def _http_error(request: Request, exc: HTTPException) -> Response:
    response = await http_exception_handler(request, exc)
    response.headers.update(NO_STORE)
    return response


def register_exception_handlers(app: FastAPI) -> None:
    app.exception_handler(ApiError)(_api_error)
    app.exception_handler(RequestValidationError)(_validation_error)
    app.exception_handler(HTTPException)(_http_error)
