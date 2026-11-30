from fastapi import Response

STALE_MAX_AGE_S = 60


def set_cache_control(response: Response, ttl_s: int, stale: bool) -> None:
    """Lets the CDN cache a 200. Stale data is kept only briefly."""
    response.headers["Cache-Control"] = (
        f"public, max-age={STALE_MAX_AGE_S}"
        if stale
        else f"public, max-age={ttl_s}, stale-while-revalidate={ttl_s}"
    )
