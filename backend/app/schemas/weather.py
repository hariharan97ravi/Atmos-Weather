"""API response models. A card value is None when upstream has no data for it.

Temperatures (including dew point), wind speeds and precipitation amounts are in
the requested `Units`: C, km/h and mm, or F, mph and inch.
"""

import datetime as dt
from enum import StrEnum

from pydantic import BaseModel, Field


class Units(StrEnum):
    metric = "metric"
    imperial = "imperial"


class Condition(StrEnum):
    clear = "clear"
    partly_cloudy = "partly_cloudy"
    cloudy = "cloudy"
    fog = "fog"
    drizzle = "drizzle"
    rain = "rain"
    heavy_rain = "heavy_rain"
    thunderstorm = "thunderstorm"
    snow = "snow"
    wind = "wind"
    extreme_heat = "extreme_heat"


class CurrentWeather(BaseModel):
    temp: float | None
    feels_like: float | None
    condition: Condition
    is_day: bool | None
    humidity: float | None
    dew_point: float | None
    wind_speed: float | None
    wind_gust: float | None
    wind_dir: float | None
    pressure: float | None = Field(description="Surface pressure in hPa for both units")
    visibility: float | None = Field(description="Metres if metric, feet if imperial")
    uv_index: float | None
    precip: float | None


class HourPoint(BaseModel):
    time: dt.datetime
    temp: float | None
    condition: Condition
    is_day: bool | None
    precip_probability: float | None


class DayPoint(BaseModel):
    date: dt.date
    temp_max: float | None
    temp_min: float | None
    condition: Condition
    precip_probability: float | None
    precip_sum: float | None
    uv_index_max: float | None
    sunrise: dt.datetime | None
    sunset: dt.datetime | None


class WeatherResponse(BaseModel):
    current: CurrentWeather
    hourly: list[HourPoint]
    daily: list[DayPoint]
    sunrise: dt.datetime | None
    sunset: dt.datetime | None
    timezone: str
    fetched_at: dt.datetime
    stale: bool = False


class AirQualityResponse(BaseModel):
    aqi: int | None = Field(description="US AQI")
    pm2_5: float | None = Field(description="Micrograms per cubic metre")
    pm10: float | None = Field(description="Micrograms per cubic metre")
    main_pollutant: str | None


class PlaceResult(BaseModel):
    name: str
    admin: str | None
    country: str | None
    lat: float
    lon: float
