from datetime import datetime, timedelta, timezone
import math
from typing import Any

from app.schemas.environmental import FreshnessMetadata, PollutantMeasurement

IST = timezone(timedelta(hours=5, minutes=30))

CORE_POLLUTANTS: tuple[str, ...] = ("pm2_5", "pm10", "no2", "o3", "so2", "co")

POLLUTANT_ALIASES: dict[str, str] = {
    "pm2.5": "pm2_5",
    "pm2_5": "pm2_5",
    "pm25": "pm2_5",
    "pm10": "pm10",
    "no2": "no2",
    "nitrogen_dioxide": "no2",
    "ozone": "o3",
    "o3": "o3",
    "so2": "so2",
    "sulphur_dioxide": "so2",
    "sulfur_dioxide": "so2",
    "co": "co",
    "carbon_monoxide": "co",
    "nh3": "nh3",
    "ammonia": "nh3",
    "dust": "dust",
}


def normalize_pollutant_key(raw_name: str) -> str:
    """Normalize provider pollutant names while keeping caller-supplied raw name."""
    cleaned = raw_name.strip().lower()
    return POLLUTANT_ALIASES.get(cleaned, cleaned)


def safe_float(value: Any) -> float | None:
    """Convert numeric values safely, returning None for missing, NA, or non-finite values."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped or stripped.upper() in {"NA", "N/A", "NULL", "NONE", "-"}:
            return None
        try:
            num = float(stripped)
        except ValueError:
            return None
    elif isinstance(value, (int, float)):
        num = float(value)
    else:
        return None

    return num if math.isfinite(num) else None


def parse_iso_utc(raw: str | None) -> datetime | None:
    """Parse ISO-8601 timestamp string into a UTC-aware datetime."""
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None
    if cleaned.endswith("Z"):
        cleaned = f"{cleaned[:-1]}+00:00"
    try:
        dt = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def parse_cpcb_timestamp(raw: str | None) -> datetime | None:
    """Parse CPCB timestamps (typically DD-MM-YYYY HH:MM:SS IST) into UTC-aware datetime."""
    if not raw or not isinstance(raw, str):
        return None
    cleaned = raw.strip()
    if not cleaned:
        return None

    for fmt in ("%d-%m-%Y %H:%M:%S", "%d-%m-%Y %H:%M", "%Y-%m-%d %H:%M:%S"):
        try:
            dt = datetime.strptime(cleaned, fmt).replace(tzinfo=IST)
            return dt.astimezone(timezone.utc)
        except ValueError:
            continue

    return parse_iso_utc(cleaned)


def normalize_unit(raw_unit: Any) -> str:
    """Return explicit unit string or 'unknown' when provider omits or sends NA."""
    if raw_unit is None:
        return "unknown"
    cleaned = str(raw_unit).strip()
    if not cleaned or cleaned.upper() in {"NA", "N/A", "NULL", "NONE", "-"}:
        return "unknown"
    return cleaned


def compute_freshness(
    observed_at: datetime | None,
    retrieved_at: datetime,
    stale_threshold_minutes: int,
) -> FreshnessMetadata:
    """Compute age in minutes and staleness without modifying timestamps."""
    if observed_at is None:
        return FreshnessMetadata(
            observed_at=None,
            retrieved_at=retrieved_at,
            age_minutes=None,
            is_stale=True,
            stale_threshold_minutes=stale_threshold_minutes,
        )

    obs_utc = observed_at.astimezone(timezone.utc) if observed_at.tzinfo else observed_at.replace(tzinfo=timezone.utc)
    ret_utc = retrieved_at.astimezone(timezone.utc) if retrieved_at.tzinfo else retrieved_at.replace(tzinfo=timezone.utc)
    age_minutes = max(0.0, round((ret_utc - obs_utc).total_seconds() / 60.0, 1))
    return FreshnessMetadata(
        observed_at=obs_utc,
        retrieved_at=ret_utc,
        age_minutes=age_minutes,
        is_stale=age_minutes > stale_threshold_minutes,
        stale_threshold_minutes=stale_threshold_minutes,
    )


def evaluate_station_freshness(
    pollutants: dict[str, PollutantMeasurement],
    retrieved_at: datetime,
    stale_threshold_minutes: int,
) -> tuple[FreshnessMetadata, list[str]]:
    """Evaluate per-pollutant freshness so a fresh reading never masks a stale one."""
    stale_pollutants: list[str] = []
    latest_observed: datetime | None = None
    oldest_observed: datetime | None = None

    for key, measurement in pollutants.items():
        if measurement.value is None:
            measurement.age_minutes = None
            measurement.is_stale = None
            continue

        p_fresh = compute_freshness(
            measurement.observed_at,
            retrieved_at,
            stale_threshold_minutes,
        )
        measurement.age_minutes = p_fresh.age_minutes
        measurement.is_stale = p_fresh.is_stale
        if p_fresh.is_stale:
            stale_pollutants.append(key)

        if p_fresh.observed_at is not None:
            if latest_observed is None or p_fresh.observed_at > latest_observed:
                latest_observed = p_fresh.observed_at
            if oldest_observed is None or p_fresh.observed_at < oldest_observed:
                oldest_observed = p_fresh.observed_at

    # Use oldest valid timestamp for staleness check so stale metrics are never concealed.
    bundle_freshness = compute_freshness(
        observed_at=oldest_observed or latest_observed,
        retrieved_at=retrieved_at,
        stale_threshold_minutes=stale_threshold_minutes,
    )
    if stale_pollutants:
        bundle_freshness.is_stale = True
    return bundle_freshness, sorted(stale_pollutants)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Calculate great-circle distance between two WGS-84 points in kilometers."""
    radius_km = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2) ** 2
    return round(2 * radius_km * math.atan2(math.sqrt(a), math.sqrt(1 - a)), 2)
