from fastapi import Response

STALE_MAX_AGE_S = 60


def set_cache_control(response: Response, fresh_for_s: int, stale: bool) -> None:
    """Lets the CDN cache a 200 for as long as it stays fresh, never longer.

    `fresh_for_s` is the freshness left, not the TTL, so a browser or CDN never
    holds data past its TTL plus 60 s. Stale data is kept only briefly.
    """
    swr_s = min(STALE_MAX_AGE_S, fresh_for_s)
    response.headers["Cache-Control"] = (
        f"public, max-age={STALE_MAX_AGE_S}"
        if stale
        else f"public, max-age={fresh_for_s}, stale-while-revalidate={swr_s}"
    )
