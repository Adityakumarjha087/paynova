"""sms notifications: sms_messages table and optional checkout contact mobile

Additive only: a new table and one nullable column, safe on a database that already has data.

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-27 18:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "sms_messages",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("to_mobile", sa.String(length=10), nullable=False),
        sa.Column("sender", sa.String(length=20), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=20), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("provider", sa.String(length=20), nullable=False),
        sa.Column("provider_ref", sa.String(length=64), nullable=True),
        sa.Column("error", sa.String(length=300), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_sms_messages_to_mobile_created",
        "sms_messages",
        ["to_mobile", "created_at"],
        unique=False,
    )
    op.add_column(
        "gateway_payments", sa.Column("contact_mobile", sa.String(length=10), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("gateway_payments", "contact_mobile")
    op.drop_index("ix_sms_messages_to_mobile_created", table_name="sms_messages")
    op.drop_table("sms_messages")
