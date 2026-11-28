from datetime import datetime, timezone
import uuid

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Engine,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
)
from sqlalchemy.engine import Dialect
from sqlalchemy.orm import Mapped, Session, mapped_column, relationship
from sqlalchemy.types import TypeDecorator

from app.db.base import Base

PHASE5_MIGRATION_VERSION = "2026.05.1"
PHASE5_MIGRATION_DESCRIPTION = (
    "Create schema_migrations, household_profiles, household_members, and indoor_observations tables."
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _new_uuid() -> str:
    return str(uuid.uuid4())


class UTCDateTime(TypeDecorator[datetime]):
    """Store datetimes normalized to UTC and re-attach UTC tzinfo on read (e.g., SQLite)."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None or value.utcoffset() is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)

    def process_result_value(self, value: datetime | None, dialect: Dialect) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None or value.utcoffset() is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class SchemaMigrationRecord(Base):
    """Applied schema version ledger for idempotent bootstrap migrations."""

    __tablename__ = "schema_migrations"

    version: Mapped[str] = mapped_column(String(32), primary_key=True)
    description: Mapped[str] = mapped_column(String(255), nullable=False)
    applied_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=_utc_now)


class HouseholdProfileRecord(Base):
    """Voluntary, data-minimized household air-quality profile."""

    __tablename__ = "household_profiles"
    __table_args__ = (
        CheckConstraint(
            "occupants_count IS NULL OR (occupants_count >= 1 AND occupants_count <= 30)",
            name="ck_household_occupants_count_range",
        ),
        Index("ix_household_profiles_created_at", "created_at"),
        Index("ix_household_profiles_onboarding_completed", "onboarding_completed"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    household_label: Mapped[str | None] = mapped_column(String(80), nullable=True)
    location_query: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    city_short: Mapped[str | None] = mapped_column(String(64), nullable=True)
    home_type: Mapped[str | None] = mapped_column(String(32), nullable=True)
    occupants_count: Mapped[int | None] = mapped_column(Integer, nullable=True)

    # Nullable tri-state booleans preserving unknown (None) vs explicit False vs True
    has_children: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    has_older_adults: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    respiratory_sensitivity: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    has_hepa_purifier: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    has_kitchen_exhaust: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    supports_cross_ventilation: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    uses_solid_fuel_or_incense: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    masks_available: Mapped[bool | None] = mapped_column(Boolean, nullable=True)

    budget_tier: Mapped[str | None] = mapped_column(String(32), nullable=True)
    commute_mode: Mapped[str | None] = mapped_column(String(32), nullable=True)
    outdoor_exercise_planned: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    outdoor_window_preference: Mapped[str | None] = mapped_column(String(32), nullable=True)

    sensitivity_tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    routine_tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    equipment_tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    excluded_categories: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)
    practical_constraints: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)

    share_aggregate_circle: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    alerts_enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    onboarding_completed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=_utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime,
        nullable=False,
        default=_utc_now,
        onupdate=_utc_now,
    )

    members: Mapped[list["HouseholdMemberRecord"]] = relationship(
        back_populates="household",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="HouseholdMemberRecord.created_at.asc()",
    )
    indoor_observations: Mapped[list["IndoorObservationRecord"]] = relationship(
        back_populates="household",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="IndoorObservationRecord.observed_at.desc(), IndoorObservationRecord.created_at.desc()",
    )


class HouseholdMemberRecord(Base):
    """Non-clinical household member role and general air-sensitivity profile."""

    __tablename__ = "household_members"
    __table_args__ = (
        CheckConstraint(
            "role_group IN ('adult', 'child', 'older_adult')",
            name="ck_household_member_role_group",
        ),
        CheckConstraint(
            "sensitivity_level IN ('standard', 'moderate', 'high')",
            name="ck_household_member_sensitivity_level",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    household_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("household_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    display_name: Mapped[str] = mapped_column(String(64), nullable=False)
    role_group: Mapped[str] = mapped_column(String(32), nullable=False)
    sensitivity_level: Mapped[str] = mapped_column(String(32), nullable=False, default="standard")
    sensitivity_tags: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)

    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=_utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        UTCDateTime,
        nullable=False,
        default=_utc_now,
        onupdate=_utc_now,
    )

    household: Mapped["HouseholdProfileRecord"] = relationship(back_populates="members")


class IndoorObservationRecord(Base):
    """Optional room-level indoor air-quality reading with explicit provenance."""

    __tablename__ = "indoor_observations"
    __table_args__ = (
        Index("ix_indoor_obs_household_observed_at", "household_id", "observed_at"),
        CheckConstraint(
            "classification IN ('measured', 'estimate', 'forecast', 'unavailable')",
            name="ck_indoor_obs_classification",
        ),
        CheckConstraint(
            "pm2_5 IS NULL OR (pm2_5 >= 0.0 AND pm2_5 <= 5000.0)",
            name="ck_indoor_obs_pm2_5_range",
        ),
        CheckConstraint(
            "pm10 IS NULL OR (pm10 >= 0.0 AND pm10 <= 5000.0)",
            name="ck_indoor_obs_pm10_range",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_uuid)
    household_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("household_profiles.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    zone_name: Mapped[str] = mapped_column(String(64), nullable=False)
    pm2_5: Mapped[float | None] = mapped_column(Float, nullable=True)
    pm10: Mapped[float | None] = mapped_column(Float, nullable=True)
    unit: Mapped[str] = mapped_column(String(16), nullable=False, default="µg/m³")
    classification: Mapped[str] = mapped_column(String(32), nullable=False, default="unavailable")
    observed_at: Mapped[datetime | None] = mapped_column(UTCDateTime, nullable=True)
    is_stale: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=_utc_now)

    household: Mapped["HouseholdProfileRecord"] = relationship(back_populates="indoor_observations")


def apply_phase5_migrations(engine: Engine) -> list[str]:
    """Idempotently create Phase 5 tables and record migration version 2026.05.1.

    Returns the list of migration versions newly applied during this call.
    """
    Base.metadata.create_all(bind=engine)
    applied_now: list[str] = []
    with Session(engine) as session:
        existing = session.get(SchemaMigrationRecord, PHASE5_MIGRATION_VERSION)
        if existing is None:
            session.add(
                SchemaMigrationRecord(
                    version=PHASE5_MIGRATION_VERSION,
                    description=PHASE5_MIGRATION_DESCRIPTION,
                    applied_at=_utc_now(),
                )
            )
            session.commit()
            applied_now.append(PHASE5_MIGRATION_VERSION)
    return applied_now
