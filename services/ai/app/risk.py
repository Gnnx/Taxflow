"""
Risk scoring helpers.

The authoritative detectors live in the core API (they see the database). This
module turns a feature vector into a bounded score with named drivers, which is
what lets the UI explain *why* a case is flagged rather than just showing a
number.
"""
from __future__ import annotations

from typing import Any, Dict, List

WEIGHTS: Dict[str, float] = {
    "duplicateInvoices": 25.0,
    "identicalAmountsWithinWeek": 12.0,
    "vatCreditPeriods": 14.0,
    "marginRatio": 10.0,
    "backdatedDocuments": 6.0,
    "corrections": 5.0,
    "payrollAnomalies": 12.0,
    "propertyVariances": 8.0,
    "missingSupplierVat": 8.0,
}

NOTES = {
    "duplicateInvoices": "an invoice number appears more than once for the same supplier",
    "identicalAmountsWithinWeek": "identical amounts from one supplier within a week",
    "vatCreditPeriods": "VAT credit carried forward in consecutive periods",
    "marginRatio": "expenses very close to revenue",
    "backdatedDocuments": "documents recorded long after their issue date",
    "corrections": "frequent manual corrections to extracted data",
    "payrollAnomalies": "payroll figures that do not reconcile",
    "propertyVariances": "municipal bills that differ from the recomputation",
    "missingSupplierVat": "input VAT claimed without a supplier VAT number",
}


def score(features: Dict[str, Any]) -> Dict[str, Any]:
    drivers: List[Dict[str, Any]] = []
    total = 0.0
    for key, weight in WEIGHTS.items():
        raw = features.get(key, 0) or 0
        try:
            value = float(raw)
        except (TypeError, ValueError):
            value = 0.0
        if value <= 0:
            continue
        # Diminishing returns: the fifth duplicate is not five times as alarming.
        magnitude = min(1.0, value if key not in {"marginRatio"} else 1.0)
        contribution = round(weight * magnitude, 2)
        total += contribution
        drivers.append({"code": key, "contribution": contribution, "note": NOTES.get(key, key)})

    total = min(100.0, round(total, 2))
    band = "HIGH" if total >= 70 else "MEDIUM" if total >= 50 else "LOW" if total >= 30 else "INFO"
    drivers.sort(key=lambda d: d["contribution"], reverse=True)
    return {
        "score": total,
        "band": band,
        "drivers": drivers,
        "notice": "Indicators of possible inconsistency for human review; never a finding of wrongdoing.",
    }
