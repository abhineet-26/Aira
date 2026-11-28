from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import Integer, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.session import (
    check_db_ready,
    create_db_engine,
    create_session_factory,
    get_db,
    init_db,
)


class _ProbeRecord(Base):
    __tablename__ = "phase1_probe_records"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    label: Mapped[str] = mapped_column(String(64), nullable=False)


def test_sqlite_engine_creates_directory_and_enables_foreign_keys(tmp_path: Path) -> None:
    db_path = tmp_path / "nested" / "dir" / "aira.db"
    engine = create_db_engine(f"sqlite:///{db_path}")
    try:
        assert db_path.parent.exists()
        init_db(engine)
        assert db_path.exists()
        assert check_db_ready(engine) is True

        with engine.connect() as conn:
            fk_enabled = conn.execute(text("PRAGMA foreign_keys")).scalar_one()
        assert fk_enabled == 1
    finally:
        engine.dispose()


def test_init_db_is_idempotent(tmp_path: Path) -> None:
    engine = create_db_engine(f"sqlite:///{tmp_path / 'idempotent.db'}")
    try:
        init_db(engine)
        init_db(engine)
        assert check_db_ready(engine) is True
    finally:
        engine.dispose()


def test_check_db_ready_returns_false_on_invalid_database() -> None:
    # Point SQLite at an existing directory path so connecting fails
    engine = create_db_engine("sqlite:////")
    try:
        assert check_db_ready(engine) is False
    finally:
        engine.dispose()


def test_get_db_commits_and_rolls_back_on_error() -> None:
    engine = create_db_engine("sqlite:///:memory:")
    init_db(engine)
    session_factory = create_session_factory(engine)
    fake_request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(session_factory=session_factory)))

    gen = get_db(fake_request)  # type: ignore[arg-type]
    session = next(gen)
    session.add(_ProbeRecord(label="persisted"))
    session.commit()
    gen.close()

    with session_factory() as verify_session:
        count = verify_session.query(_ProbeRecord).count()
    assert count == 1

    failing_gen = get_db(fake_request)  # type: ignore[arg-type]
    failing_session = next(failing_gen)
    failing_session.add(_ProbeRecord(label="rolled_back"))
    with pytest.raises(RuntimeError):
        failing_gen.throw(RuntimeError("boom"))

    with session_factory() as verify_session:
        labels = [row.label for row in verify_session.query(_ProbeRecord).all()]
    assert labels == ["persisted"]
    engine.dispose()
