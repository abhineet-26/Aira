from collections.abc import Iterator
from pathlib import Path

from fastapi.testclient import TestClient
import pytest

from app.core.config import Settings
from app.main import create_app


@pytest.fixture
def test_settings(tmp_path: Path) -> Settings:
    db_file = tmp_path / "test_aira.db"
    return Settings(
        env="test",
        log_level="WARNING",
        database_url=f"sqlite:///{db_file}",
        cors_origins=["http://localhost:3000", "http://localhost:5173"],
        _env_file=None,
    )


@pytest.fixture
def client(test_settings: Settings) -> Iterator[TestClient]:
    app = create_app(settings=test_settings)
    with TestClient(app) as test_client:
        yield test_client
