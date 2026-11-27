"""SMS inbox: the messages the platform "sent" to a phone number.

With the default demo SMS provider nothing leaves the server, so this endpoint is how the
PayNova app (and a visitor trying the demo) reads its texts.

Access rules - a reader never sees another person's alerts:

- PayNova app bearer token, ``mobile`` absent or equal to the signed-in user's mobile:
  every message to that user's own number (``scope = "own"``).
- Anything else (no token, or a different ``mobile``): only when ``DEMO_MODE`` is on, and then
  only ``kind = "otp"`` messages for that number (``scope = "demo_otp"``). In demo mode every
  OTP is the fixed, publicly documented ``123456``, so this reveals nothing secret; it lets the
  sign-in screen, the bank portal and the checkout show the code "arriving" by SMS before the
  visitor has a session. Debit, credit, collect and gateway messages are never returned here.
  With ``DEMO_MODE`` off the request is refused (401 without a token, 403 for another number).
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, Query
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import select

from app.config import get_settings
from app.deps import SessionDep, bearer, current_psp_user
from app.errors import Forbidden, Unauthorized
from app.models import SmsMessage
from app.notify.sms import sms_json

router = APIRouter(prefix="/api/sms", tags=["sms"])

MOBILE_PATTERN = r"^[6-9]\d{9}$"


@router.get("/inbox", summary="SMS inbox for a mobile number (own messages, or demo OTPs)")
async def inbox(
    session: SessionDep,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    mobile: Annotated[
        str | None, Query(pattern=MOBILE_PATTERN, description="10-digit mobile number")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> dict[str, Any]:
    user = await current_psp_user(session, creds) if creds is not None else None
    q = select(SmsMessage)
    if user is not None and mobile in (None, user.mobile):
        target, scope = user.mobile, "own"
    else:
        if mobile is None:
            raise Unauthorized("Sign in to the PayNova app or pass a mobile number")
        if not get_settings().demo_mode:
            if user is None:
                raise Unauthorized("Missing bearer token")
            raise Forbidden("You can only read your own SMS inbox")
        target, scope = mobile, "demo_otp"
        q = q.where(SmsMessage.kind == "otp")
    rows = (
        (
            await session.execute(
                q.where(SmsMessage.to_mobile == target)
                .order_by(SmsMessage.created_at.desc(), SmsMessage.id.desc())
                .limit(limit)
            )
        )
        .scalars()
        .all()
    )
    return {"mobile": target, "scope": scope, "items": [sms_json(m) for m in rows]}
