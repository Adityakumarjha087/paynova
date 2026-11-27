"""Application settings, loaded from environment variables / .env."""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Annotated, Any, Literal
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

DEFAULT_JWT_SECRET = "change-me-in-production-please-32b"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", env_ignore_empty=True)

    app_name: str = "PayNova"
    environment: Literal["development", "test", "production"] = "development"
    log_level: str = "INFO"
    log_json: bool = False
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:21100", "http://localhost:3000"]
    )

    database_url: str = "postgresql+asyncpg://paynova:paynova@localhost:21110/paynova"
    redis_url: str | None = None  # optional: rate limit + pub/sub fall back to memory
    # Demo mode: fixed OTP, OTP echoed back to the client, demo seed allowed in production.
    demo_mode: bool = True
    demo_otp: str = "123456"
    seed_on_start: bool = False

    # Auth
    jwt_secret: str = DEFAULT_JWT_SECRET
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 7
    otp_ttl_seconds: int = 300
    otp_max_attempts: int = 5

    # Rate limiting
    rate_limit_enabled: bool = True
    rate_limit_requests: int = 300
    rate_limit_window_seconds: int = 60
    rate_limit_auth_requests: int = 30

    # Payment rails / providers (pluggable; simulated by default)
    rail_provider: Literal["simulated"] = "simulated"
    verification_provider: Literal["simulated"] = "simulated"
    vpa_suffix: str = "paynova"
    psp_name: str = "PayNova"

    # Limits (paise)
    per_txn_limit_paise: int = 1_00_000_00  # Rs 1,00,000
    daily_limit_paise: int = 2_00_000_00  # Rs 2,00,000 across all accounts
    daily_txn_count_limit: int = 20
    new_device_cooling_hours: int = 24
    new_device_limit_paise: int = 5_000_00  # Rs 5,000 in the first 24h on a new device
    velocity_window_seconds: int = 60
    velocity_max_txns: int = 5
    wallet_max_balance_paise: int = 10_000_00  # Rs 10,000
    wallet_txn_limit_paise: int = 2_000_00  # Rs 2,000 per PIN-less wallet payment
    pin_max_attempts: int = 3
    pin_lock_minutes: int = 24 * 60
    collect_expiry_minutes: int = 30
    beneficiary_cooling_minutes: int = 30
    beneficiary_cooling_limit_paise: int = 10_000_00  # Rs 10,000 while cooling
    login_max_attempts: int = 5

    # Scheduler (collect expiry + AutoPay mandates), in-process so it works on one free instance
    scheduler_enabled: bool = True
    scheduler_interval_seconds: int = 30

    # Payment gateway. "demo" = built-in PayNova Checkout sandbox (default). "razorpay" is an
    # optional adapter for wallet top-ups; switching test -> live keys is env-only.
    gateway_provider: Literal["demo", "razorpay"] = "demo"
    gateway_master_secret: str = "dev-only-gateway-master-change-me"
    gateway_payment_timeout_seconds: int = 120
    gateway_simulated_timeout_seconds: int = 8
    webhook_max_attempts: int = 5
    webhook_timeout_seconds: float = 5.0
    # Where the bundled Demo Store receives its webhooks (the API calling itself).
    self_base_url: str = "http://localhost:8000"
    razorpay_key_id: str | None = None
    razorpay_key_secret: str | None = None
    razorpay_webhook_secret: str | None = None
    razorpay_base_url: str = "https://api.razorpay.com/v1"

    # Spend insights LLM (offline fake by default)
    llm_provider: Literal["fake", "openai"] = "fake"
    llm_model: str = "gpt-4o-mini"
    openai_api_key: str | None = None
    openai_base_url: str = "https://api.openai.com/v1"

    # SMS. "demo" (default) stores every message in the in-app SMS inbox and sends nothing.
    # "twilio" also sends real SMS, but only when all three TWILIO_* values are set.
    sms_provider: Literal["demo", "twilio"] = "demo"
    twilio_account_sid: str | None = None
    twilio_auth_token: str | None = None
    twilio_from_number: str | None = None
    twilio_base_url: str = "https://api.twilio.com/2010-04-01"
    sms_country_code: str = "+91"
    sms_timeout_seconds: float = 5.0

    @field_validator("database_url", mode="after")
    @classmethod
    def _async_driver(cls, v: str) -> str:
        """Accept plain postgres:// URLs from hosting providers (Neon, Render, ...)."""
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+asyncpg://" + v[len(prefix) :]
        return v

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, v: object) -> object:
        if isinstance(v, str):
            if v.strip().startswith("["):
                return json.loads(v)
            return [o.strip() for o in v.split(",") if o.strip()]
        return v

    @field_validator("sms_country_code", mode="after")
    @classmethod
    def _country_code(cls, v: str) -> str:
        v = v.strip()
        if not v.startswith("+"):
            v = "+" + v
        if not v[1:].isdigit() or not 1 <= len(v) - 1 <= 4:
            raise ValueError("SMS_COUNTRY_CODE must look like +91")
        return v

    @model_validator(mode="after")
    def _production_safety(self) -> Settings:
        if self.environment == "production":
            problems = []
            if self.jwt_secret == DEFAULT_JWT_SECRET or len(self.jwt_secret) < 32:
                problems.append("JWT_SECRET must be set to a random value of at least 32 chars")
            if self.gateway_master_secret.startswith("dev-only"):
                problems.append("GATEWAY_MASTER_SECRET must be set")
            if any(o == "*" for o in self.cors_origins):
                problems.append("CORS_ORIGINS must not contain '*'")
            if problems:
                raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self

    @property
    def razorpay_enabled(self) -> bool:
        return bool(
            self.gateway_provider == "razorpay"
            and self.razorpay_key_id
            and self.razorpay_key_secret
        )

    @property
    def twilio_configured(self) -> bool:
        return bool(self.twilio_account_sid and self.twilio_auth_token and self.twilio_from_number)

    @property
    def sync_database_url(self) -> str:
        return self.database_url.replace("+asyncpg", "+psycopg")

    def async_engine_args(self) -> tuple[str, dict[str, Any]]:
        """asyncpg rejects libpq-only query params (sslmode, channel_binding) that hosted
        Postgres URLs carry; strip them and pass SSL as a connect argument instead."""
        parts = urlsplit(self.database_url)
        query = dict(parse_qsl(parts.query))
        sslmode = query.pop("sslmode", None)
        query.pop("channel_binding", None)
        url = urlunsplit(parts._replace(query=urlencode(query)))
        connect_args: dict[str, Any] = {}
        if sslmode in {"require", "verify-ca", "verify-full"}:
            connect_args["ssl"] = "require" if sslmode == "require" else True
        return url, connect_args


@lru_cache
def get_settings() -> Settings:
    return Settings()
