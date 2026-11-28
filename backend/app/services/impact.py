from datetime import date, datetime, time, timedelta, timezone
import hashlib
import json
import logging
from typing import Any
import uuid
from zoneinfo import ZoneInfo

from fastapi import status
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.db.models import ImpactEventRecord
from app.repositories.impact import ImpactRepository
from app.schemas.impact import (
    IMPACT_METHOD_VERSION,
    FactorProvenanceResponse,
    ImpactDerivedEstimatesResponse,
    ImpactEventCreateRequest,
    ImpactPeriodTotalsResponse,
    ImpactReceiptResponse,
    ImpactReceiptsListResponse,
    ImpactRhythmDayBucketResponse,
    ImpactRhythmResponse,
    ImpactUserFactsResponse,
    ReceiptPeriod,
    validate_iana_timezone,
)
from app.services.impact_factors import evaluate_impact_event

logger = logging.getLogger("aira.impact")


def _to_utc_aware(value: datetime) -> datetime:
    if value.tzinfo is None or value.utcoffset() is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _compute_request_fingerprint(
    payload: ImpactEventCreateRequest,
    *,
    occurred_at_utc: datetime,
    action_domain: str,
) -> str:
    canonical = {
        "confirmed_completed": True,
        "event_type": payload.event_type,
        "action_domain": action_domain,
        "occurred_at_utc": occurred_at_utc.isoformat(),
        "timezone": payload.timezone,
        "household_id": payload.household_id,
        "structured_inputs": payload.to_structured_inputs(),
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _record_to_receipt(
    record: ImpactEventRecord,
    *,
    idempotent_replay: bool = False,
) -> ImpactReceiptResponse:
    audit: dict[str, Any] = dict(record.calculation_audit or {})
    provenance_raw = audit.get("factor_provenance") or []
    factor_provenance = [FactorProvenanceResponse.model_validate(item) for item in provenance_raw]
    occurred_at_utc = _to_utc_aware(record.occurred_at)
    recorded_at_utc = _to_utc_aware(record.recorded_at)

    return ImpactReceiptResponse(
        id=record.id,
        household_id=record.household_id,
        idempotency_key=record.idempotency_key,
        idempotent_replay=idempotent_replay,
        event_type=record.event_type,  # type: ignore[arg-type]
        action_domain=record.action_domain,  # type: ignore[arg-type]
        confirmed_completed=True,
        occurred_at=occurred_at_utc,
        recorded_at=recorded_at_utc,
        event_timezone=record.event_timezone,
        local_date=record.local_date,
        quantification_status=record.quantification_status,  # type: ignore[arg-type]
        avoided_emissions_kg_co2=record.avoided_emissions_kg_co2,
        hours_shifted=record.hours_shifted,
        factor_id=record.factor_id,
        method_version=record.method_version,
        user_facts=ImpactUserFactsResponse(
            occurred_at=occurred_at_utc,
            event_timezone=record.event_timezone,
            local_date=record.local_date,
            structured_inputs=dict(record.structured_inputs or {}),
        ),
        derived_estimates=ImpactDerivedEstimatesResponse(
            quantification_status=record.quantification_status,  # type: ignore[arg-type]
            avoided_emissions_kg_co2=record.avoided_emissions_kg_co2,
            avoided_emissions_unit=(
                "kg CO₂" if record.avoided_emissions_kg_co2 is not None else None
            ),
            hours_shifted=record.hours_shifted,
            hours_shifted_unit="hours" if record.hours_shifted is not None else None,
            formula=str(audit.get("formula", "")),
            method_version=record.method_version,
            unavailable_reason=audit.get("unavailable_reason"),
            assumptions=list(audit.get("assumptions") or []),
            scope_boundary_notice=str(audit.get("scope_boundary_notice", "")),
        ),
        unavailable_fields=list(audit.get("unavailable_fields") or []),
        factor_provenance=factor_provenance,
    )


def _validate_query_params(
    *,
    tz_name: str,
    as_of: datetime | None,
    household_id: str | None,
) -> tuple[str, ZoneInfo, datetime, str | None]:
    try:
        validated_tz = validate_iana_timezone(tz_name)
    except ValueError as exc:
        raise AppError(
            code="validation_error",
            message=str(exc),
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        ) from exc

    if as_of is not None and (as_of.tzinfo is None or as_of.utcoffset() is None):
        raise AppError(
            code="validation_error",
            message="as_of must be timezone-aware (explicit offset or UTC).",
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        )
    resolved_as_of = (as_of or datetime.now(timezone.utc)).astimezone(timezone.utc)

    normalized_household_id: str | None = None
    if household_id is not None:
        try:
            normalized_household_id = str(uuid.UUID(household_id.strip()))
        except ValueError as exc:
            raise AppError(
                code="validation_error",
                message="household_id must be a valid UUID string.",
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            ) from exc

    return validated_tz, ZoneInfo(validated_tz), resolved_as_of, normalized_household_id


def _aggregate_totals(records: list[ImpactEventRecord]) -> ImpactPeriodTotalsResponse:
    exposure_count = 0
    emissions_count = 0
    hours_shifted_sum = 0.0
    quantified_emissions_count = 0
    unquantified_events_count = 0
    unquantified_emissions_count = 0
    avoided_sum = 0.0

    for record in records:
        if record.action_domain == "exposure_protection":
            exposure_count += 1
        elif record.action_domain == "emissions_reduction":
            emissions_count += 1

        if record.hours_shifted is not None:
            hours_shifted_sum += record.hours_shifted

        if record.quantification_status == "unquantified":
            unquantified_events_count += 1
            if record.action_domain == "emissions_reduction":
                unquantified_emissions_count += 1
        elif (
            record.quantification_status == "quantified"
            and record.action_domain == "emissions_reduction"
            and record.avoided_emissions_kg_co2 is not None
        ):
            quantified_emissions_count += 1
            avoided_sum += record.avoided_emissions_kg_co2

    return ImpactPeriodTotalsResponse(
        total_confirmed_actions=len(records),
        exposure_protection_count=exposure_count,
        emissions_reduction_count=emissions_count,
        hours_shifted=round(hours_shifted_sum, 2),
        quantified_emissions_events_count=quantified_emissions_count,
        unquantified_events_count=unquantified_events_count,
        unquantified_emissions_events_count=unquantified_emissions_count,
        quantified_avoided_emissions_kg_co2=(
            round(avoided_sum, 4) if quantified_emissions_count > 0 else None
        ),
        method_version=IMPACT_METHOD_VERSION,
    )


class ImpactService:
    """Application service for confirmed action impact tracking with strict provenance."""

    def __init__(self, repository: ImpactRepository | None = None) -> None:
        self._repository = repository or ImpactRepository()

    def record_event(
        self,
        session: Session,
        payload: ImpactEventCreateRequest,
        *,
        owner_user_id: str,
    ) -> tuple[ImpactReceiptResponse, bool]:
        if payload.household_id is not None and not self._repository.household_exists_for_owner(
            session,
            payload.household_id,
            owner_user_id=owner_user_id,
        ):
            raise AppError(
                code="household_not_found",
                message=f"Household profile '{payload.household_id}' was not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )

        outcome = evaluate_impact_event(payload)
        occurred_at_utc = payload.occurred_at.astimezone(timezone.utc)
        local_date = payload.occurred_at.astimezone(ZoneInfo(payload.timezone)).date().isoformat()
        fingerprint = _compute_request_fingerprint(
            payload,
            occurred_at_utc=occurred_at_utc,
            action_domain=outcome.action_domain,
        )

        if payload.idempotency_key is not None:
            existing = self._repository.get_by_idempotency_key(
                session,
                payload.idempotency_key,
                owner_user_id=owner_user_id,
            )
            if existing is not None:
                if existing.request_fingerprint != fingerprint:
                    raise AppError(
                        code="impact_idempotency_conflict",
                        message=(
                            "Idempotency key was already used with different event parameters."
                        ),
                        status_code=status.HTTP_409_CONFLICT,
                    )
                logger.info(
                    "Replayed impact receipt id=%s event_type=%s domain=%s status=%s",
                    existing.id,
                    existing.event_type,
                    existing.action_domain,
                    existing.quantification_status,
                )
                return _record_to_receipt(existing, idempotent_replay=True), True

        structured_inputs = payload.to_structured_inputs()
        record = ImpactEventRecord(
            owner_user_id=owner_user_id,
            household_id=payload.household_id,
            idempotency_key=payload.idempotency_key,
            request_fingerprint=fingerprint,
            event_type=payload.event_type,
            action_domain=outcome.action_domain,
            confirmed_completed=True,
            occurred_at=occurred_at_utc,
            event_timezone=payload.timezone,
            local_date=local_date,
            quantification_status=outcome.quantification_status,
            avoided_emissions_kg_co2=outcome.avoided_emissions_kg_co2,
            hours_shifted=outcome.hours_shifted,
            distance_km=payload.distance_km,
            shifted_minutes=payload.shifted_minutes,
            duration_minutes=payload.duration_minutes,
            factor_id=outcome.factor_id,
            method_version=outcome.method_version,
            structured_inputs=structured_inputs,
            calculation_audit={
                "formula": outcome.formula,
                "unavailable_reason": outcome.unavailable_reason,
                "unavailable_fields": outcome.unavailable_fields,
                "assumptions": outcome.assumptions,
                "scope_boundary_notice": outcome.scope_boundary_notice,
                "factor_provenance": [fp.model_dump() for fp in outcome.factor_provenance],
            },
        )

        persisted, is_replay = self._repository.create_event(session, record)
        if is_replay and persisted.request_fingerprint != fingerprint:
            raise AppError(
                code="impact_idempotency_conflict",
                message="Idempotency key was already used with different event parameters.",
                status_code=status.HTTP_409_CONFLICT,
            )

        logger.info(
            "Recorded impact receipt id=%s event_type=%s domain=%s status=%s replay=%s",
            persisted.id,
            persisted.event_type,
            persisted.action_domain,
            persisted.quantification_status,
            is_replay,
        )
        return _record_to_receipt(persisted, idempotent_replay=is_replay), is_replay

    def list_receipts(
        self,
        session: Session,
        *,
        owner_user_id: str,
        period: ReceiptPeriod = "week",
        tz_name: str = "Asia/Kolkata",
        as_of: datetime | None = None,
        household_id: str | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> ImpactReceiptsListResponse:
        validated_tz, tz_info, resolved_as_of, normalized_household_id = _validate_query_params(
            tz_name=tz_name,
            as_of=as_of,
            household_id=household_id,
        )
        if normalized_household_id is not None and not self._repository.household_exists_for_owner(
            session,
            normalized_household_id,
            owner_user_id=owner_user_id,
        ):
            raise AppError(
                code="household_not_found",
                message=f"Household profile '{normalized_household_id}' was not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        as_of_local_date = resolved_as_of.astimezone(tz_info).date()

        start_utc: datetime | None = None
        end_utc: datetime | None = None
        start_date_str: str | None = None
        end_date_str: str | None = None

        if period in ("today", "week"):
            start_local_date = (
                as_of_local_date
                if period == "today"
                else as_of_local_date - timedelta(days=6)
            )
            start_utc = datetime.combine(start_local_date, time.min, tzinfo=tz_info).astimezone(
                timezone.utc
            )
            end_utc = datetime.combine(
                as_of_local_date + timedelta(days=1), time.min, tzinfo=tz_info
            ).astimezone(timezone.utc)
            start_date_str = start_local_date.isoformat()
            end_date_str = as_of_local_date.isoformat()

        records = self._repository.list_events(
            session,
            owner_user_id=owner_user_id,
            start_utc=start_utc,
            end_utc=end_utc,
            household_id=normalized_household_id,
        )
        totals = _aggregate_totals(records)
        paged = records[offset : offset + limit]

        logger.info(
            "Listed impact receipts period=%s tz=%s total=%d returned=%d",
            period,
            validated_tz,
            len(records),
            len(paged),
        )
        return ImpactReceiptsListResponse(
            period=period,
            timezone=validated_tz,
            as_of=resolved_as_of,
            window_start_local_date=start_date_str,
            window_end_local_date=end_date_str,
            total_matching_items=len(records),
            items=[_record_to_receipt(row) for row in paged],
            totals=totals,
        )

    def get_rhythm(
        self,
        session: Session,
        *,
        owner_user_id: str,
        days: int = 7,
        tz_name: str = "Asia/Kolkata",
        as_of: datetime | None = None,
        household_id: str | None = None,
    ) -> ImpactRhythmResponse:
        validated_tz, tz_info, resolved_as_of, normalized_household_id = _validate_query_params(
            tz_name=tz_name,
            as_of=as_of,
            household_id=household_id,
        )
        if normalized_household_id is not None and not self._repository.household_exists_for_owner(
            session,
            normalized_household_id,
            owner_user_id=owner_user_id,
        ):
            raise AppError(
                code="household_not_found",
                message=f"Household profile '{normalized_household_id}' was not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        end_local_date: date = resolved_as_of.astimezone(tz_info).date()
        start_local_date: date = end_local_date - timedelta(days=days - 1)
        start_utc = datetime.combine(start_local_date, time.min, tzinfo=tz_info).astimezone(
            timezone.utc
        )
        end_utc = datetime.combine(end_local_date + timedelta(days=1), time.min, tzinfo=tz_info).astimezone(
            timezone.utc
        )

        records = self._repository.list_events(
            session,
            owner_user_id=owner_user_id,
            start_utc=start_utc,
            end_utc=end_utc,
            household_id=normalized_household_id,
        )

        grouped: dict[str, list[ImpactEventRecord]] = {}
        for offset_day in range(days):
            bucket_date = (start_local_date + timedelta(days=offset_day)).isoformat()
            grouped[bucket_date] = []

        for record in records:
            bucket_date = _to_utc_aware(record.occurred_at).astimezone(tz_info).date().isoformat()
            if bucket_date in grouped:
                grouped[bucket_date].append(record)

        buckets: list[ImpactRhythmDayBucketResponse] = []
        for bucket_date, day_records in grouped.items():
            day_totals = _aggregate_totals(day_records)
            buckets.append(
                ImpactRhythmDayBucketResponse(
                    date=bucket_date,
                    total_confirmed_actions=day_totals.total_confirmed_actions,
                    exposure_protection_count=day_totals.exposure_protection_count,
                    emissions_reduction_count=day_totals.emissions_reduction_count,
                    hours_shifted=day_totals.hours_shifted,
                    quantified_emissions_events_count=day_totals.quantified_emissions_events_count,
                    unquantified_events_count=day_totals.unquantified_events_count,
                    avoided_emissions_kg_co2=day_totals.quantified_avoided_emissions_kg_co2,
                )
            )

        logger.info(
            "Computed impact rhythm days=%d tz=%s total_actions=%d",
            days,
            validated_tz,
            len(records),
        )
        return ImpactRhythmResponse(
            days=days,
            timezone=validated_tz,
            as_of=resolved_as_of,
            window_start_local_date=start_local_date.isoformat(),
            window_end_local_date=end_local_date.isoformat(),
            buckets=buckets,
            totals=_aggregate_totals(records),
        )

    def delete_event(
        self,
        session: Session,
        event_id: str,
        *,
        owner_user_id: str,
    ) -> None:
        deleted = self._repository.delete_event(
            session,
            event_id,
            owner_user_id=owner_user_id,
        )
        if not deleted:
            raise AppError(
                code="impact_event_not_found",
                message=f"Impact event '{event_id}' was not found.",
                status_code=status.HTTP_404_NOT_FOUND,
            )
        logger.info("Deleted impact receipt id=%s", event_id)
