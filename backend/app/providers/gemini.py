import json
import logging
from typing import Any, Protocol

import httpx2
from pydantic import ValidationError

from app.providers.base import (
    ProviderAuthError,
    ProviderError,
    ProviderMalformedResponseError,
    ProviderRateLimitError,
    ProviderTimeoutError,
)
from app.schemas.assistant import GeminiStructuredExplanation

logger = logging.getLogger("aira.providers.gemini")

GEMINI_INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1/interactions"
DEFAULT_GEMINI_MODEL = "gemini-4-hydrogen"


class AssistantModelProvider(Protocol):
    """Contract for generating bounded, structured explanations over verified context."""

    async def explain(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        response_schema: dict[str, Any],
    ) -> GeminiStructuredExplanation:
        """Return a validated structured explanation or raise a typed ProviderError."""


def _extract_text_from_content(content: object) -> list[str]:
    parts: list[str] = []
    if isinstance(content, str):
        cleaned = content.strip()
        if cleaned:
            parts.append(cleaned)
        return parts

    if isinstance(content, list):
        for item in content:
            if isinstance(item, str):
                cleaned = item.strip()
                if cleaned:
                    parts.append(cleaned)
            elif isinstance(item, dict):
                item_type = item.get("type")
                if item_type in (None, "text") and isinstance(item.get("text"), str):
                    cleaned = item["text"].strip()
                    if cleaned:
                        parts.append(cleaned)
    elif isinstance(content, dict) and isinstance(content.get("text"), str):
        cleaned = content["text"].strip()
        if cleaned:
            parts.append(cleaned)
    return parts


def _extract_model_output_text(payload: dict[str, Any]) -> str:
    """Extract text from Gemini Interactions API `steps` or `outputs` payload shapes."""
    collected: list[str] = []

    steps = payload.get("steps")
    if isinstance(steps, list):
        for step in steps:
            if not isinstance(step, dict):
                continue
            if step.get("type") == "model_output":
                collected.extend(_extract_text_from_content(step.get("content")))

    if not collected:
        outputs = payload.get("outputs")
        if isinstance(outputs, list):
            for output in outputs:
                if not isinstance(output, dict):
                    continue
                output_type = output.get("type")
                if output_type == "text" and isinstance(output.get("text"), str):
                    cleaned = output["text"].strip()
                    if cleaned:
                        collected.append(cleaned)
                elif output_type == "model_output":
                    collected.extend(_extract_text_from_content(output.get("content")))
                elif output_type is None and "content" in output:
                    collected.extend(_extract_text_from_content(output.get("content")))

    return "\n".join(collected).strip()


class GeminiInteractionsProvider:
    """Google Gemini Interactions REST API v1 provider over httpx2."""

    provider_name = "gemini"

    def __init__(
        self,
        client: httpx2.AsyncClient,
        api_key: str | None = None,
        model: str = DEFAULT_GEMINI_MODEL,
        timeout_seconds: float = 12.0,
        max_output_tokens: int = 512,
        endpoint_url: str = GEMINI_INTERACTIONS_URL,
    ) -> None:
        self._client = client
        self._api_key = api_key.strip() if api_key else None
        self.model = model
        self._timeout_seconds = timeout_seconds
        self._max_output_tokens = max_output_tokens
        self._endpoint_url = endpoint_url

    async def explain(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        response_schema: dict[str, Any],
    ) -> GeminiStructuredExplanation:
        if not self._api_key:
            raise ProviderAuthError(self.provider_name, "GEMINI_API_KEY is not configured.")

        request_body = {
            "model": self.model,
            "input": user_prompt,
            "system_instruction": system_instruction,
            "store": False,
            "generation_config": {
                "temperature": 0.2,
                "max_output_tokens": self._max_output_tokens,
            },
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": response_schema,
            },
        }
        headers = {
            "x-goog-api-key": self._api_key,
            "Content-Type": "application/json",
        }

        try:
            response = await self._client.post(
                self._endpoint_url,
                headers=headers,
                json=request_body,
                timeout=self._timeout_seconds,
            )
        except httpx2.TimeoutException as exc:
            logger.warning("Gemini request timed out model=%s", self.model)
            raise ProviderTimeoutError(
                self.provider_name, f"{self.provider_name} request timed out"
            ) from exc
        except httpx2.HTTPError as exc:
            logger.warning(
                "Gemini transport failure model=%s error=%s",
                self.model,
                exc.__class__.__name__,
            )
            raise ProviderError(
                self.provider_name,
                f"{self.provider_name} transport error: {exc.__class__.__name__}",
            ) from exc

        if response.status_code == 429:
            logger.warning("Gemini rate limit exceeded model=%s", self.model)
            raise ProviderRateLimitError(
                self.provider_name, f"{self.provider_name} rate limit exceeded"
            )
        if response.status_code in (401, 403):
            logger.warning("Gemini authentication rejected status=%s", response.status_code)
            raise ProviderAuthError(
                self.provider_name, f"{self.provider_name} authentication failed"
            )
        if response.status_code >= 400:
            logger.warning("Gemini upstream error status=%s", response.status_code)
            raise ProviderError(
                self.provider_name, f"{self.provider_name} returned HTTP {response.status_code}"
            )

        try:
            payload = response.json()
        except ValueError as exc:
            raise ProviderMalformedResponseError(
                self.provider_name, f"{self.provider_name} returned invalid JSON"
            ) from exc

        if not isinstance(payload, dict):
            raise ProviderMalformedResponseError(
                self.provider_name, f"{self.provider_name} returned non-object JSON payload"
            )

        raw_text = _extract_model_output_text(payload)
        if not raw_text:
            raise ProviderMalformedResponseError(
                self.provider_name, f"{self.provider_name} returned empty model_output text"
            )

        try:
            structured_payload = json.loads(raw_text)
        except ValueError as exc:
            raise ProviderMalformedResponseError(
                self.provider_name, f"{self.provider_name} model_output was not valid JSON"
            ) from exc

        if not isinstance(structured_payload, dict):
            raise ProviderMalformedResponseError(
                self.provider_name, f"{self.provider_name} model_output JSON must be an object"
            )

        try:
            return GeminiStructuredExplanation.model_validate(structured_payload)
        except ValidationError as exc:
            raise ProviderMalformedResponseError(
                self.provider_name,
                f"{self.provider_name} model_output failed structured schema validation",
            ) from exc
