"""Request dependencies. Every one is `async` so it runs on the event loop: the
limiters are not thread-safe, and FastAPI runs plain functions in a thread pool.
"""

from typing import Annotated

from fastapi import Depends, Query, Request

from app.cache.base import cell_key, round_coord
from app.exceptions import RateLimitedError
from app.limits.ratelimit import SlidingWindowLimiter
from app.services.weather_service import WeatherService

Latitude = Annotated[float, Query(ge=-90, le=90, allow_inf_nan=False)]
Longitude = Annotated[float, Query(ge=-180, le=180, allow_inf_nan=False)]


async def get_client_ip(request: Request) -> str:
    """The socket address. Forwarding headers are spoofable and never read."""
    return request.client.host if request.client else "unknown"


ClientIp = Annotated[str, Depends(get_client_ip)]


def _enforce(ip: str, *limiters: SlidingWindowLimiter) -> None:
    # Ask all before counting in any, so a rejected request uses up no allowance.
    # Nothing awaits in between, so no other request can slip in.
    wait = max(limiter.check(ip, count=False).retry_after_s for limiter in limiters)
    if wait:
        raise RateLimitedError(wait)
    for limiter in limiters:
        limiter.check(ip)


async def limit_request(request: Request, ip: ClientIp) -> None:
    _enforce(ip, request.app.state.request_limiter)


async def limit_search(request: Request, ip: ClientIp) -> None:
    state = request.app.state
    _enforce(ip, state.request_limiter, state.search_limiter)


async def limited_coords(
    request: Request,
    ip: ClientIp,
    # Listed first so it also counts requests whose coordinates are invalid.
    _: Annotated[None, Depends(limit_request)],
    lat: Latitude,
    lon: Longitude,
) -> tuple[float, float]:
    """Validated, then rounded: precise coordinates go no further into the app.

    Counted against the distinct-cells limit.
    """
    # One id per location, whatever the endpoint or units.
    result = request.app.state.cells_limiter.check(ip, cell_key(lat, lon, "cell"))
    if not result.allowed:
        raise RateLimitedError(result.retry_after_s)
    return round_coord(lat), round_coord(lon)


Coords = Annotated[tuple[float, float], Depends(limited_coords)]


async def get_weather_service(request: Request) -> WeatherService:
    service: WeatherService = request.app.state.weather_service
    return service


Service = Annotated[WeatherService, Depends(get_weather_service)]
