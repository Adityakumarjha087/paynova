"""Natural-language spend insights over the *current user's own* transactions only.

Facts are computed in SQL (scoped to the user); the LLM provider only phrases them. The default
FakeProvider is deterministic and offline; an OpenAI-compatible provider is pluggable by env.
"""

from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Protocol

import httpx
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.errors import UpstreamError
from app.models import Transaction, TxnStatus, utcnow
from app.switch.service import CATEGORY_KEYWORDS, IST, start_of_day_ist

CATEGORIES = [*CATEGORY_KEYWORDS.keys(), "transfer", "shopping", "wallet"]
SYNONYMS = {
    "food": ("eat", "eating", "restaurant", "swiggy", "meal"),
    "travel": ("commute", "uber", "ola"),
}


@dataclass
class Period:
    label: str
    start: datetime
    end: datetime


def parse_period(question: str, now: datetime | None = None) -> Period:
    q = question.lower()
    now = now or utcnow()
    today = start_of_day_ist(now)
    month_start = today.replace(day=1)
    if "last month" in q or "previous month" in q:
        end = month_start
        start = (month_start - timedelta(days=1)).replace(day=1)
        return Period(start.strftime("%B %Y"), start, end)
    if "this month" in q:
        return Period("this month", month_start, now)
    if "today" in q:
        return Period("today", today, now)
    if "yesterday" in q:
        return Period("yesterday", today - timedelta(days=1), today)
    if "last week" in q or "past week" in q or "this week" in q:
        return Period("the last 7 days", today - timedelta(days=7), now)
    m = re.search(r"(?:last|past)\s+(\d{1,3})\s+days?", q)
    if m:
        n = int(m.group(1))
        return Period(f"the last {n} days", today - timedelta(days=n), now)
    if "this year" in q:
        start = today.replace(month=1, day=1)
        return Period("this year", start, now)
    return Period("the last 30 days", today - timedelta(days=30), now)


def parse_category(question: str) -> str | None:
    q = question.lower()
    for cat in CATEGORIES:
        if cat in q:
            return cat
    for cat, words in {**CATEGORY_KEYWORDS, **SYNONYMS}.items():
        if any(re.search(rf"\b{re.escape(w)}\b", q) for w in words):
            return cat
    return None


async def compute_facts(session: AsyncSession, user_id: uuid.UUID, question: str) -> dict[str, Any]:
    period = parse_period(question)
    category = parse_category(question)
    received = any(
        w in question.lower() for w in ("receive", "received", "got", "income", "earned")
    )
    base = [
        Transaction.status == TxnStatus.success,
        Transaction.created_at >= period.start,
        Transaction.created_at < period.end,
    ]
    who = Transaction.payee_user_id if received else Transaction.payer_user_id
    conds = [*base, who == user_id]
    if category:
        conds.append(Transaction.category == category)
    total, count = (
        await session.execute(
            select(func.coalesce(func.sum(Transaction.amount_paise), 0), func.count()).where(*conds)
        )
    ).one()
    by_cat = (
        await session.execute(
            select(Transaction.category, func.sum(Transaction.amount_paise))
            .where(*base, Transaction.payer_user_id == user_id)
            .group_by(Transaction.category)
            .order_by(func.sum(Transaction.amount_paise).desc())
        )
    ).all()
    counterparty = Transaction.payer_name if received else Transaction.payee_name
    top = (
        await session.execute(
            select(counterparty, func.sum(Transaction.amount_paise), func.count())
            .where(*conds)
            .group_by(counterparty)
            .order_by(func.sum(Transaction.amount_paise).desc())
            .limit(3)
        )
    ).all()
    return {
        "period": period.label,
        "category": category,
        "direction": "received" if received else "spent",
        "total_paise": int(total),
        "count": int(count),
        "by_category": [{"category": c or "other", "total_paise": int(t)} for c, t in by_cat],
        "top_counterparties": [
            {"name": n, "total_paise": int(t), "count": int(k)} for n, t, k in top
        ],
    }


def rupees(paise: int) -> str:
    return f"Rs {paise / 100:,.2f}"


class InsightProvider(Protocol):
    async def answer(self, question: str, facts: dict[str, Any]) -> str: ...


class FakeProvider:
    """Deterministic, offline phrasing of computed facts."""

    async def answer(self, question: str, facts: dict[str, Any]) -> str:
        verb = facts["direction"]
        what = f" on {facts['category']}" if facts["category"] else ""
        if facts["count"] == 0:
            return f"You have not {verb} anything{what} in {facts['period']}."
        text = (
            f"You {verb} {rupees(facts['total_paise'])}{what} in {facts['period']} "
            f"across {facts['count']} payment{'s' if facts['count'] != 1 else ''}."
        )
        if facts["top_counterparties"]:
            t = facts["top_counterparties"][0]
            text += f" Biggest: {t['name']} ({rupees(t['total_paise'])})."
        if not facts["category"] and facts["by_category"] and verb == "spent":
            c = facts["by_category"][0]
            text += f" Top category: {c['category']} ({rupees(c['total_paise'])})."
        return text


class OpenAIProvider:
    def __init__(self, api_key: str, model: str, base_url: str) -> None:
        self.api_key, self.model, self.base_url = api_key, model, base_url.rstrip("/")

    async def answer(self, question: str, facts: dict[str, Any]) -> str:
        body = {
            "model": self.model,
            "temperature": 0,
            "messages": [
                {
                    "role": "system",
                    "content": "You summarise a user's payment facts in one or two "
                    "short sentences. Use only the JSON facts given; amounts are in paise, show "
                    "rupees. Never invent numbers.",
                },
                {"role": "user", "content": f"Question: {question}\nFacts: {facts}"},
            ],
        }
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                r = await client.post(
                    f"{self.base_url}/chat/completions",
                    json=body,
                    headers={"Authorization": f"Bearer {self.api_key}"},
                )
                r.raise_for_status()
                return str(r.json()["choices"][0]["message"]["content"]).strip()
        except (httpx.HTTPError, KeyError, ValueError) as e:
            raise UpstreamError("Insights provider failed") from e


def get_provider() -> InsightProvider:
    s = get_settings()
    if s.llm_provider == "openai" and s.openai_api_key:
        return OpenAIProvider(s.openai_api_key, s.llm_model, s.openai_base_url)
    return FakeProvider()


async def ask(session: AsyncSession, user_id: uuid.UUID, question: str) -> dict[str, Any]:
    facts = await compute_facts(session, user_id, question)
    answer = await get_provider().answer(question, facts)
    return {
        "answer": answer,
        "facts": facts,
        "provider": get_settings().llm_provider,
        "tz": str(IST),
    }
