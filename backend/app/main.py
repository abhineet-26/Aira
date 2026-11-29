from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
import logging
from pathlib import Path
import re
import time
import uuid

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
import httpx2

from app.api.v1.router import build_api_v1_router
from app.core.config import Settings, get_settings
from app.core.errors import register_exception_handlers
from app.core.logging import configure_logging, request_id_ctx
from app.core.rate_limit import build_rate_limiter
from app.db.session import create_db_engine, create_session_factory, init_db
from app.providers.cpcb import CpcbDataGovProvider
from app.providers.gemini import GeminiInteractionsProvider
from app.providers.open_meteo import OpenMeteoForecastProvider, OpenMeteoGeocodingProvider
from app.providers.openaq import OpenAqV3Provider
from app.services.assistant import AssistantService
from app.services.email import InMemoryEmailProvider, MetadataOnlyEmailProvider
from app.services.environmental import EnvironmentalDataService

_REQUEST_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_REPO_ROOT = Path(__file__).resolve().parents[2]
_STATIC_ASSET_SUFFIXES = frozenset(
    {
        ".js",
        ".mjs",
        ".css",
        ".map",
        ".png",
        ".jpg",
        ".jpeg",
        ".webp",
        ".gif",
        ".svg",
        ".ico",
        ".woff",
        ".woff2",
        ".ttf",
        ".json",
        ".txt",
        ".xml",
    }
)
logger = logging.getLogger("aira.http")


def _resolve_request_id(raw_header: str | None) -> str:
    if raw_header and _REQUEST_ID_PATTERN.fullmatch(raw_header.strip()):
        return raw_header.strip()
    return uuid.uuid4().hex


def create_app(settings: Settings | None = None) -> FastAPI:
    """Construct and configure the FastAPI application instance."""
    resolved_settings = settings or get_settings()
    if resolved_settings.env == "production" and not resolved_settings.is_postgresql:
        raise RuntimeError(
            "AIRA_ENV='production' requires a PostgreSQL AIRA_DATABASE_URL; "
            "SQLite and ephemeral local databases are prohibited in production."
        )
    configure_logging(resolved_settings.log_level)

    @asynccontextmanager
    async def lifespan(app_instance: FastAPI) -> AsyncIterator[None]:
        engine = create_db_engine(resolved_settings.database_url)
        if resolved_settings.env == "production":
            # Production must never execute runtime create_all() or race DDL across workers.
            # Schema upgrades run out-of-band via `alembic upgrade head` before app startup.
            logger.info(
                "Skipping runtime schema DDL in production; run Alembic migrations before startup"
            )
        else:
            init_db(engine)
        http_client = httpx2.AsyncClient(
            headers={"User-Agent": "AiraCleanAirCompanion/0.1"},
            follow_redirects=False,
        )
        cpcb_key = (
            resolved_settings.data_gov_in_api_key.get_secret_value()
            if resolved_settings.data_gov_in_api_key
            else None
        )
        openaq_key = (
            resolved_settings.openaq_api_key.get_secret_value()
            if resolved_settings.openaq_api_key
            else None
        )
        gemini_key = (
            resolved_settings.gemini_api_key.get_secret_value()
            if resolved_settings.gemini_api_key
            else None
        )
        environmental_service = EnvironmentalDataService(
            geocoder=OpenMeteoGeocodingProvider(
                http_client,
                timeout_seconds=resolved_settings.provider_timeout_seconds,
            ),
            forecast_provider=OpenMeteoForecastProvider(
                http_client,
                timeout_seconds=resolved_settings.provider_timeout_seconds,
                stale_threshold_minutes=resolved_settings.forecast_stale_minutes,
            ),
            ground_providers=[
                CpcbDataGovProvider(
                    http_client,
                    api_key=cpcb_key,
                    timeout_seconds=resolved_settings.provider_timeout_seconds,
                    stale_threshold_minutes=resolved_settings.observation_stale_minutes,
                ),
                OpenAqV3Provider(
                    http_client,
                    api_key=openaq_key,
                    timeout_seconds=resolved_settings.provider_timeout_seconds,
                    stale_threshold_minutes=resolved_settings.observation_stale_minutes,
                ),
            ],
            geocode_cache_ttl_seconds=resolved_settings.geocode_cache_ttl_seconds,
            observation_cache_ttl_seconds=resolved_settings.observation_cache_ttl_seconds,
            forecast_cache_ttl_seconds=resolved_settings.forecast_cache_ttl_seconds,
            observation_stale_minutes=resolved_settings.observation_stale_minutes,
            forecast_stale_minutes=resolved_settings.forecast_stale_minutes,
        )
        allow_live_gemini = bool(gemini_key) and (
            resolved_settings.env != "production"
            or resolved_settings.gemini_public_access_mode == "upstream_gateway_enforced"
        )
        assistant_provider = (
            GeminiInteractionsProvider(
                http_client,
                api_key=gemini_key,
                model=resolved_settings.gemini_model,
                timeout_seconds=resolved_settings.gemini_timeout_seconds,
                max_output_tokens=resolved_settings.gemini_max_output_tokens,
            )
            if allow_live_gemini
            else None
        )
        assistant_service = AssistantService(
            model_provider=assistant_provider,
            model_name=resolved_settings.gemini_model,
        )

        app_instance.state.db_engine = engine
        app_instance.state.session_factory = create_session_factory(engine)
        app_instance.state.http_client = http_client
        app_instance.state.environmental_service = environmental_service
        app_instance.state.assistant_service = assistant_service
        app_instance.state.rate_limiter = build_rate_limiter(resolved_settings)
        if getattr(app_instance.state, "email_provider", None) is None:
            app_instance.state.email_provider = (
                InMemoryEmailProvider()
                if resolved_settings.env == "test"
                else MetadataOnlyEmailProvider()
            )
        logger.info(
            "Aira backend initialized",
            extra={"environment": resolved_settings.env},
        )
        try:
            yield
        finally:
            await http_client.aclose()
            engine.dispose()
            logger.info("Aira backend shutdown complete")

    is_prod = resolved_settings.env == "production"
    application = FastAPI(
        title=resolved_settings.app_name,
        version=resolved_settings.app_version,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
        lifespan=lifespan,
    )
    application.state.settings = resolved_settings

    application.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origins,
        allow_credentials=resolved_settings.cors_allow_credentials,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-Request-ID", "X-CSRF-Token"],
        expose_headers=["X-Request-ID"],
    )

    dist_root = (
        Path(resolved_settings.frontend_dist_dir).expanduser().resolve()
        if resolved_settings.frontend_dist_dir
        else (_REPO_ROOT / "dist").resolve()
    )

    def _resolve_spa_response(request: Request) -> Response | None:
        if request.method not in ("GET", "HEAD"):
            return None
        cleaned = request.url.path.strip("/")
        if cleaned == "api" or cleaned.startswith("api/"):
            return None
        if cleaned in ("docs", "redoc", "openapi.json") or cleaned.startswith(("docs/", "redoc/")):
            return None

        index_html = dist_root / "index.html"
        if not dist_root.is_dir() or not index_html.is_file():
            return None

        if cleaned:
            candidate = (dist_root / cleaned).resolve()
            if not candidate.is_relative_to(dist_root):
                return None
            if candidate.is_file():
                cache_header = (
                    "public, max-age=31536000, immutable"
                    if cleaned.startswith("assets/")
                    else "no-cache"
                )
                return FileResponse(candidate, headers={"Cache-Control": cache_header})
            if (
                cleaned.startswith(("assets/", "src/assets/"))
                or Path(cleaned).suffix.lower() in _STATIC_ASSET_SUFFIXES
            ):
                return None

        return FileResponse(index_html, headers={"Cache-Control": "no-cache"})

    @application.middleware("http")
    async def request_context_middleware(
        request: Request,
        call_next: Callable[[Request], Awaitable[Response]],
    ) -> Response:
        req_id = _resolve_request_id(request.headers.get("X-Request-ID"))
        request.state.request_id = req_id
        token = request_id_ctx.set(req_id)
        start = time.perf_counter()
        try:
            response = await call_next(request)
            if response.status_code == 404 and request.scope.get("route") is None:
                spa_response = _resolve_spa_response(request)
                if spa_response is not None:
                    response = spa_response
        finally:
            request_id_ctx.reset(token)

        elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
        response.headers["X-Request-ID"] = req_id
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        logger.info(
            "Request completed in %.2fms",
            elapsed_ms,
            extra={
                "request_id": req_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
            },
        )
        return response

    enable_authenticated_routes = (not is_prod) or resolved_settings.is_auth_configured
    register_exception_handlers(application)
    application.include_router(
        build_api_v1_router(
            include_auth=enable_authenticated_routes,
            include_household=enable_authenticated_routes,
            include_impact=enable_authenticated_routes,
        )
    )
    return application


app = create_app()
