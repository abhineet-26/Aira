from logging.config import fileConfig
import os

from alembic import context
from sqlalchemy import engine_from_config, event, pool, text
from sqlalchemy.engine import make_url

from app.core.config import Settings
from app.db.base import Base
import app.db.models  # noqa: F401
from app.db.session import _ensure_sqlite_directory, normalize_database_url

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata


def _resolve_database_url() -> str:
    x_args = context.get_x_argument(as_dictionary=True)
    if "db_url" in x_args and str(x_args["db_url"]).strip():
        return normalize_database_url(str(x_args["db_url"]))
    env_override = os.environ.get("AIRA_DATABASE_URL", "").strip()
    if env_override:
        return normalize_database_url(env_override)
    try:
        return normalize_database_url(Settings(_env_file=None).database_url)
    except Exception:
        fallback = config.get_main_option("sqlalchemy.url")
        if fallback:
            return normalize_database_url(fallback)
        raise


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    url = _resolve_database_url()
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    url_str = _resolve_database_url()
    parsed = make_url(url_str)
    if parsed.drivername.startswith("sqlite"):
        _ensure_sqlite_directory(url_str)

    configuration = config.get_section(config.config_ini_section, {})
    configuration["sqlalchemy.url"] = url_str

    connectable = engine_from_config(
        configuration,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
    )

    if parsed.drivername.startswith("sqlite"):
        @event.listens_for(connectable, "connect")
        def _set_sqlite_fk(dbapi_connection: object, _record: object) -> None:
            cursor = dbapi_connection.cursor()  # type: ignore[attr-defined]
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    with connectable.connect() as connection:
        context.configure(
            connection=connection,
            target_metadata=target_metadata,
            compare_type=True,
        )

        with context.begin_transaction():
            if parsed.drivername.startswith("postgresql"):
                # Transaction-scoped advisory lock works safely across direct & PgBouncer pooler
                # connections so concurrent or repeated startup migrations serialize cleanly.
                connection.execute(text("SELECT pg_advisory_xact_lock(748392014512345)"))
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
