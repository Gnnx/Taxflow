"""
TAXFLOW AI — intelligence service (FastAPI).

Stateless by design: no database credentials, no write access, no signing keys.
Every endpoint returns a *proposal* with confidence and evidence; the core API
validates it and a human approves anything that affects a tax figure.
"""
from __future__ import annotations

import os
import time
from typing import Any, Dict, List, Optional

from fastapi import FastAPI
from pydantic import BaseModel, Field

from . import assistant, classify as classify_module, extract as extract_module, risk as risk_module

app = FastAPI(
    title="TAXFLOW AI — Intelligence Service",
    version="1.0.0",
    description="OCR, field extraction, grounded answer composition and risk scoring.",
)

PROVIDER = os.getenv("AI_PROVIDER", "local")
MODEL = os.getenv("AI_MODEL", "taxflow-extract-v1")


class ExtractRequest(BaseModel):
    tenantId: str
    filename: str
    mimeType: str
    contentBase64: str


class AssistantRequest(BaseModel):
    question: str
    context: Dict[str, Any] = Field(default_factory=dict)
    rules: List[Dict[str, Any]] = Field(default_factory=list)
    locale: str = "en"
    history: List[Dict[str, str]] = Field(default_factory=list)


class RiskRequest(BaseModel):
    tenantId: str
    features: Dict[str, float] = Field(default_factory=dict)


class ClassifyRequest(BaseModel):
    description: str
    supplier: Optional[str] = None


@app.get("/healthz")
def healthz() -> Dict[str, Any]:
    return {
        "ok": True,
        "service": "taxflow-ai",
        "provider": PROVIDER,
        "mode": "llm" if assistant.llm_available() else "deterministic",
        "model": MODEL,
        "ocr": _ocr_status(),
    }


def _ocr_status() -> str:
    try:
        import pytesseract  # type: ignore # noqa: F401

        return "tesseract"
    except Exception:
        return "pdf-text-only"


@app.post("/v1/extract/invoice")
def extract_invoice(request: ExtractRequest) -> Dict[str, Any]:
    result = extract_module.extract_invoice(request.filename, request.mimeType, request.contentBase64)
    return {
        "fields": result.fields,
        "confidence": result.confidence,
        "evidence": result.evidence,
        "validations": result.validations,
        "warnings": result.warnings,
        "rawText": result.raw_text,
        "model": result.model,
        "provider": result.provider,
        "durationMs": result.duration_ms,
    }


@app.post("/v1/assistant/answer")
def answer(request: AssistantRequest) -> Dict[str, Any]:
    started = time.time()
    context = dict(request.context or {})
    if request.rules and not context.get("rules"):
        context["rules"] = request.rules

    composed = assistant.compose_with_llm(request.question, context, request.locale, request.history)
    if composed is None:
        composed = assistant.compose(request.question, context, request.locale)

    composed["durationMs"] = int((time.time() - started) * 1000)
    return composed


@app.post("/v1/risk/score")
def risk_score(request: RiskRequest) -> Dict[str, Any]:
    return risk_module.score(request.features or {})


@app.post("/v1/classify/expense")
def classify(request: ClassifyRequest) -> Dict[str, Any]:
    return classify_module.classify(request.description, request.supplier)
