"""Baseline Phase 5 + Phase 7 schema (PostgreSQL 16+ and SQLite compatible).

Revision ID: 20260507_0001
Revises:
Create Date: 2026-11-28 23:55:00
"""
from collections.abc import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "20260507_0001"
down_revision: str | Sequence[str] | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "schema_migrations",
        sa.Column("version", sa.String(length=32), nullable=False),
        sa.Column("description", sa.String(length=255), nullable=False),
        sa.Column("applied_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("version"),
    )

    op.create_table(
        "household_profiles",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("household_label", sa.String(length=80), nullable=True),
        sa.Column("location_query", sa.String(length=120), nullable=True),
        sa.Column("city_short", sa.String(length=64), nullable=True),
        sa.Column("home_type", sa.String(length=32), nullable=True),
        sa.Column("occupants_count", sa.Integer(), nullable=True),
        sa.Column("has_children", sa.Boolean(), nullable=True),
        sa.Column("has_older_adults", sa.Boolean(), nullable=True),
        sa.Column("respiratory_sensitivity", sa.Boolean(), nullable=True),
        sa.Column("has_hepa_purifier", sa.Boolean(), nullable=True),
        sa.Column("has_kitchen_exhaust", sa.Boolean(), nullable=True),
        sa.Column("supports_cross_ventilation", sa.Boolean(), nullable=True),
        sa.Column("uses_solid_fuel_or_incense", sa.Boolean(), nullable=True),
        sa.Column("masks_available", sa.Boolean(), nullable=True),
        sa.Column("budget_tier", sa.String(length=32), nullable=True),
        sa.Column("commute_mode", sa.String(length=32), nullable=True),
        sa.Column("outdoor_exercise_planned", sa.Boolean(), nullable=True),
        sa.Column("outdoor_window_preference", sa.String(length=32), nullable=True),
        sa.Column("sensitivity_tags", sa.JSON(), nullable=False),
        sa.Column("routine_tags", sa.JSON(), nullable=False),
        sa.Column("equipment_tags", sa.JSON(), nullable=False),
        sa.Column("excluded_categories", sa.JSON(), nullable=False),
        sa.Column("practical_constraints", sa.JSON(), nullable=False),
        sa.Column("share_aggregate_circle", sa.Boolean(), nullable=False),
        sa.Column("alerts_enabled", sa.Boolean(), nullable=False),
        sa.Column("onboarding_completed", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "occupants_count IS NULL OR (occupants_count >= 1 AND occupants_count <= 30)",
            name="ck_household_occupants_count_range",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_household_profiles_created_at",
        "household_profiles",
        ["created_at"],
        unique=False,
    )
    op.create_index(
        "ix_household_profiles_location_query",
        "household_profiles",
        ["location_query"],
        unique=False,
    )
    op.create_index(
        "ix_household_profiles_onboarding_completed",
        "household_profiles",
        ["onboarding_completed"],
        unique=False,
    )

    op.create_table(
        "household_members",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("household_id", sa.String(length=36), nullable=False),
        sa.Column("display_name", sa.String(length=64), nullable=False),
        sa.Column("role_group", sa.String(length=32), nullable=False),
        sa.Column("sensitivity_level", sa.String(length=32), nullable=False),
        sa.Column("sensitivity_tags", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "role_group IN ('adult', 'child', 'older_adult')",
            name="ck_household_member_role_group",
        ),
        sa.CheckConstraint(
            "sensitivity_level IN ('standard', 'moderate', 'high')",
            name="ck_household_member_sensitivity_level",
        ),
        sa.ForeignKeyConstraint(
            ["household_id"],
            ["household_profiles.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_household_members_household_id",
        "household_members",
        ["household_id"],
        unique=False,
    )

    op.create_table(
        "indoor_observations",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("household_id", sa.String(length=36), nullable=False),
        sa.Column("zone_name", sa.String(length=64), nullable=False),
        sa.Column("pm2_5", sa.Float(), nullable=True),
        sa.Column("pm10", sa.Float(), nullable=True),
        sa.Column("unit", sa.String(length=16), nullable=False),
        sa.Column("classification", sa.String(length=32), nullable=False),
        sa.Column("observed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_stale", sa.Boolean(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "classification IN ('measured', 'estimate', 'forecast', 'unavailable')",
            name="ck_indoor_obs_classification",
        ),
        sa.CheckConstraint(
            "pm2_5 IS NULL OR (pm2_5 >= 0.0 AND pm2_5 <= 5000.0)",
            name="ck_indoor_obs_pm2_5_range",
        ),
        sa.CheckConstraint(
            "pm10 IS NULL OR (pm10 >= 0.0 AND pm10 <= 5000.0)",
            name="ck_indoor_obs_pm10_range",
        ),
        sa.ForeignKeyConstraint(
            ["household_id"],
            ["household_profiles.id"],
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_indoor_observations_household_id",
        "indoor_observations",
        ["household_id"],
        unique=False,
    )
    op.create_index(
        "ix_indoor_obs_household_observed_at",
        "indoor_observations",
        ["household_id", "observed_at"],
        unique=False,
    )

    op.create_table(
        "impact_events",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("household_id", sa.String(length=36), nullable=True),
        sa.Column("idempotency_key", sa.String(length=128), nullable=True),
        sa.Column("request_fingerprint", sa.String(length=64), nullable=True),
        sa.Column("event_type", sa.String(length=48), nullable=False),
        sa.Column("action_domain", sa.String(length=32), nullable=False),
        sa.Column("confirmed_completed", sa.Boolean(), nullable=False),
        sa.Column("occurred_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("event_timezone", sa.String(length=64), nullable=False),
        sa.Column("local_date", sa.String(length=10), nullable=False),
        sa.Column("quantification_status", sa.String(length=24), nullable=False),
        sa.Column("avoided_emissions_kg_co2", sa.Float(), nullable=True),
        sa.Column("hours_shifted", sa.Float(), nullable=True),
        sa.Column("distance_km", sa.Float(), nullable=True),
        sa.Column("shifted_minutes", sa.Integer(), nullable=True),
        sa.Column("duration_minutes", sa.Integer(), nullable=True),
        sa.Column("factor_id", sa.String(length=128), nullable=True),
        sa.Column("method_version", sa.String(length=32), nullable=False),
        sa.Column("structured_inputs", sa.JSON(), nullable=False),
        sa.Column("calculation_audit", sa.JSON(), nullable=False),
        sa.CheckConstraint(
            "confirmed_completed IS TRUE",
            name="ck_impact_events_confirmed_only",
        ),
        sa.CheckConstraint(
            "action_domain IN ('exposure_protection', 'emissions_reduction')",
            name="ck_impact_events_action_domain",
        ),
        sa.CheckConstraint(
            "event_type IN ('indoor_source_control', 'clean_window_shift', "
            "'mask_or_route_protection', 'commute_mode_shift', 'idling_avoidance')",
            name="ck_impact_events_event_type",
        ),
        sa.CheckConstraint(
            "quantification_status IN ('quantified', 'qualitative', 'unquantified')",
            name="ck_impact_events_quantification_status",
        ),
        sa.CheckConstraint(
            "avoided_emissions_kg_co2 IS NULL OR avoided_emissions_kg_co2 >= 0.0",
            name="ck_impact_events_avoided_non_negative",
        ),
        sa.CheckConstraint(
            "hours_shifted IS NULL OR (hours_shifted >= 0.0 AND hours_shifted <= 12.0)",
            name="ck_impact_events_hours_shifted_range",
        ),
        sa.CheckConstraint(
            "distance_km IS NULL OR (distance_km > 0.0 AND distance_km <= 500.0)",
            name="ck_impact_events_distance_km_range",
        ),
        sa.CheckConstraint(
            "shifted_minutes IS NULL OR (shifted_minutes >= 5 AND shifted_minutes <= 720)",
            name="ck_impact_events_shifted_minutes_range",
        ),
        sa.CheckConstraint(
            "duration_minutes IS NULL OR (duration_minutes >= 1 AND duration_minutes <= 1440)",
            name="ck_impact_events_duration_minutes_range",
        ),
        sa.ForeignKeyConstraint(
            ["household_id"],
            ["household_profiles.id"],
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("idempotency_key", name="uq_impact_events_idempotency_key"),
    )
    op.create_index(
        "ix_impact_events_domain_occurred",
        "impact_events",
        ["action_domain", "occurred_at"],
        unique=False,
    )
    op.create_index(
        "ix_impact_events_household_occurred",
        "impact_events",
        ["household_id", "occurred_at"],
        unique=False,
    )
    op.create_index(
        "ix_impact_events_local_date",
        "impact_events",
        ["local_date"],
        unique=False,
    )
    op.create_index(
        "ix_impact_events_occurred_at",
        "impact_events",
        ["occurred_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_impact_events_occurred_at", table_name="impact_events")
    op.drop_index("ix_impact_events_local_date", table_name="impact_events")
    op.drop_index("ix_impact_events_household_occurred", table_name="impact_events")
    op.drop_index("ix_impact_events_domain_occurred", table_name="impact_events")
    op.drop_table("impact_events")

    op.drop_index("ix_indoor_obs_household_observed_at", table_name="indoor_observations")
    op.drop_index("ix_indoor_observations_household_id", table_name="indoor_observations")
    op.drop_table("indoor_observations")

    op.drop_index("ix_household_members_household_id", table_name="household_members")
    op.drop_table("household_members")

    op.drop_index("ix_household_profiles_onboarding_completed", table_name="household_profiles")
    op.drop_index("ix_household_profiles_location_query", table_name="household_profiles")
    op.drop_index("ix_household_profiles_created_at", table_name="household_profiles")
    op.drop_table("household_profiles")

    op.drop_table("schema_migrations")
