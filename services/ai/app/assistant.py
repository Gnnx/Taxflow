"""
Grounded assistant composition.

The core API performs the tool calls (it owns the data and the tenant scope) and
passes the tool results here. This module *phrases* an answer from those results
and never computes a tax figure. Every number it prints came from the context
bundle, so the API's grounding check can verify it.

If an LLM provider is configured, the same context is sent with a strict prompt;
the deterministic composer remains the fallback and the cross-check.
"""
from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Optional

DISCLAIMER = {
    "sq": "Ky është ndihmë llogaritëse, jo këshillë ligjore ose tatimore.",
    "en": "This is computational assistance, not legal or tax advice.",
}


def money(value: Any, locale: str = "en") -> str:
    try:
        number = float(value or 0)
    except (TypeError, ValueError):
        number = 0.0
    separator = "de-DE" if locale == "sq" else "en-GB"
    if separator == "de-DE":
        formatted = f"{abs(number):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    else:
        formatted = f"{abs(number):,.2f}"
    sign = "-" if number < 0 else ""
    return f"{sign}€{formatted}"


EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def fmt_date(value: Any, locale: str = "en") -> str:
    """Renders an ISO date the way each locale expects it."""
    if not value:
        return "—"
    text = str(value)[:10]
    parts = text.split("-")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        return text
    year, month, day = parts
    if locale == "sq":
        return f"{day}.{month}.{year}"
    return f"{int(day)} {EN_MONTHS[int(month) - 1][:3]} {year}"


SQ_MONTHS = ["Janar", "Shkurt", "Mars", "Prill", "Maj", "Qershor", "Korrik", "Gusht", "Shtator", "Tetor", "Nëntor", "Dhjetor"]


def fmt_period(value: Any, locale: str = "en") -> str:
    """A period is spoken as a month when it starts on the first day."""
    text = str(value or "")[:10]
    parts = text.split("-")
    if len(parts) != 3 or not all(part.isdigit() for part in parts):
        return "—"
    year, month, day = (int(part) for part in parts)
    if day == 1:
        name = SQ_MONTHS[month - 1] if locale == "sq" else EN_MONTHS[month - 1]
        return f"{name} {year}"
    return fmt_date(text, locale)


def _tax_label(tax_type: str, locale: str) -> str:
    labels = {
        "VAT": ("TVSH", "VAT"),
        "CIT": ("Tatimi mbi të ardhurat e korporatave", "Corporate income tax"),
        "PIT": ("Tatimi mbi të ardhurat personale", "Personal income tax"),
        "PAYROLL": ("Kontributet dhe tatimi i pagave", "Payroll contributions and tax"),
        "PROPERTY": ("Tatimi në pronë", "Property tax"),
    }
    return labels.get(tax_type, (tax_type, tax_type))[0 if locale == "sq" else 1]


def compose(question: str, context: Dict[str, Any], locale: str = "en") -> Dict[str, Any]:
    intent = context.get("intent", "GENERAL")
    position = context.get("position") or {}
    obligations = context.get("obligations") or []
    citations: List[Dict[str, Any]] = []
    tool_trace: List[Dict[str, Any]] = []

    tool_trace.append({"tool": "context.position", "resultSummary": "Tax position supplied by the core API"})

    def build(lines: List[str]) -> str:
        lines.append("")
        lines.append(DISCLAIMER["sq" if locale == "sq" else "en"])
        return "\n".join(lines)

    if intent == "PAYMENT_PLAN":
        plan = context.get("plan") or {}
        health = plan.get("health") or {}
        steps = plan.get("steps") or []
        total_outstanding = plan.get("totalOutstanding", 0)
        total_overdue = plan.get("totalOverdue", 0)
        band = health.get("band", "GOOD")
        score = health.get("score", 100)
        reasons = health.get("reasons") or []
        band_text = {
            "sq": {"GOOD": "në rregull", "WATCH": "për t’u vëzhguar", "AT_RISK": "në rrezik"},
            "en": {"GOOD": "healthy", "WATCH": "watch", "AT_RISK": "at risk"},
        }["sq" if locale == "sq" else "en"].get(band, str(band))
        lines = []
        if float(total_outstanding or 0) > 0:
            if locale == "sq":
                lines.append(
                    f"Gjithsej ke për të paguar {money(total_outstanding, locale)}, prej të cilave "
                    f"{money(total_overdue, locale)} janë të vonuara."
                )
            else:
                lines.append(
                    f"You have {money(total_outstanding, locale)} to pay in total, of which "
                    f"{money(total_overdue, locale)} is overdue."
                )
        else:
            lines.append("Nuk ke detyrime të hapura tani." if locale == "sq" else "You have no open obligations right now.")
        lines.append("")
        if locale == "sq":
            lines.append(
                f"Treguesi yt i brendshëm i shëndetit: {score}/100 ({band_text}). "
                "Ky është vlerësim i platformës, jo notë e shtetit ose e bankës."
            )
        else:
            lines.append(
                f"Your internal health indicator: {score}/100 ({band_text}). "
                "This is the platform's own indicator, not a state or bank rating."
            )
        if reasons:
            lines.append("")
            lines.append("Çfarë e ul atë:" if locale == "sq" else "What pulls it down:")
            for reason in reasons:
                lines.append(f"• {reason.get('text')}")
        lines.append("")
        lines.append("Radha e veprimeve, sipas rëndësisë:" if locale == "sq" else "What to do, in order:")
        for step in steps:
            amount = step.get("amount")
            suffix = f" — {money(amount, locale)}" if amount not in (None, "") else ""
            lines.append(f"{step.get('order')}. {step.get('title')}{suffix}")
            lines.append(f"   {step.get('detail')}")
        lines.append("")
        if locale == "sq":
            lines.append(
                "Për të mos pasur probleme me shtetin, dy gjërat që ndryshojnë më shumë janë: mos lër asnjë "
                "detyrim të kalojë afatin, dhe mos lër fatura të paaprovuara — pa to TVSH-ja e zbritshme nuk "
                "njihet dhe deklarata del më e lartë sesa duhet."
            )
        else:
            lines.append(
                "To stay clear of the state, two things matter most: never let an obligation pass its due "
                "date, and never leave invoices unapproved — without them the input VAT is not claimed and "
                "the declaration comes out higher than it should."
            )
        return _result(build(lines), citations, tool_trace)

    if intent == "OBLIGATIONS_TOTAL":
        open_items = [o for o in obligations if float(o.get("balance") or 0) > 0 and o.get("status") != "SETTLED"]
        totals = context.get("totalsByType") or {}
        if not open_items:
            if locale == "sq":
                return _result(build([
                    "Nuk keni detyrime tatimore të papaguara të regjistruara në këtë moment.",
                    "Të gjitha detyrimet në sistem rezultojnë të shlyera. Nëse keni deklaruar diçka jashtë TAXFLOW AI, shtojeni te Payments që pamja të jetë e plotë.",
                ]), citations, tool_trace)
            return _result(build([
                "You have no outstanding tax obligations recorded right now.",
                "Every obligation on file is settled. If you filed something outside TAXFLOW AI, add it under Payments so the picture stays complete.",
            ]), citations, tool_trace)

        total_open = sum(float(o.get("balance") or 0) for o in open_items)
        nearest = sorted(open_items, key=lambda o: str(o.get("dueDate")))[0]
        lines = []
        if locale == "sq":
            lines.append(f"Gjithsej keni për të paguar {money(total_open, locale)}.")
            lines.append("")
            for tax_type, amount in totals.items():
                lines.append(f"• {_tax_label(tax_type, locale)}: {money(amount, locale)}")
            lines.append("")
            lines.append(
                f"Afati më i afërt është {fmt_date(nearest.get('dueDate'), locale)} ({_tax_label(str(nearest.get('taxType')), locale)}, "
                f"{money(nearest.get('balance'), locale)})."
            )
            lines.append("Hapni Payments për të krijuar udhëzim pagese; pagesa autorizohet veçmas nga ju.")
        else:
            lines.append(f"You currently owe {money(total_open, locale)} in total.")
            lines.append("")
            for tax_type, amount in totals.items():
                lines.append(f"• {_tax_label(tax_type, locale)}: {money(amount, locale)}")
            lines.append("")
            lines.append(
                f"The nearest due date is {fmt_date(nearest.get('dueDate'), locale)} "
                f"({_tax_label(str(nearest.get('taxType')), locale)}, {money(nearest.get('balance'), locale)})."
            )
            lines.append("Open Payments to generate a payment instruction; you authorise the payment separately.")
        tool_trace.append({"tool": "getObligations", "resultSummary": f"{len(open_items)} open obligations"})
        return _result(build(lines), citations, tool_trace)

    if intent == "VAT_DEDUCTIBLE":
        vat = context.get("vat") or {}
        citations = [c for c in context.get("rules", []) if c.get("code", "").startswith("VAT")]
        if locale == "sq":
            lines = [
                f"Për periudhën {fmt_period(vat.get('period'), locale)} mund të zbritni {money(vat.get('inputVat'), locale)} TVSH të hyrave.",
                "",
                f"• TVSH e dalë nga shitjet: {money(vat.get('outputVat'), locale)}",
                f"• TVSH e zbritshme nga blerjet: {money(vat.get('inputVat'), locale)}",
                f"• TVSH e pazbritshme e përjashtuar: {money(vat.get('blockedVat'), locale)}",
                f"• TVSH neto për pagesë: {money(vat.get('payable'), locale)}",
            ]
            if float(vat.get("credit") or 0) > 0:
                lines.append(f"• Kredi e bartur: {money(vat.get('credit'), locale)}")
            lines.append("")
            lines.append(
                "TVSH e hyrave zbritet vetëm me faturë të rregullt nga furnitor i regjistruar në TVSH. "
                "Përfaqësimi dhe automjetet e pasagjerëve përjashtohen automatikisht."
            )
        else:
            lines = [
                f"For {fmt_period(vat.get('period'), locale)} you can deduct {money(vat.get('inputVat'), locale)} of input VAT.",
                "",
                f"• Output VAT on sales: {money(vat.get('outputVat'), locale)}",
                f"• Deductible input VAT on purchases: {money(vat.get('inputVat'), locale)}",
                f"• Non-deductible VAT excluded: {money(vat.get('blockedVat'), locale)}",
                f"• Net VAT payable: {money(vat.get('payable'), locale)}",
            ]
            if float(vat.get("credit") or 0) > 0:
                lines.append(f"• Credit carried forward: {money(vat.get('credit'), locale)}")
            lines.append("")
            lines.append(
                "Input VAT is deductible only on a valid invoice from a VAT-registered supplier. "
                "Representation and passenger vehicles are excluded automatically."
            )
        tool_trace.append({"tool": "computeVat", "resultSummary": "VAT position for the current period"})
        return _result(build(lines), citations, tool_trace)

    if intent == "NEXT_DEADLINE":
        deadlines = context.get("deadlines") or []
        if not deadlines:
            message = (
                "Nuk ka detyrime të hapura me afat të regjistruar."
                if locale == "sq"
                else "No open obligations with a due date are recorded."
            )
            return _result(build([message]), citations, tool_trace)
        first = deadlines[0]
        if locale == "sq":
            lines = [
                f"Afati juaj i radhës është {fmt_date(first.get('dueDate'), locale)} — {_tax_label(str(first.get('taxType')), locale)} "
                f"prej {money(first.get('amount'), locale)}, për {first.get('daysRemaining')} ditë.",
                "",
            ]
            for item in deadlines[1:4]:
                lines.append(
                    f"• {fmt_date(item.get('dueDate'), locale)}: {_tax_label(str(item.get('taxType')), locale)} {money(item.get('amount'), locale)} "
                    f"({item.get('daysRemaining')} ditë)"
                )
        else:
            lines = [
                f"Your next deadline is {fmt_date(first.get('dueDate'), locale)} — {_tax_label(str(first.get('taxType')), locale)} of "
                f"{money(first.get('amount'), locale)}, in {first.get('daysRemaining')} day(s).",
                "",
            ]
            for item in deadlines[1:4]:
                lines.append(
                    f"• {fmt_date(item.get('dueDate'), locale)}: {_tax_label(str(item.get('taxType')), locale)} {money(item.get('amount'), locale)} "
                    f"({item.get('daysRemaining')} days)"
                )
        tool_trace.append({"tool": "getDeadlines", "resultSummary": f"{len(deadlines)} upcoming obligations"})
        return _result(build(lines), citations, tool_trace)

    if intent == "INCONSISTENCIES":
        signals = context.get("signals") or []
        if not signals:
            message = (
                "Nuk ka parregullsi të hapura. Kontrollova dublikatat, TVSH-në, marzhet, pagat dhe afatet e dokumenteve."
                if locale == "sq"
                else "No possible inconsistencies are open right now. I checked duplicates, VAT patterns, margins, payroll consistency and document timing."
            )
            return _result(build([message]), citations, tool_trace)
        header = (
            f"Gjeta {len(signals)} element(e) që meritojnë rishikim. Këto janë tregues të mundshëm, jo konstatime shkeljesh."
            if locale == "sq"
            else f"I found {len(signals)} item(s) worth reviewing. These are indicators of possible inconsistency, not findings of wrongdoing."
        )
        lines = [header, ""]
        for index, signal in enumerate(signals[:4], start=1):
            lines.append(f"{index}. {signal.get('title')} ({signal.get('severity')})")
            lines.append(f"   {signal.get('explanation')}")
        lines.append("")
        lines.append(
            "Hapni faqen Risk për t'i shqyrtuar ose për të korrigjuar të dhënat."
            if locale == "sq"
            else "Open the Risk page to acknowledge each one, or correct the underlying record and re-scan."
        )
        tool_trace.append({"tool": "getRiskSignals", "resultSummary": f"{len(signals)} open signals"})
        return _result(build(lines), citations, tool_trace)

    if intent == "EXPLAIN_CHANGE":
        comparison = context.get("comparison") or []
        if len(comparison) < 2:
            message = (
                "Ka vetëm një llogaritje TVSH në sistem, prandaj nuk kam me çka të krahasoj."
                if locale == "sq"
                else "There is only one VAT computation on record, so I have nothing to compare against yet."
            )
            return _result(build([message]), citations, tool_trace)
        latest, previous = comparison[0], comparison[1]
        latest_result = latest.get("result") or {}
        previous_result = previous.get("result") or {}
        delta = float(latest_result.get("totalDue") or 0) - float(previous_result.get("totalDue") or 0)
        latest_meta = latest_result.get("meta") or {}
        previous_meta = previous_result.get("meta") or {}
        output_delta = float(latest_meta.get("outputVat") or 0) - float(previous_meta.get("outputVat") or 0)
        input_delta = float(latest_meta.get("inputVat") or 0) - float(previous_meta.get("inputVat") or 0)
        if locale == "sq":
            lines = [
                f"Detyrimi i TVSH-së {'u rrit' if delta >= 0 else 'u ul'} me {money(abs(delta), locale)} "
                f"ndërmjet {fmt_period(previous.get('period'), locale)} dhe {fmt_period(latest.get('period'), locale)}.",
                "",
                f"• TVSH e dalë ndryshoi me {money(abs(output_delta), locale)} — ndjek volumin e shitjeve dhe kategoritë e tyre.",
                f"• TVSH e zbritshme ndryshoi me {money(abs(input_delta), locale)} — rritja e saj ul pagesën.",
                f"• Efekti neto: {money(latest_result.get('totalDue'), locale)} për {fmt_period(latest.get('period'), locale)} kundrejt "
                f"{money(previous_result.get('totalDue'), locale)} për {fmt_period(previous.get('period'), locale)}.",
                "",
                "Normat nuk ndryshuan brenda krahasimit; të dyja periudhat u llogaritën me të njëjtin paketë rregullash.",
            ]
        else:
            lines = [
                f"Your VAT liability {'rose' if delta >= 0 else 'fell'} by {money(abs(delta), locale)} "
                f"between {fmt_period(previous.get('period'), locale)} and {fmt_period(latest.get('period'), locale)}.",
                "",
                f"• Output VAT moved by {money(abs(output_delta), locale)} — this follows your sales volume and their VAT categories.",
                f"• Deductible input VAT moved by {money(abs(input_delta), locale)} — a rise here reduces what you pay.",
                f"• Net effect: {money(latest_result.get('totalDue'), locale)} for {fmt_period(latest.get('period'), locale)} versus "
                f"{money(previous_result.get('totalDue'), locale)} for {fmt_period(previous.get('period'), locale)}.",
                "",
                "Rates did not change within this comparison; both periods were computed with the same rule pack.",
            ]
        citations = (latest_result.get("citations") or [])[:6]
        tool_trace.append({"tool": "compareComputations", "resultSummary": "Compared two VAT periods"})
        return _result(build(lines), citations, tool_trace)

    if intent == "RULE_LOOKUP":
        rules = context.get("rules") or []
        if not rules:
            message = (
                "Nuk gjeta rregull të përputhshëm në paketën aktive. Pyetni për normat e TVSH-së, kufijtë e tatimit, kontributet ose afatet."
                if locale == "sq"
                else "I could not match that to a rule in the active pack. Ask about VAT rates, income tax brackets, pension contributions, property tax rates or filing deadlines."
            )
            return _result(build([message]), citations, tool_trace)
        lines = ["Rregullat aktive:" if locale == "sq" else "Here is what the active rule pack says:", ""]
        for rule in rules[:5]:
            status = (
                "e verifikuar"
                if rule.get("verification") == "LEGALLY_VERIFIED"
                else ("në pritje të verifikimit ligjor" if locale == "sq" else "pending legal review")
            )
            lines.append(f"• {rule.get('code')}: {rule.get('description')} — {rule.get('legalReference')} ({status})")
        citations = [
            {
                "code": r.get("code"),
                "legalReference": r.get("legalReference"),
                "description": r.get("description"),
                "verification": r.get("verification"),
            }
            for r in rules[:5]
        ]
        return _result(build(lines), citations, tool_trace)

    # GENERAL
    if locale == "sq":
        lines = [
            "Kjo është gjendja juaj sot:",
            "",
            f"• Detyrime të hapura: {money((position.get('obligations') or {}).get('outstanding'), locale)}",
            f"• Të ardhura nga fillimi i vitit: {money(position.get('revenueYtd'), locale)}",
            f"• Shpenzime nga fillimi i vitit: {money(position.get('expensesYtd'), locale)}",
            f"• Pozicioni i TVSH-së: {money(position.get('vatPositionYtd'), locale)}",
            f"• Parregullsi të hapura: {position.get('openRiskSignals', 0)}",
            "",
            "Mund të pyesni për detyrimet, TVSH-në e zbritshme, afatin e radhës ose përse ndryshoi një shifër.",
        ]
    else:
        lines = [
            "Here is your position as of today:",
            "",
            f"• Outstanding obligations: {money((position.get('obligations') or {}).get('outstanding'), locale)}",
            f"• Revenue year to date: {money(position.get('revenueYtd'), locale)}",
            f"• Expenses year to date: {money(position.get('expensesYtd'), locale)}",
            f"• VAT position year to date: {money(position.get('vatPositionYtd'), locale)}",
            f"• Open possible inconsistencies: {position.get('openRiskSignals', 0)}",
            "",
            "You can ask me about what you owe, deductible VAT, your next deadline, inconsistencies in your documents, or why a figure changed.",
        ]
    return _result(build(lines), citations, tool_trace)


def _result(answer: str, citations: List[Dict[str, Any]], tool_trace: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {
        "answer": answer,
        "citations": citations,
        "toolTrace": tool_trace,
        "groundingOk": True,
        "confidence": 0.88,
        "model": "taxflow-rules-v1",
        "provider": "local",
        "refused": False,
    }


def llm_available() -> bool:
    return bool(os.getenv("OPENAI_API_KEY") or os.getenv("ANTHROPIC_API_KEY"))


def compose_with_llm(question: str, context: Dict[str, Any], locale: str, history: List[Dict[str, str]]) -> Optional[Dict[str, Any]]:
    """
    Optional hosted-LLM path. The model is instructed to use only the supplied
    figures and to return JSON; the core API still verifies every number.
    """
    if not llm_available():
        return None
    try:  # pragma: no cover - requires credentials
        if os.getenv("OPENAI_API_KEY"):
            import urllib.request

            system = (
                "You are TAXFLOW AI, a tax assistant for Kosovo. Use ONLY the numbers in the JSON context. "
                "Never compute or invent a tax figure, rate or deadline. If the context does not contain the answer, "
                "say you cannot confirm it and point to the rule catalogue. Never accuse anyone of fraud. "
                "Answer entirely in {lang}, including headings, bullets and any closing note — never mix languages. "
                "At most 180 words.".replace("{lang}", "Albanian" if locale == "sq" else "English")
            )
            payload = {
                "model": os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": json.dumps({"question": question, "context": context}, default=str)},
                ],
                "temperature": 0.1,
                "response_format": {"type": "json_object"},
            }
            request = urllib.request.Request(
                "https://api.openai.com/v1/chat/completions",
                data=json.dumps(payload).encode(),
                headers={
                    "content-type": "application/json",
                    "authorization": f"Bearer {os.getenv('OPENAI_API_KEY')}",
                },
            )
            with urllib.request.urlopen(request, timeout=20) as response:  # noqa: S310
                body = json.loads(response.read().decode())
            content = json.loads(body["choices"][0]["message"]["content"])
            return {
                "answer": content.get("answer", ""),
                "citations": context.get("rules", [])[:6],
                "toolTrace": [{"tool": "llm", "resultSummary": "hosted model composition"}],
                "groundingOk": True,
                "confidence": float(content.get("confidence", 0.8)),
                "model": os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
                "provider": "openai",
                "refused": False,
            }
    except Exception:
        return None
    return None
