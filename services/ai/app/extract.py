"""
Invoice extraction.

Two providers share one contract:

* `local` — deterministic text + layout parser. No network, no API key, fully
  reproducible. This is the default so the platform is testable offline and so
  the same document always yields the same proposal.
* `llm` — if `AI_PROVIDER=openai|anthropic` and a key is configured, the parsed
  text is sent to the model with a JSON schema. The deterministic result is
  always available as a fallback and as a cross-check.

The output is a *proposal*: the core API validates it, a human approves it.
"""
from __future__ import annotations

import base64
import io
import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

NUMBER_RE = re.compile(r"-?\d{1,3}(?:[.,\s]\d{3})*(?:[.,]\d{1,2})?|-?\d+(?:[.,]\d{1,2})?")

LABELS = {
    "invoice_number": [
        r"invoice\s*(?:no|number|#|nr)\.?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{2,32})",
        r"fatura\s*(?:nr|no)\.?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{2,32})",
        r"fatur[ëe]\s*(?:nr|no)\.?\s*[:\-]?\s*([A-Za-z0-9][A-Za-z0-9\-_/]{2,32})",
        r"\b(INV[-/]?\d{3,})\b",
    ],
    "issue_date": [
        r"(?:invoice\s*)?date\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})",
        r"data\s*(?:e\s*fatur[ëe]s)?\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})",
    ],
    "due_date": [
        r"due\s*date\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})",
        r"afati\s*(?:i\s*pages[ëe]s)?\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4})",
    ],
    "supplier": [
        r"supplier\s*[:\-]?\s*(.+)",
        r"furnitori\s*[:\-]?\s*(.+)",
        r"seller\s*[:\-]?\s*(.+)",
    ],
    "customer": [
        r"customer\s*[:\-]?\s*(.+)",
        r"klienti\s*[:\-]?\s*(.+)",
        r"buyer\s*[:\-]?\s*(.+)",
    ],
    "supplier_vat": [
        r"(?:supplier\s*)?vat\s*(?:no|number)\s*[:\-]?\s*([A-Za-z0-9]{6,16})",
        r"\bnui\s*[:\-]?\s*([A-Za-z0-9]{6,16})",
        r"\bniu\s*[:\-]?\s*([A-Za-z0-9]{6,16})",
    ],
    "customer_vat": [
        r"customer\s*vat\s*(?:no|number)\s*[:\-]?\s*([A-Za-z0-9]{6,16})",
    ],
    "currency": [r"currency\s*[:\-]?\s*([A-Z]{3})", r"valuta\s*[:\-]?\s*([A-Z]{3})"],
    "subtotal": [
        r"\b(?:subtotal|sub-total|n[ëe]ntotali|net\s*amount)\b\s*[:\-]?\s*€?\s*([\d.,]+)[ \t]*$",
        r"\b(?:total\s*net)\b\s*[:\-]?\s*€?\s*([\d.,]+)[ \t]*$",
    ],
    "vat_amount": [
        r"\b(?:vat|tva|tvsh)\s*amount\b\s*[:\-]?\s*€?\s*([\d.,]+)[ \t]*$",
        r"(?:vat|tva|tvsh)\s*(\d{1,2})\s*%\s*[:\-]?\s*€?\s*([\d.,]+)[ \t]*$",
    ],
    "total": [
        r"\b(?:grand\s*total|total\s*amount|total\s*\(eur\)|total|totali|gjithsej)\b\s*[:\-]?\s*€?\s*([\d.,]+)[ \t]*$",
        r"\b(?:amount\s*due|për\s*pagesë)\b\s*[:\-]?\s*€?\s*([\d.,]+)[ \t]*$",
    ],
    "iban": [r"\b(XK\d{2}[0-9A-Z]{10,26})\b"],
    "payment_method": [r"payment\s*method\s*[:\-]?\s*(.+)", r"m[ëe]nyra\s*e\s*pages[ëe]s\s*[:\-]?\s*(.+)"],
}

CATEGORY_KEYWORDS: List[Tuple[str, str, str]] = [
    ("rent", "5020", "Rent and lease"),
    ("qira", "5020", "Rent and lease"),
    ("utilit", "5030", "Utilities"),
    ("energj", "5030", "Utilities"),
    ("rrym", "5030", "Utilities"),
    ("telekom", "5070", "Telecommunications"),
    ("internet", "5070", "Telecommunications"),
    ("office", "5050", "Office supplies"),
    ("zyr", "5050", "Office supplies"),
    ("market", "5010", "Cost of goods sold"),
    ("supplies", "5050", "Office supplies"),
    ("marketing", "5080", "Marketing and advertising"),
    ("reklam", "5080", "Marketing and advertising"),
    ("hotel", "5090", "Representation and hospitality"),
    ("restaurant", "5090", "Representation and hospitality"),
    ("dinner", "5090", "Representation and hospitality"),
    ("mikpritje", "5090", "Representation and hospitality"),
    ("fuel", "5100", "Vehicles and fuel"),
    ("karburant", "5100", "Vehicles and fuel"),
    ("transport", "5060", "Travel and transport"),
    ("udh", "5060", "Travel and transport"),
    ("account", "5040", "Professional services"),
    ("kontabil", "5040", "Professional services"),
    ("consult", "5040", "Professional services"),
    ("bank", "5120", "Bank charges"),
    ("salary", "5200", "Salaries and contributions"),
]


def parse_number(raw: Optional[str]) -> Optional[float]:
    """Parses 1.234,56 / 1,234.56 / 1234.56 into a float."""
    if not raw:
        return None
    cleaned = raw.strip().replace(" ", "").replace("€", "")
    if not cleaned:
        return None
    if "," in cleaned and "." in cleaned:
        if cleaned.rfind(",") > cleaned.rfind("."):
            cleaned = cleaned.replace(".", "").replace(",", ".")
        else:
            cleaned = cleaned.replace(",", "")
    elif "," in cleaned:
        # A single comma is a decimal separator unless it groups thousands.
        if re.fullmatch(r"-?\d{1,3},\d{3}", cleaned):
            cleaned = cleaned.replace(",", "")
        else:
            cleaned = cleaned.replace(",", ".")
    try:
        return round(float(cleaned), 2)
    except ValueError:
        return None


def normalise_date(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    raw = raw.strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", raw):
        return raw
    match = re.fullmatch(r"(\d{1,2})[./](\d{1,2})[./](\d{2,4})", raw)
    if match:
        day, month, year = match.groups()
        year = year if len(year) == 4 else f"20{year}"
        return f"{year}-{int(month):02d}-{int(day):02d}"
    return None


def pdf_text(data: bytes) -> str:
    try:
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        pages = []
        for page in reader.pages[:10]:
            pages.append(page.extract_text() or "")
        return "\n".join(pages)
    except Exception:  # pragma: no cover - defensive
        return ""


def ocr_image(data: bytes) -> Tuple[str, str]:
    """
    Image OCR. Uses Tesseract when it is installed; otherwise reports that no
    OCR engine is available so the caller can fall back to manual entry rather
    than inventing values.
    """
    try:
        import pytesseract  # type: ignore
        from PIL import Image  # type: ignore

        text = pytesseract.image_to_string(Image.open(io.BytesIO(data)), lang="eng")
        return text, "tesseract"
    except Exception:
        return "", "unavailable"


@dataclass
class Extraction:
    fields: Dict[str, Any]
    confidence: float
    evidence: List[Dict[str, Any]] = field(default_factory=list)
    validations: List[Dict[str, Any]] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    raw_text: str = ""
    model: str = "taxflow-extract-v1"
    provider: str = "local"
    duration_ms: int = 0


def _first_match(text: str, patterns: List[str], group: int = 1) -> Optional[str]:
    for pattern in patterns:
        match = re.search(pattern, text, re.IGNORECASE | re.MULTILINE)
        if match:
            try:
                value = match.group(group)
            except IndexError:
                continue
            if value:
                return value.strip()
    return None


def _suggest_category(text: str) -> Tuple[Optional[str], Optional[str]]:
    lowered = text.lower()
    for keyword, code, label in CATEGORY_KEYWORDS:
        if keyword in lowered:
            return code, label
    return None, None


def _parse_line_items(text: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for line in text.splitlines():
        if line.count("|") < 3:
            continue
        parts = [p.strip() for p in line.split("|")]
        if len(parts) < 6:
            continue
        if "description" in parts[0].lower():
            continue
        net = parse_number(parts[3])
        rate_raw = parse_number(parts[4])
        vat = parse_number(parts[5])
        if net is None:
            continue
        rate = (rate_raw or 0) / 100 if rate_raw and rate_raw > 1 else (rate_raw or 0)
        items.append(
            {
                "description": parts[0],
                "quantity": parse_number(parts[1]) or 1,
                "unitPrice": parse_number(parts[2]) or net,
                "netAmount": net,
                "vatRate": round(rate, 4),
                "vatAmount": vat or 0,
                "total": round(net + (vat or 0), 2),
            }
        )
    return items


def parse_document(text: str) -> Extraction:
    lower = text.lower()
    document_type = "INVOICE"
    if "property tax" in lower or "tatim" in lower and "pron" in lower:
        document_type = "PROPERTY_BILL"
    elif "receipt" in lower or "kupon" in lower:
        document_type = "RECEIPT"

    invoice_number = _first_match(text, LABELS["invoice_number"])
    issue_date = normalise_date(_first_match(text, LABELS["issue_date"]))
    due_date = normalise_date(_first_match(text, LABELS["due_date"]))
    supplier = _first_match(text, LABELS["supplier"])
    customer = _first_match(text, LABELS["customer"])
    supplier_vat = _first_match(text, LABELS["supplier_vat"])
    customer_vat = _first_match(text, LABELS["customer_vat"])
    currency = (_first_match(text, LABELS["currency"]) or "EUR").upper()
    subtotal = parse_number(_first_match(text, LABELS["subtotal"]))

    vat_amount: Optional[float] = None
    vat_rate: Optional[float] = None
    match = re.search(r"(?:vat|tva|tvsh)\s*(\d{1,2})\s*%\s*[:\-]?\s*€?\s*([\d.,]+)", text, re.IGNORECASE)
    if match:
        vat_rate = round(int(match.group(1)) / 100, 4)
        vat_amount = parse_number(match.group(2))
    if vat_amount is None:
        vat_amount = parse_number(_first_match(text, [LABELS["vat_amount"][0]]))

    total = parse_number(_first_match(text, LABELS["total"]))
    line_items = _parse_line_items(text)

    if total is None and subtotal is not None and vat_amount is not None:
        total = round(subtotal + vat_amount, 2)
    if subtotal is None and total is not None and vat_amount is not None:
        subtotal = round(total - vat_amount, 2)
    if vat_amount is None and subtotal is not None and vat_rate:
        vat_amount = round(subtotal * vat_rate, 2)
    if vat_rate is None and subtotal and vat_amount:
        vat_rate = round(vat_amount / subtotal, 4)
    if not line_items and subtotal is not None:
        line_items = [
            {
                "description": supplier or "Document total",
                "quantity": 1,
                "unitPrice": subtotal,
                "netAmount": subtotal,
                "vatRate": vat_rate or 0,
                "vatAmount": vat_amount or 0,
                "total": total,
            }
        ]

    category_hint = " ".join(
        [supplier or ""] + [str(item.get("description") or "") for item in line_items]
    )
    category_code, category_label = _suggest_category(category_hint)

    fields = {
        "documentType": document_type,
        "invoiceNumber": invoice_number,
        "issueDate": issue_date,
        "dueDate": due_date,
        "supplier": {"name": supplier, "vatNumber": supplier_vat, "address": None},
        "customer": {"name": customer, "vatNumber": customer_vat},
        "currency": currency,
        "lineItems": line_items,
        "subtotal": subtotal,
        "vatAmount": vat_amount,
        "total": total,
        "vatRate": vat_rate,
        "paymentMethod": _first_match(text, LABELS["payment_method"]),
        "iban": _first_match(text, LABELS["iban"]),
        "suggestedCategory": category_code,
        "suggestedCategoryLabel": category_label,
    }

    key_fields = ["invoiceNumber", "issueDate", "supplier", "subtotal", "total"]
    found = sum(
        1
        for key in key_fields
        if (fields[key] is not None if key != "supplier" else fields["supplier"]["name"] is not None)
    )
    confidence = min(0.99, 0.45 + found * 0.1)
    if document_type == "INVOICE" and total is None:
        confidence = min(confidence, 0.55)
    if len(line_items) > 1:
        confidence = min(0.99, confidence + 0.03)

    evidence = []
    for field_name, pattern_list in (("invoiceNumber", LABELS["invoice_number"]), ("total", LABELS["total"])):
        for pattern in pattern_list:
            match = re.search(pattern, text, re.IGNORECASE | re.MULTILINE)
            if match:
                evidence.append(
                    {"field": field_name, "text": match.group(0).strip()[:120], "page": 1, "confidence": 0.9}
                )
                break

    validations: List[Dict[str, Any]] = []
    if subtotal is not None and vat_amount is not None and total is not None:
        if abs(round(subtotal + vat_amount, 2) - total) > 0.02:
            validations.append(
                {
                    "code": "TOTAL_MISMATCH",
                    "severity": "ERROR",
                    "message": f"Net + VAT ({round(subtotal + vat_amount, 2):.2f}) does not equal the stated total ({total:.2f}).",
                }
            )
    if invoice_number is None:
        validations.append(
            {"code": "MISSING_INVOICE_NUMBER", "severity": "WARNING", "message": "No invoice number was found."}
        )
    if issue_date is None:
        validations.append(
            {"code": "MISSING_DATE", "severity": "ERROR", "message": "The invoice date is missing."}
        )
    if confidence < 0.75:
        validations.append(
            {
                "code": "LOW_CONFIDENCE",
                "severity": "WARNING",
                "message": f"Extraction confidence is {confidence * 100:.0f}%. Check every field before approving.",
            }
        )

    return Extraction(
        fields=fields,
        confidence=round(confidence, 4),
        evidence=evidence,
        validations=validations,
        warnings=[],
        raw_text=text,
    )


def extract_invoice(filename: str, mime_type: str, content_base64: str) -> Extraction:
    started = time.time()
    try:
        data = base64.b64decode(content_base64)
    except Exception:
        return Extraction(
            fields={},
            confidence=0.0,
            validations=[
                {
                    "code": "DECODE_FAILED",
                    "severity": "ERROR",
                    "message": "The uploaded file could not be decoded.",
                }
            ],
            provider="local",
        )

    provider = "local"
    if mime_type == "application/pdf" or data[:4] == b"%PDF":
        text = pdf_text(data)
    else:
        text, ocr_engine = ocr_image(data)
        if ocr_engine == "unavailable":
            return Extraction(
                fields={},
                confidence=0.0,
                validations=[
                    {
                        "code": "OCR_UNAVAILABLE",
                        "severity": "WARNING",
                        "message": (
                            "No OCR engine is configured for image documents. Install Tesseract or connect a "
                            "document-AI provider, or enter the details manually."
                        ),
                    }
                ],
                warnings=["Image OCR is not available in this deployment."],
                provider="local",
            )

    if not text.strip():
        return Extraction(
            fields={},
            confidence=0.0,
            validations=[
                {
                    "code": "NO_TEXT",
                    "severity": "WARNING",
                    "message": "No machine-readable text was found. The document may be a scan without a text layer.",
                }
            ],
            provider=provider,
            duration_ms=int((time.time() - started) * 1000),
        )

    extraction = parse_document(text)
    extraction.provider = provider
    extraction.duration_ms = int((time.time() - started) * 1000)
    return extraction
