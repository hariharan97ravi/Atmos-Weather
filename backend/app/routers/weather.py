from fastapi import APIRouter, Response

from app.cache.headers import set_cache_control
from app.dependencies import Coords, Service
from app.schemas.weather import AirQualityResponse, Units, WeatherResponse

router = APIRouter(prefix="/api/v1", tags=["weather"])


@router.get("/weather", response_model=WeatherResponse)
async def read_weather(
    response: Response,
    coords: Coords,
    service: Service,
    units: Units = Units.metric,
) -> WeatherResponse:
    weather, stale, fresh_for_s = await service.get_weather(*coords, units)
    set_cache_control(response, fresh_for_s, stale)
    return weather


@router.get("/air-quality", response_model=AirQualityResponse)
async def read_air_quality(
    response: Response, coords: Coords, service: Service
) -> AirQualityResponse:
    air_quality, stale, fresh_for_s = await service.get_air_quality(*coords)
    set_cache_control(response, fresh_for_s, stale)
    return air_quality
