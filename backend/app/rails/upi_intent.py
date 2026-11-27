"""Standard UPI deep-link (intent) builder/parser: upi://pay?pa=..&pn=..&am=..&cu=INR&tn=.."""

from __future__ import annotations

from dataclasses import dataclass
from urllib.parse import parse_qs, quote, urlsplit

from app.security import VPA_RE


@dataclass(frozen=True)
class UpiIntent:
    pa: str
    pn: str
    am: str | None = None
    tn: str | None = None
    tr: str | None = None  # transaction reference (e.g. a gateway order id)
    mc: str | None = None  # merchant category code
    cu: str = "INR"


def paise_to_str(paise: int) -> str:
    return f"{paise // 100}.{paise % 100:02d}"


def build_intent(
    pa: str,
    pn: str,
    amount_paise: int | None = None,
    note: str | None = None,
    tr: str | None = None,
    mc: str | None = None,
) -> str:
    if not VPA_RE.match(pa):
        raise ValueError("invalid payee address")
    params: list[tuple[str, str]] = [("pa", pa), ("pn", pn)]
    if amount_paise is not None:
        if amount_paise <= 0:
            raise ValueError("amount must be positive")
        params.append(("am", paise_to_str(amount_paise)))
    params.append(("cu", "INR"))
    if note:
        params.append(("tn", note[:80]))
    if tr:
        params.append(("tr", tr))
    if mc:
        params.append(("mc", mc))
    return "upi://pay?" + "&".join(f"{k}={quote(v, safe='@.-_')}" for k, v in params)


def parse_intent(uri: str) -> UpiIntent:
    parts = urlsplit(uri)
    if parts.scheme != "upi" or parts.netloc != "pay":
        raise ValueError("not a upi://pay link")
    q = {k: v[0] for k, v in parse_qs(parts.query).items()}
    pa = q.get("pa", "").lower()
    if not VPA_RE.match(pa):
        raise ValueError("invalid payee address")
    if q.get("cu", "INR") != "INR":
        raise ValueError("only INR is supported")
    return UpiIntent(
        pa=pa,
        pn=q.get("pn", ""),
        am=q.get("am"),
        tn=q.get("tn"),
        tr=q.get("tr"),
        mc=q.get("mc"),
    )
