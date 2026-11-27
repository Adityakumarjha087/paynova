"""Domain errors and global exception handlers producing a uniform JSON error shape.

Payment errors carry short UPI-style response codes (e.g. U30, ZM). The codes mirror the
style of the real network so the system reads familiarly; the wording is our own.
"""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.logs import get_logger

log = get_logger(__name__)

# code -> (http status, default message)
PAYMENT_CODES: dict[str, tuple[int, str]] = {
    "U30": (422, "Payer account does not have enough balance for this payment"),
    "ZM": (400, "The UPI PIN entered is not correct"),
    "Z6": (423, "Too many wrong PIN attempts; UPI PIN is locked for this account"),
    "ZN": (400, "UPI PIN has not been set for this account"),
    "Z8": (422, "Amount is above the per-transaction limit"),
    "Z7": (422, "Daily transaction limit for this account has been reached"),
    "ZX": (422, "Limit for a newly registered device has been reached"),
    "ZA": (429, "Too many payments in a short time; please wait a moment"),
    "ZH": (404, "Payee address could not be found"),
    "YE": (422, "Payer account is frozen or not available for payments"),
    "XH": (422, "UPI is disabled for this account by the bank"),
    "U12": (422, "Payee bank could not credit the amount; payment was reversed"),
    "B1": (422, "You have blocked this payee"),
    "U16": (422, "Payment declined by risk checks"),
    "U69": (410, "This collect request has expired"),
    "U66": (409, "Idempotency key was reused with a different request"),
    "UB": (409, "Payment was already processed"),
    "BC": (422, "Beneficiary is in cooling period; amount above the cooling limit"),
}


class AppError(Exception):
    status_code = 400
    code = "bad_request"

    def __init__(self, message: str, *, details: Any = None) -> None:
        super().__init__(message)
        self.message = message
        self.details = details


class NotFound(AppError):
    status_code = 404
    code = "not_found"


class Unauthorized(AppError):
    status_code = 401
    code = "unauthorized"


class Forbidden(AppError):
    status_code = 403
    code = "forbidden"


class Conflict(AppError):
    status_code = 409
    code = "conflict"


class ServiceUnavailable(AppError):
    status_code = 503
    code = "unavailable"


class UpstreamError(AppError):
    status_code = 502
    code = "upstream_error"


class PaymentError(AppError):
    """A business rejection with a UPI-style response code."""

    def __init__(self, code: str, message: str | None = None, *, details: Any = None) -> None:
        status, default = PAYMENT_CODES[code]
        super().__init__(message or default, details=details)
        self.code = code
        self.status_code = status


def _body(
    code: str, message: str, details: Any = None, request_id: str | None = None
) -> dict[str, Any]:
    err: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        err["details"] = details
    if request_id:
        err["request_id"] = request_id
    return {"error": err}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            _body(exc.code, exc.message, exc.details, getattr(request.state, "request_id", None)),
            status_code=exc.status_code,
        )

    @app.exception_handler(RequestValidationError)
    async def _validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        details = [
            {"loc": list(e.get("loc", [])), "msg": e.get("msg"), "type": e.get("type")}
            for e in exc.errors()
        ]
        return JSONResponse(
            _body(
                "validation_error",
                "Request validation failed",
                details,
                getattr(request.state, "request_id", None),
            ),
            status_code=422,
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = {
            401: "unauthorized",
            403: "forbidden",
            404: "not_found",
            405: "method_not_allowed",
            429: "rate_limited",
        }.get(exc.status_code, "http_error")
        return JSONResponse(
            _body(code, str(exc.detail), None, getattr(request.state, "request_id", None)),
            status_code=exc.status_code,
            headers=getattr(exc, "headers", None),
        )

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:  # pragma: no cover
        log.exception("unhandled_error", path=request.url.path)
        return JSONResponse(
            _body(
                "internal_error",
                "An unexpected error occurred",
                None,
                getattr(request.state, "request_id", None),
            ),
            status_code=500,
        )
