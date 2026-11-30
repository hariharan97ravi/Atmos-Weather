from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import AfterValidator, StringConstraints

from app.cache.headers import set_cache_control
from app.dependencies import Service, limit_search
from app.schemas.weather import PlaceResult

router = APIRouter(prefix="/api/v1/places", tags=["places"])


def _utf8(value: str) -> str:
    value.encode()  # UnicodeEncodeError is a ValueError, so this becomes a 422
    return value


# Stripped first, then length-checked.
SearchQuery = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=2, max_length=80),
    AfterValidator(_utf8),
]


@router.get(
    "/search",
    response_model=list[PlaceResult],
    dependencies=[Depends(limit_search)],
)
async def search_places(
    request: Request,
    response: Response,
    q: Annotated[SearchQuery, Query()],
    service: Service,
) -> list[PlaceResult]:
    places, stale = await service.search_places(q)
    set_cache_control(response, request.app.state.settings.search_ttl_s, stale)
    return places
