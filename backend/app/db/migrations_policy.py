from dataclasses import dataclass

from sqlalchemy import Engine, inspect, text


LEGACY_UNOWNED_DATA_POLICY = (
    "Pre-authentication Phase 5/7 household_profiles and impact_events have no owner_user_id. "
    "Stage 1B ownership migrations MUST NOT silently assign unowned rows to an arbitrary registered user: "
    "legacy rows remain quarantined with owner_user_id=NULL (unreachable from user APIs) until an "
    "explicit operator script archives, deletes, or maps them under verified administrative audit."
)


@dataclass(frozen=True)
class LegacyDataInspection:
    has_alembic_version: bool
    has_legacy_schema_migrations: bool
    legacy_versions: tuple[str, ...]
    household_profiles_count: int
    impact_events_count: int
    unowned_household_count: int | None
    unowned_impact_count: int | None
    policy_summary: str


def inspect_legacy_unowned_data(engine: Engine) -> LegacyDataInspection:
    """Inspect schema state and legacy unauthenticated rows without modifying any records."""
    insp = inspect(engine)
    tables = set(insp.get_table_names())
    has_alembic = "alembic_version" in tables
    has_legacy_ledger = "schema_migrations" in tables

    legacy_versions: tuple[str, ...] = ()
    household_count = 0
    impact_count = 0
    unowned_households: int | None = None
    unowned_impacts: int | None = None

    with engine.connect() as conn:
        if has_legacy_ledger:
            rows = conn.execute(
                text("SELECT version FROM schema_migrations ORDER BY version")
            ).fetchall()
            legacy_versions = tuple(str(row[0]) for row in rows)

        if "household_profiles" in tables:
            household_count = int(
                conn.execute(text("SELECT COUNT(*) FROM household_profiles")).scalar_one()
            )
            cols = {col["name"] for col in insp.get_columns("household_profiles")}
            if "owner_user_id" in cols:
                unowned_households = int(
                    conn.execute(
                        text("SELECT COUNT(*) FROM household_profiles WHERE owner_user_id IS NULL")
                    ).scalar_one()
                )
            else:
                unowned_households = household_count

        if "impact_events" in tables:
            impact_count = int(
                conn.execute(text("SELECT COUNT(*) FROM impact_events")).scalar_one()
            )
            cols = {col["name"] for col in insp.get_columns("impact_events")}
            if "owner_user_id" in cols:
                unowned_impacts = int(
                    conn.execute(
                        text("SELECT COUNT(*) FROM impact_events WHERE owner_user_id IS NULL")
                    ).scalar_one()
                )
            else:
                unowned_impacts = impact_count

    return LegacyDataInspection(
        has_alembic_version=has_alembic,
        has_legacy_schema_migrations=has_legacy_ledger,
        legacy_versions=legacy_versions,
        household_profiles_count=household_count,
        impact_events_count=impact_count,
        unowned_household_count=unowned_households,
        unowned_impact_count=unowned_impacts,
        policy_summary=LEGACY_UNOWNED_DATA_POLICY,
    )
