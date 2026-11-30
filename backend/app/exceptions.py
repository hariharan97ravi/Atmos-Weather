"""API errors and their handlers. No error response is cacheable or echoes input."""

from fastapi import FastAPI, Request, Response
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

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
