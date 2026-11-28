from collections.abc import Iterator
import logging
from pathlib import Path

from fastapi import Request
from sqlalchemy import Engine, create_engine, event, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

logger = logging.getLogger("aira.db")


def normalize_database_url(database_url: str) -> str:
    """Normalize Render/libpq postgres schemes to SQLAlchemy's installed psycopg v3 driver."""
    cleaned = database_url.strip()
    if cleaned.startswith("postgres://"):
        return "postgresql+psycopg://" + cleaned[len("postgres://") :]
    if cleaned.startswith("postgresql://"):
        return "postgresql+psycopg://" + cleaned[len("postgresql://") :]
    return cleaned


def is_postgresql_database_url(database_url: str) -> bool:
    """Return True when the normalized URL targets PostgreSQL rather than SQLite."""
    normalized = normalize_database_url(database_url)
    return make_url(normalized).get_backend_name() == "postgresql"


def _ensure_sqlite_directory(database_url: str) -> None:
    """Create the parent directory for file-backed SQLite databases if missing."""
    url = make_url(database_url)
    if not url.drivername.startswith("sqlite"):
        return
    db_path = url.database
    if not db_path or db_path == ":memory:":
        return
    Path(db_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)


def create_db_engine(database_url: str) -> Engine:
    """Build a SQLAlchemy Engine configured appropriately for SQLite or PostgreSQL."""
    normalized_url = normalize_database_url(database_url)
    url = make_url(normalized_url)
    engine_kwargs: dict[str, object] = {"pool_pre_ping": True}

    if url.drivername.startswith("sqlite"):
        _ensure_sqlite_directory(normalized_url)
        engine_kwargs["connect_args"] = {"check_same_thread": False}
        if not url.database or url.database == ":memory:":
            engine_kwargs["poolclass"] = StaticPool
    else:
        # Connection pool safeguards for PostgreSQL multi-worker deployments
        engine_kwargs["pool_recycle"] = 1800
        engine_kwargs["pool_size"] = 10
        engine_kwargs["max_overflow"] = 20

    engine = create_engine(normalized_url, **engine_kwargs)

    if url.drivername.startswith("sqlite"):
        is_memory = not url.database or url.database == ":memory:"

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: object, _connection_record: object) -> None:
            cursor = dbapi_connection.cursor()  # type: ignore[attr-defined]
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.execute("PRAGMA busy_timeout=5000")
            if not is_memory:
                cursor.execute("PRAGMA journal_mode=WAL")
            cursor.close()

    return engine


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    """Create a configured SQLAlchemy sessionmaker bound to the given engine."""
    return sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)


def init_db(engine: Engine) -> None:
    """Create registered schema tables safely and record Phase 5 and Phase 7 migrations idempotently."""
    from app.db.models import apply_phase5_migrations, apply_phase7_migrations

    apply_phase5_migrations(engine)
    apply_phase7_migrations(engine)


def check_db_ready(engine: Engine) -> bool:
    """Verify database connectivity with a lightweight SELECT 1 probe."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except SQLAlchemyError as exc:
        logger.warning("Database readiness check failed: %s", exc.__class__.__name__)
        return False


def get_db(request: Request) -> Iterator[Session]:
    """FastAPI dependency yielding a scoped SQLAlchemy session per request."""
    session_factory: sessionmaker[Session] = request.app.state.session_factory
    session = session_factory()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()
