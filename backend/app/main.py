"""FastAPI application factory."""

from __future__ import annotations

import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.db import dispose_engine, get_sessionmaker
from app.errors import install_error_handlers
from app.logs import configure_logging, get_logger
from app.ratelimit import RateLimiter, RateLimitMiddleware
from app.routers import auth, bank, demo_store, gateway, health, psp, sms, staff
from app.scheduler import Scheduler

log = get_logger("paynova.http")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    s = get_settings()
    log.info("startup", env=s.environment, rail=s.rail_provider, gateway=s.gateway_provider)
    from app.bootstrap import ensure_platform

    async with get_sessionmaker()() as session:
        await ensure_platform(session)
    scheduler = Scheduler()
    if s.scheduler_enabled and s.environment != "test":
        scheduler.start()
    from app.events import RedisBroker, get_broker

    broker = get_broker()
    if isinstance(broker, RedisBroker):  # pragma: no cover
        await broker.start()
    yield
    await scheduler.stop()
    from app.notify.sms import drain

    await drain(max_wait=5)
    await dispose_engine()


def create_app() -> FastAPI:
    s = get_settings()
    configure_logging(s.log_level, s.log_json)
    app = FastAPI(
        title="PayNova API",
        version="0.1.0",
        description="Simulated UPI-style payments platform: PayNova app (PSP), NPCI-like switch, "
        "simulated banks with net-banking, double-entry ledger and the PayNova Checkout sandbox "
        "gateway. Demo only - no real money moves.",
        lifespan=lifespan,
    )
    install_error_handlers(app)

    @app.middleware("http")
    async def request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:16]
        request.state.request_id = request_id
        structlog.contextvars.bind_contextvars(request_id=request_id)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            structlog.contextvars.unbind_contextvars("request_id")
        elapsed = round((time.perf_counter() - start) * 1000, 1)
        response.headers["X-Request-ID"] = request_id
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Cache-Control", "no-store")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        if s.environment == "production":
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=63072000; includeSubDomains"
            )
        if not request.url.path.startswith("/health"):
            # Paths and status only: request bodies (PINs, OTPs, passwords) are never logged.
            log.info(
                "request",
                method=request.method,
                path=request.url.path,
                status=response.status_code,
                ms=elapsed,
            )
        return response

    app.add_middleware(RateLimitMiddleware, limiter=RateLimiter(s.redis_url))
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.cors_origins,
        allow_credentials=False,  # bearer tokens only, no cookies => no CSRF surface
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
        expose_headers=["X-Request-ID"],
    )
    for r in (
        health.router,
        auth.router,
        psp.router,
        bank.public,
        bank.router,
        staff.router,
        staff.ops,
        gateway.api,
        gateway.checkout,
        gateway.console,
        demo_store.router,
        sms.router,
    ):
        app.include_router(r)
    return app


app = create_app()
