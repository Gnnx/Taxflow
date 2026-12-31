"""Expense classification: deterministic keyword model over the chart of accounts."""
from __future__ import annotations

from typing import Any, Dict, List, Optional, Tuple

RULES: List[Tuple[Tuple[str, ...], str, str]] = [
    (("qira", "rent", "lease"), "5020", "Rent and lease"),
    (("rrym", "energj", "utilit", "water", "electric"), "5030", "Utilities"),
    (("telekom", "internet", "phone", "mobile"), "5070", "Telecommunications"),
    (("zyr", "office", "stationery", "printer"), "5050", "Office supplies"),
    (("market", "goods", "inventory", "wholesale", "supply"), "5010", "Cost of goods sold"),
    (("marketing", "reklam", "advert", "campaign"), "5080", "Marketing and advertising"),
    (("hotel", "restaurant", "dinner", "mikpritje", "hospitality"), "5090", "Representation and hospitality"),
    (("fuel", "karburant", "diesel", "petrol", "vehicle", "auto"), "5100", "Vehicles and fuel"),
    (("transport", "travel", "udh", "delivery", "courier"), "5060", "Travel and transport"),
    (("account", "kontabil", "audit", "consult", "legal", "advice"), "5040", "Professional services"),
    (("bank", "fee", "charge", "commission"), "5120", "Bank charges"),
    (("salary", "paga", "wage", "payroll"), "5200", "Salaries and contributions"),
]


def classify(description: str, supplier: Optional[str] = None) -> Dict[str, Any]:
    haystack = f"{description or ''} {supplier or ''}".lower()
    matches: List[Tuple[str, float, str]] = []
    for keywords, code, label in RULES:
        hits = sum(1 for keyword in keywords if keyword in haystack)
        if hits:
            matches.append((code, min(0.95, 0.55 + hits * 0.15), label))

    if not matches:
        return {
            "accountCode": "5110",
            "vatCategory": "STANDARD",
            "confidence": 0.35,
            "alternatives": [{"accountCode": "5010", "confidence": 0.2}],
        }

    matches.sort(key=lambda m: m[1], reverse=True)
    vat_category = "REDUCED" if matches[0][0] in {"5010"} and "fresh" in haystack else "STANDARD"
    return {
        "accountCode": matches[0][0],
        "vatCategory": vat_category,
        "confidence": round(matches[0][1], 2),
        "alternatives": [{"accountCode": code, "confidence": round(conf, 2)} for code, conf, _ in matches[1:4]],
    }
