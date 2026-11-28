"""Add users, auth_sessions, verification tokens, and owner_user_id ownership isolation.

Revision ID: 20261128_0002
Revises: 20260507_0001
Create Date: 2026-11-29 00:05:00
"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "20261128_0002"
down_revision: str | Sequence[str] | None = "20260507_0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("display_name", sa.String(length=64), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False),
        sa.Column("is_verified", sa.Boolean(), nullable=False),
        sa.Column("token_version", sa.Integer(), nullable=False),
        sa.Column("failed_login_attempts", sa.Integer(), nullable=False),
        sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "failed_login_attempts >= 0",
            name="ck_users_failed_attempts_non_negative",
        ),
        sa.CheckConstraint(
            "token_version >= 1",
            name="ck_users_token_version_positive",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)

    op.create_table(
        "auth_sessions",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("family_id", sa.String(length=36), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_reason", sa.String(length=64), nullable=True),
        sa.Column("replaced_by_session_id", sa.String(length=36), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_auth_sessions_token_hash", "auth_sessions", ["token_hash"], unique=True)
    op.create_index("ix_auth_sessions_user_id", "auth_sessions", ["user_id"], unique=False)
    op.create_index("ix_auth_sessions_family_id", "auth_sessions", ["family_id"], unique=False)

    op.create_table(
        "auth_verification_tokens",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("purpose", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "purpose IN ('email_verification', 'password_reset')",
            name="ck_auth_verification_token_purpose",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_auth_verification_tokens_hash",
        "auth_verification_tokens",
        ["token_hash"],
        unique=True,
    )
    op.create_index(
        "ix_auth_verification_tokens_user_id",
        "auth_verification_tokens",
        ["user_id"],
        unique=False,
    )

    # Legacy pre-Stage-1B rows stay owner_user_id=NULL (quarantined; never auto-assigned).
    with op.batch_alter_table("household_profiles") as batch_op:
        batch_op.add_column(sa.Column("owner_user_id", sa.String(length=36), nullable=True))
        batch_op.create_foreign_key(
            "fk_household_profiles_owner_user_id",
            "users",
            ["owner_user_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch_op.create_index(
            "ix_household_profiles_owner_user_id",
            ["owner_user_id"],
            unique=False,
        )

    with op.batch_alter_table("impact_events") as batch_op:
        batch_op.drop_constraint("uq_impact_events_idempotency_key", type_="unique")
        batch_op.add_column(sa.Column("owner_user_id", sa.String(length=36), nullable=True))
        batch_op.create_foreign_key(
            "fk_impact_events_owner_user_id",
            "users",
            ["owner_user_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch_op.create_index(
            "ix_impact_events_owner_occurred",
            ["owner_user_id", "occurred_at"],
            unique=False,
        )

    op.create_index(
        "uq_impact_events_owner_idempotency",
        "impact_events",
        ["owner_user_id", "idempotency_key"],
        unique=True,
        sqlite_where=sa.text("owner_user_id IS NOT NULL AND idempotency_key IS NOT NULL"),
        postgresql_where=sa.text("owner_user_id IS NOT NULL AND idempotency_key IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_impact_events_owner_idempotency", table_name="impact_events")

    with op.batch_alter_table("impact_events") as batch_op:
        batch_op.drop_index("ix_impact_events_owner_occurred")
        batch_op.drop_constraint("fk_impact_events_owner_user_id", type_="foreignkey")
        batch_op.drop_column("owner_user_id")
        batch_op.create_unique_constraint("uq_impact_events_idempotency_key", ["idempotency_key"])

    with op.batch_alter_table("household_profiles") as batch_op:
        batch_op.drop_index("ix_household_profiles_owner_user_id")
        batch_op.drop_constraint("fk_household_profiles_owner_user_id", type_="foreignkey")
        batch_op.drop_column("owner_user_id")

    op.drop_index("ix_auth_verification_tokens_user_id", table_name="auth_verification_tokens")
    op.drop_index("ix_auth_verification_tokens_hash", table_name="auth_verification_tokens")
    op.drop_table("auth_verification_tokens")

    op.drop_index("ix_auth_sessions_family_id", table_name="auth_sessions")
    op.drop_index("ix_auth_sessions_user_id", table_name="auth_sessions")
    op.drop_index("ix_auth_sessions_token_hash", table_name="auth_sessions")
    op.drop_table("auth_sessions")

    op.drop_index("ix_users_email", table_name="users")
    op.drop_table("users")
