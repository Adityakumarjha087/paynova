from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest
import respx
from httpx import AsyncClient

from app.config import Settings
from app.events import MemoryBroker
from app.insights.service import FakeProvider, OpenAIProvider, parse_category, parse_period
from app.rails.upi_intent import build_intent, parse_intent
from app.ratelimit import RateLimiter
from app.security import parse_amount_to_paise
from app.switch.service import categorise

from .conftest import make_user, pay


async def test_insights_over_own_transactions_only(client: AsyncClient) -> None:
    a = await make_user(client, "Spender", balance=5000_00)
    b = await make_user(client, "Cafe Owner", balance=0)
    await pay(client, a, b.vpa, "120", note="Lunch at cafe")
    await pay(client, a, b.vpa, "80", note="Coffee")
    await pay(client, a, b.vpa, "300", note="Cab fare")
    r = (
        await client.post(
            "/api/psp/insights",
            headers=a.headers,
            json={"question": "How much did I spend on food this month?"},
        )
    ).json()
    assert (
        r["facts"]["category"] == "food"
        and r["facts"]["total_paise"] == 200_00
        and r["facts"]["count"] == 2
    )
    assert "Rs 200.00" in r["answer"] and r["provider"] == "fake"
    r = (
        await client.post(
            "/api/psp/insights",
            headers=b.headers,
            json={"question": "How much did I receive in the last 7 days?"},
        )
    ).json()
    assert r["facts"]["direction"] == "received" and r["facts"]["total_paise"] == 500_00
    other = await make_user(client, "Outsider")
    r = (
        await client.post(
            "/api/psp/insights", headers=other.headers, json={"question": "How much did I spend?"}
        )
    ).json()
    assert r["facts"]["total_paise"] == 0 and "not spent" in r["answer"]
    s = (await client.get("/api/psp/insights/summary", headers=a.headers)).json()
    assert s["facts"]["total_paise"] == 500_00 and "Top category" in s["answer"]


def test_period_and_category_parsing() -> None:
    now = datetime(2026, 3, 15, 12, tzinfo=UTC)
    assert parse_period("spend last month", now).label == "February 2026"
    assert parse_period("this month", now).label == "this month"
    assert parse_period("today", now).label == "today"
    assert parse_period("yesterday", now).label == "yesterday"
    assert parse_period("last week", now).label == "the last 7 days"
    assert parse_period("past 45 days", now).label == "the last 45 days"
    assert parse_period("this year", now).start.month == 1
    assert parse_period("whatever", now).label == "the last 30 days"
    assert parse_category("how much on groceries") == "groceries"
    assert parse_category("eating out") == "food"
    assert parse_category("uber rides") == "travel"
    assert parse_category("hello") is None
    assert (
        categorise("Electricity bill") == "bills"
        and categorise(None, "food") == "food"
        and categorise("misc") == "transfer"
    )


async def test_fake_and_openai_providers() -> None:
    facts = {
        "direction": "spent",
        "category": None,
        "period": "today",
        "count": 1,
        "total_paise": 5000,
        "top_counterparties": [],
        "by_category": [{"category": "food", "total_paise": 5000}],
    }
    assert "1 payment." in await FakeProvider().answer("q", facts)
    with respx.mock() as mock:
        mock.post("https://llm.example/v1/chat/completions").mock(
            return_value=httpx.Response(
                200, json={"choices": [{"message": {"content": " You spent Rs 50. "}}]}
            )
        )
        p = OpenAIProvider("sk-" + "fake", "m", "https://llm.example/v1")
        assert await p.answer("q", facts) == "You spent Rs 50."
        mock.post("https://llm.example/v1/chat/completions").mock(return_value=httpx.Response(500))
        from app.errors import UpstreamError

        with pytest.raises(UpstreamError):
            await p.answer("q", facts)


def test_upi_intent_roundtrip() -> None:
    uri = build_intent(
        "riya@paynova", "Riya Sharma", 12050, "Dinner & drinks", tr="order_1", mc="5812"
    )
    assert (
        uri
        == "upi://pay?pa=riya@paynova&pn=Riya%20Sharma&am=120.50&cu=INR&tn=Dinner%20%26%20drinks&tr=order_1&mc=5812"
    )
    parsed = parse_intent(uri)
    assert (
        parsed.pa == "riya@paynova"
        and parsed.am == "120.50"
        and parsed.tn == "Dinner & drinks"
        and parsed.tr == "order_1"
    )
    assert build_intent("a.b@paynova", "X").endswith("&cu=INR")
    for bad in ["http://pay?pa=a@b", "upi://pay?pa=bad", "upi://pay?pa=abc@paynova&cu=USD"]:
        with pytest.raises(ValueError):
            parse_intent(bad)
    with pytest.raises(ValueError):
        build_intent("nope", "X")
    with pytest.raises(ValueError):
        build_intent("abc@paynova", "X", 0)


@pytest.mark.parametrize(
    ("value", "paise"),
    [
        ("1", 100),
        ("0.01", 1),
        ("199.9", 19990),
        (25, 2500),
        (Decimal("3.50"), 350),
        (" 7.25 ", 725),
    ],
)
def test_amount_parsing(value: object, paise: int) -> None:
    assert parse_amount_to_paise(value) == paise  # type: ignore[arg-type]


@pytest.mark.parametrize("value", ["0", "-1", "1.001", "x", "nan", "inf", "99999999999999"])
def test_amount_parsing_rejects(value: str) -> None:
    with pytest.raises(ValueError):
        parse_amount_to_paise(value)


def test_settings_normalise_and_guard() -> None:
    s = Settings(
        database_url="postgres://u:p@h:5432/db?sslmode=require&channel_binding=require",
        cors_origins="http://a.com, http://b.com",
    )
    assert s.database_url.startswith("postgresql+asyncpg://") and s.cors_origins == [
        "http://a.com",
        "http://b.com",
    ]
    url, args = s.async_engine_args()
    assert "sslmode" not in url and args == {"ssl": "require"}
    assert s.sync_database_url.startswith("postgresql+psycopg://")
    assert Settings(cors_origins='["http://x.com"]').cors_origins == ["http://x.com"]
    assert Settings(database_url="postgresql://u:p@h/db?sslmode=verify-full").async_engine_args()[
        1
    ] == {"ssl": True}
    with pytest.raises(ValueError, match="Unsafe production"):
        Settings(environment="production")
    ok = Settings(
        environment="production",
        jwt_secret="x" * 40,
        gateway_master_secret="real-master-secret-value",
    )
    assert ok.razorpay_enabled is False


async def test_rate_limiter_memory_fallback_and_middleware(client: AsyncClient, settings) -> None:  # type: ignore[no-untyped-def]
    lim = RateLimiter(None)
    results = [await lim.hit("k", 2, 60) for _ in range(3)]
    assert [r[0] for r in results] == [True, True, False]
    settings(rate_limit_enabled=True, rate_limit_auth_requests=2)
    for _ in range(2):
        assert (
            await client.post("/api/psp/auth/otp", json={"mobile": "9876543210"})
        ).status_code == 200
    r = await client.post("/api/psp/auth/otp", json={"mobile": "9876543210"})
    assert (
        r.status_code == 429
        and r.json()["error"]["code"] == "rate_limited"
        and "Retry-After" in r.headers
    )
    ok = await client.get("/api/public/banks")
    assert ok.headers["X-RateLimit-Limit"] == "300"


async def test_memory_broker() -> None:
    broker = MemoryBroker()
    async with broker.subscribe("u1") as q:
        assert broker.subscriber_count("u1") == 1
        await broker.publish("u1", {"type": "x"})
        await broker.publish("u2", {"type": "ignored"})
        assert (await asyncio.wait_for(q.get(), 1)) == {"type": "x"}
    assert broker.subscriber_count("u1") == 0


async def test_health_headers_and_sse_ticket(client: AsyncClient) -> None:
    assert (await client.get("/health")).json() == {"status": "ok"}
    r = await client.get("/health/ready")
    assert r.json()["status"] == "ready" and r.json()["gateway"] == "demo"
    assert (
        r.headers["X-Content-Type-Options"] == "nosniff"
        and r.headers["X-Frame-Options"] == "DENY"
        and "X-Request-ID" in r.headers
    )
    u = await make_user(client, "Streamer User")
    ticket = (await client.post("/api/psp/notifications/ticket", headers=u.headers)).json()[
        "ticket"
    ]
    assert ticket
    assert (
        await client.get(
            "/api/psp/notifications/stream", params={"ticket": u.tokens["access_token"]}
        )
    ).status_code == 401
    assert (
        await client.get("/api/psp/notifications/stream", params={"ticket": "garbage"})
    ).status_code == 401
    qr = (
        await client.get("/api/psp/qr", params={"amount": "99", "note": "Tea"}, headers=u.headers)
    ).json()
    assert qr["intent"].startswith(f"upi://pay?pa={u.vpa}") and "am=99.00" in qr["intent"]
    assert (await client.get("/api/psp/nope")).status_code == 404
    assert (await client.delete("/health")).status_code == 405
    cors = await client.options(
        "/api/psp/me",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in cors.headers
    good = await client.options(
        "/api/psp/me",
        headers={"Origin": "http://localhost:21100", "Access-Control-Request-Method": "GET"},
    )
    assert good.headers["access-control-allow-origin"] == "http://localhost:21100"


async def test_sse_stream_delivers_events(client: AsyncClient) -> None:
    """Exercise the SSE generator directly (ASGITransport buffers streaming bodies)."""
    from starlette.requests import Request

    from app.events import get_broker
    from app.routers.psp import stream
    from app.security import create_stream_ticket

    u = await make_user(client, "SSE User")
    me = (await client.get("/api/psp/me", headers=u.headers)).json()
    disconnected = {"value": False}

    async def receive() -> dict[str, object]:
        await asyncio.sleep(0.05)
        return {"type": "http.disconnect"} if disconnected["value"] else {"type": "http.request"}

    request = Request({"type": "http", "method": "GET", "path": "/", "headers": []}, receive)
    resp = await stream(create_stream_ticket(__import__("uuid").UUID(me["id"])), request)
    it = resp.body_iterator.__aiter__()
    assert "ready" in await it.__anext__()
    await get_broker().publish(me["id"], {"type": "notification", "title": "hi"})
    assert '"title": "hi"' in await it.__anext__()
    disconnected["value"] = True
    await it.aclose()


async def test_app_lifespan_bootstraps_platform() -> None:
    from app.main import create_app

    app = create_app()
    async with app.router.lifespan_context(app):
        pass
