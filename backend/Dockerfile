# Tag for humans, digest for reproducibility (python:3.12-slim-bookworm, resolved 2026-12-02).
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PORT=8080

WORKDIR /srv
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && rm requirements.txt
COPY backend/app ./app

RUN useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin atmos
USER 10001

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["python", "-c", "import os,urllib.request as u; u.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT','8080'), timeout=2)"]

# sh only expands $PORT; exec hands PID 1 to uvicorn so SIGTERM reaches it.
# No --proxy-headers and no FORWARDED_ALLOW_IPS: a spoofed X-Forwarded-For must not set the client IP.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --no-proxy-headers"]
