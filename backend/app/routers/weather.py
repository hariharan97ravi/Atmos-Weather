from fastapi import APIRouter, Request, Response

from app.cache.headers import set_cache_control
from app.dependencies import Coords, Service
from app.schemas.weather import AirQualityResponse, Units, WeatherResponse

router = APIRouter(prefix="/api/v1", tags=["weather"])


@router.get("/weather", response_model=WeatherResponse)
async def read_weather(
    request: Request,
    response: Response,
    coords: Coords,
    service: Service,
    units: Units = Units.metric,
) -> WeatherResponse:
    weather = await service.get_weather(*coords, units)
    ttl_s = request.app.state.settings.forecast_ttl_s
    set_cache_control(response, ttl_s, weather.stale)
    return weather


@router.get("/air-quality", response_model=AirQualityResponse)
async def read_air_quality(
    request: Request, response: Response, coords: Coords, service: Service
) -> AirQualityResponse:
    air_quality, stale = await service.get_air_quality(*coords)
    ttl_s = request.app.state.settings.air_quality_ttl_s
    set_cache_control(response, ttl_s, stale)
    return air_quality
