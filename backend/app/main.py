from fastapi import FastAPI

from app.routers import health


def create_app() -> FastAPI:
    app = FastAPI(title="Atmos API")
    app.include_router(health.router)
    return app


app = create_app()
