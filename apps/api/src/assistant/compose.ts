import { formatDateFor } from '../common/dates';
import { formatMoney, round2 } from '../common/money';

/**
 * The assistant's own phrasing, in the language the person is reading.
 *
 * The model (when one is configured) is asked to answer in the same language, and
 * this composer is both the fallback and the cross-check — so it has to speak
 * Albanian as well as it speaks English. Every figure it prints comes from the
 * tool results in `context`; nothing here derives a tax number.
 */
type Locale = 'sq' | 'en';

export type AssistantIntent =
  | 'OBLIGATIONS_TOTAL'
  | 'VAT_DEDUCTIBLE'
  | 'NEXT_DEADLINE'
  | 'INCONSISTENCIES'
  | 'PREPARE_DECLARATION'
  | 'EXPLAIN_CHANGE'
  | 'RULE_LOOKUP'
  | 'PAYMENT_PLAN'
  | 'GENERAL';

export const ASSISTANT_NOTICE: Record<Locale, string> = {
  sq: 'Kjo përgjigje bazohet në të dhënat e tua dhe në paketën e rregullave në fuqi. Është ndihmë llogaritëse, jo këshillë ligjore ose tatimore.',
  en: 'This answer is generated from your own records and the active rule pack. It is computational assistance, not legal or tax advice.',
};

interface PlanItem {
  taxLabel: string;
  amount: number;
  dueDate: string;
  daysLate: number;
  authority?: string;
}

interface Plan {
  totalOutstanding: number;
  totalOverdue: number;
  overdue: PlanItem[];
  dueSoon: PlanItem[];
  later: PlanItem[];
  health: {
    score: number;
    band: 'GOOD' | 'WATCH' | 'AT_RISK';
    reasons: { code: string; text: string }[];
    openSignals: number;
    highSeveritySignals: number;
    documentsAwaitingReview: number;
    unfiledPeriods: { taxType: string; periodEnd: string; label: string }[];
  };
  steps: { order: number; code: string; title: string; detail: string; amount: number | null; dueDate: string | null }[];
}

export function composeAnswer(intent: AssistantIntent, context: Record<string, unknown>, locale: Locale): string {
  const sq = locale === 'sq';
  const money = (value: unknown) => formatMoney(Number(value ?? 0), locale);
  const when = (value: unknown) => (value ? formatDateFor(String(value), locale) : '—');
  const days = (count: number) => (sq ? `${count} ditë` : `${count} day(s)`);

  const position = (context.position ?? {}) as Record<string, unknown>;
  const obligations = (context.obligations ?? []) as { taxType: string; balance: number; dueDate: string; status: string }[];

  switch (intent) {
    case 'PAYMENT_PLAN': {
      const plan = context.plan as Plan | undefined;
      if (!plan) {
        return sq
          ? 'Nuk arrita t’i lexoj detyrimet e tua tani. Provo përsëri, ose hap faqen Pagesat për listën e plotë.'
          : 'I could not read your obligations just now. Try again, or open Payments for the full list.';
      }
      const bandText =
        plan.health.band === 'GOOD'
          ? sq
            ? 'në rregull'
            : 'healthy'
          : plan.health.band === 'WATCH'
            ? sq
              ? 'për t’u vëzhguar'
              : 'watch'
            : sq
              ? 'në rrezik'
              : 'at risk';

      const lines: string[] = [];
      if (plan.totalOutstanding > 0) {
        lines.push(
          sq
            ? `Gjithsej ke për të paguar ${money(plan.totalOutstanding)}, prej të cilave ${money(plan.totalOverdue)} janë të vonuara.`
            : `You have ${money(plan.totalOutstanding)} to pay in total, of which ${money(plan.totalOverdue)} is overdue.`,
        );
      } else {
        lines.push(sq ? 'Nuk ke detyrime të hapura tani.' : 'You have no open obligations right now.');
      }
      lines.push('');
      lines.push(
        sq
          ? `Treguesi yt i brendshëm i shëndetit: ${plan.health.score}/100 (${bandText}). Ky është vlerësim i platformës, jo notë e shtetit ose e bankës.`
          : `Your internal health indicator: ${plan.health.score}/100 (${bandText}). This is the platform's own indicator, not a state or bank rating.`,
      );

      if (plan.health.reasons.length) {
        lines.push('');
        lines.push(sq ? 'Çfarë e ul atë:' : 'What pulls it down:');
        for (const reason of plan.health.reasons) lines.push(`• ${reason.text}`);
      }

      lines.push('');
      lines.push(sq ? 'Radha e veprimeve, sipas rëndësisë:' : 'What to do, in order:');
      for (const step of plan.steps) {
        const amount = step.amount === null ? '' : ` — ${money(step.amount)}`;
        lines.push(`${step.order}. ${step.title}${amount}`);
        lines.push(`   ${step.detail}`);
      }

      lines.push('');
      lines.push(
        sq
          ? 'Për të mos pasur probleme me shtetin, dy gjërat që ndryshojnë më shumë janë: mos lër asnjë detyrim të kalojë afatin, dhe mos lër fatura të paaprovuara — pa to TVSH-ja e zbritshme nuk njihet dhe deklarata del më e lartë sesa duhet.'
          : 'To stay clear of the state, two things matter most: never let an obligation pass its due date, and never leave invoices unapproved — without them the input VAT is not claimed and the declaration comes out higher than it should.',
      );
      return lines.join('\n');
    }

    case 'OBLIGATIONS_TOTAL': {
      const totals = (context.totalsByType ?? {}) as Record<string, number>;
      const open = obligations.filter((o) => o.balance > 0 && o.status !== 'SETTLED');
      if (!open.length) {
        return sq
          ? `Nuk ke detyrime tatimore të hapura tani. Detyrimet e regjistruara janë të shlyera. Nëse ke deklaruar diçka jashtë TAXFLOW AI, shtoje te Pagesat që pasqyra të mbetet e plotë.`
          : `You have no outstanding tax obligations recorded right now. Every obligation on file is settled. If you have filed something outside TAXFLOW AI, add it under Payments so the picture stays complete.`;
      }
      const total = open.reduce((sum, item) => sum + item.balance, 0);
      const next = open.slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0];
      return [
        sq ? `Ke për të paguar gjithsej ${money(total)}.` : `You currently owe ${money(total)} in total.`,
        '',
        ...Object.entries(totals).map(([type, amount]) => `• ${type}: ${money(amount)}`),
        '',
        sq
          ? `Afati më i afërt është ${when(next.dueDate)} (${next.taxType}, ${money(next.balance)}). Hap Pagesat për të gjeneruar urdhrin e pagesës dhe autorizoje kur të jesh gati — platforma nuk lëviz para pa autorizimin tënd.`
          : `The nearest due date is ${when(next.dueDate)} (${next.taxType}, ${money(next.balance)}). Open Payments to generate a payment instruction and authorise it when you are ready — the platform never moves money without your explicit authorisation.`,
      ].join('\n');
    }

    case 'VAT_DEDUCTIBLE': {
      const vat = (context.vat ?? {}) as Record<string, number | string>;
      return [
        sq
          ? `Për periudhën aktuale (${vat.period}) mund të zbritni ${money(vat.inputVat)} TVSH të hyrave.`
          : `For the current period (${vat.period}) you can deduct ${money(vat.inputVat)} of input VAT.`,
        '',
        sq ? `• TVSH e dalë nga shitjet: ${money(vat.outputVat)}` : `• Output VAT on your sales: ${money(vat.outputVat)}`,
        sq ? `• TVSH e zbritshme nga blerjet: ${money(vat.inputVat)}` : `• Deductible input VAT on purchases: ${money(vat.inputVat)}`,
        sq ? `• TVSH e pazbritshme e përjashtuar: ${money(vat.blockedVat)}` : `• Non-deductible VAT excluded: ${money(vat.blockedVat)}`,
        sq
          ? `• TVSH neto për pagesë: ${money(vat.payable)}${Number(vat.credit) > 0 ? ` (kredi e bartur: ${money(vat.credit)})` : ''}`
          : `• Net VAT payable: ${money(vat.payable)}${Number(vat.credit) > 0 ? ` (credit carried forward: ${money(vat.credit)})` : ''}`,
        '',
        sq
          ? `TVSH-ja e hyra zbritet vetëm me faturë të vlefshme nga një furnitor i regjistruar për TVSH. Blerjet e kategorizuara si reprezentacion ose automjete udhëtarësh përjashtohen automatikisht. Afati i radhës së deklarimit: ${when(vat.dueDate)}.`
          : `Input VAT is only deductible on a valid invoice from a VAT-registered supplier. Purchases categorised as representation or passenger vehicles are excluded automatically. The next filing date is ${when(vat.dueDate)}.`,
      ].join('\n');
    }

    case 'NEXT_DEADLINE': {
      const deadlines = (context.deadlines ?? []) as { taxType: string; amount: number; dueDate: string; daysRemaining: number }[];
      if (!deadlines.length) {
        return sq
          ? 'Nuk ka detyrime të hapura me afat të regjistruar. Sapo të llogaritet një periudhë ose të postohet një listë pagese, afati shfaqet këtu.'
          : 'No open obligations with a due date are recorded. Once a period is computed or a payroll run is posted, its deadline appears here.';
      }
      const next = deadlines[0];
      const timing = (value: number) =>
        value < 0 ? (sq ? `${days(Math.abs(value))} me vonesë` : `${Math.abs(value)} days overdue`) : sq ? `${days(value)} të mbetura` : `${value} days left`;
      return [
        sq
          ? `Afati yt i radhës është ${when(next.dueDate)} — ${next.taxType} prej ${money(next.amount)}, ${timing(next.daysRemaining)}.`
          : `Your next deadline is ${when(next.dueDate)} — ${next.taxType} of ${money(next.amount)}, ${timing(next.daysRemaining)}.`,
        '',
        ...deadlines.slice(1, 4).map((item) => `• ${when(item.dueDate)}: ${item.taxType} ${money(item.amount)} (${timing(item.daysRemaining)})`),
        '',
        sq
          ? 'Afatet vijnë nga paketa e versionuar e rregullave, jo nga një kujtesë e shkruar me dorë. Do t’i shohësh edhe te Njoftimet.'
          : 'Deadlines come from the versioned rule pack, not from a reminder someone typed in. You will also see them under Notifications.',
      ].join('\n');
    }

    case 'INCONSISTENCIES': {
      const signals = (context.signals ?? []) as { title: string; severity: string; explanation: string }[];
      if (!signals.length) {
        return sq
          ? 'Nuk ka parregullsi të hapura tani. Kontrollova dublikatat, modelet e TVSH-së, marzhin, konsistencën e pagave dhe kohën e dokumenteve.'
          : 'No possible inconsistencies are open right now. I checked duplicates, VAT patterns, margins, payroll consistency and document timing.';
      }
      return [
        sq
          ? `Gjeta ${signals.length} gjë(ra) që ia vlen t’i shohësh. Këto janë sinjale të mundshme, jo konstatim shkeljeje.`
          : `I found ${signals.length} item(s) worth reviewing. These are indicators of possible inconsistency, not findings of wrongdoing.`,
        '',
        ...signals.slice(0, 4).map((signal, index) => `${index + 1}. ${signal.title} (${signal.severity})\n   ${signal.explanation}`),
        '',
        sq
          ? 'Hap faqen Rreziku për t’i pranuar një nga një, ose korrigjo dokumentin dhe ri-skano.'
          : 'Open the Risk page to acknowledge each one, or correct the underlying record and re-scan.',
      ].join('\n');
    }

    case 'PREPARE_DECLARATION': {
      const outstanding = position?.obligations ? (position.obligations as Record<string, unknown>).outstanding : 0;
      return [
        sq ? 'Mund ta përgatis draftin, por një person duhet ta aprovojë dhe ta dërgojë.' : 'I can prepare the draft, but a person must approve and file it.',
        '',
        sq
          ? `Çfarë do përdorja: llogaritjen e TVSH-së për periudhën aktuale, çdo faturë të aprovuar dhe paketën e rregullave në fuqi. Detyrimet e tua të hapura janë gjithsej ${money(outstanding)}.`
          : `What I would use: the VAT computation for the current period, every approved invoice and the rule pack in force. Your outstanding obligations total ${money(outstanding)}.`,
        '',
        sq
          ? 'Shko te Deklaratat → Përgatit, zgjidh periudhën dhe shqyrto llogaritjen rresht për rresht. Deklarata krijohet si DRAFT; aprovimi dhe dërgimi janë hapa të veçantë dhe të auditueshëm.'
          : 'Go to Declarations → Prepare, choose the period, then review the derivation line by line. The declaration is created in DRAFT; approving and submitting are separate, audited steps.',
      ].join('\n');
    }

    case 'EXPLAIN_CHANGE': {
      const comparison = (context.comparison ?? []) as { period: string; result: { totalDue: number; meta: Record<string, number> } }[];
      if (comparison.length < 2) {
        return sq
          ? 'Ka vetëm një llogaritje TVSH në evidencë, ndaj nuk kam me çfarë ta krahasoj. Sapo të llogaritet periudha e dytë, mund t’ia atribuoj ndryshimin shitjeve, blerjeve të zbritshme ose normave.'
          : 'There is only one VAT computation on record, so I have nothing to compare against yet. Once a second period is computed I can attribute the change to sales, deductible purchases or rate effects.';
      }
      const [latest, previous] = comparison;
      const delta = round2(latest.result.totalDue - previous.result.totalDue);
      const outputDelta = round2(Number(latest.result.meta.outputVat ?? 0) - Number(previous.result.meta.outputVat ?? 0));
      const inputDelta = round2(Number(latest.result.meta.inputVat ?? 0) - Number(previous.result.meta.inputVat ?? 0));
      return [
        sq
          ? `Detyrimi yt i TVSH-së ${delta >= 0 ? 'u rrit' : 'u ul'} me ${money(Math.abs(delta))} ndërmjet ${when(previous.period)} dhe ${when(latest.period)}.`
          : `Your VAT liability ${delta >= 0 ? 'rose' : 'fell'} by ${money(Math.abs(delta))} between ${when(previous.period)} and ${when(latest.period)}.`,
        '',
        sq
          ? `• TVSH e dalë ndryshoi me ${money(Math.abs(outputDelta))} — ndjek volumin e shitjeve dhe kategoritë e tyre.`
          : `• Output VAT moved by ${money(Math.abs(outputDelta))} — this follows your sales volume and their VAT categories.`,
        sq
          ? `• TVSH e zbritshme ndryshoi me ${money(Math.abs(inputDelta))} — rritja e saj ul pagesën.`
          : `• Deductible input VAT moved by ${money(Math.abs(inputDelta))} — a rise here reduces what you pay.`,
        sq
          ? `• Efekti neto: ${money(latest.result.totalDue)} për ${when(latest.period)} kundrejt ${money(previous.result.totalDue)} për ${when(previous.period)}.`
          : `• Net effect: ${money(latest.result.totalDue)} payable for ${when(latest.period)} versus ${money(previous.result.totalDue)} for ${when(previous.period)}.`,
        '',
        sq
          ? 'Normat nuk ndryshuan brenda këtij krahasimi; të dyja periudhat u llogaritën me të njëjtën paketë rregullash. Nëse shitjet ishin të njëjta dhe numri lëvizi, kontrollo blerjet që humbën zbritshmërinë (p.sh. shpenzimet e reprezentacionit).'
          : 'Rates themselves did not change inside this comparison; both periods were computed with the same rule pack. If sales were flat and the number still moved, check for purchases that lost deductibility (for example representation expenses).',
      ].join('\n');
    }

    case 'RULE_LOOKUP': {
      const matched = (context.rules ?? []) as { code: string; description: string; legalReference: string; verification: string }[];
      if (!matched.length) {
        return sq
          ? 'Nuk arrita ta lidh pyetjen me një rregull në paketën aktive. Pyet për normat e TVSH-së, shkallët e tatimit mbi të ardhurat, kontributet e pensioneve, tatimin në pronë ose afatet e deklarimit, ose hap katalogun e rregullave.'
          : 'I could not match that to a rule in the active pack. Ask about VAT rates, income tax brackets, pension contributions, property tax rates or filing deadlines, or open the rule catalogue to browse them.';
      }
      return [
        sq ? 'Kjo është ajo që thotë paketa aktive e rregullave:' : 'Here is what the active rule pack says:',
        '',
        ...matched.slice(0, 5).map(
          (rule) =>
            `• ${rule.code}: ${rule.description} — ${rule.legalReference} (${
              rule.verification === 'LEGALLY_VERIFIED' ? (sq ? 'e verifikuar' : 'verified') : sq ? 'në pritje të verifikimit ligjor' : 'pending legal review'
            })`,
        ),
        '',
        sq
          ? 'Citoj vetëm rregulla që ekzistojnë në paketë. Kur një vlerë është ende në pritje të verifikimit ligjor, platforma e shënon atë kudo që shfaqet figura.'
          : 'I only quote rules that exist in the pack. Where a value is still pending legal review, the platform marks it wherever the figure appears.',
      ].join('\n');
    }

    default: {
      const outstanding = position?.obligations ? (position.obligations as Record<string, unknown>).outstanding : 0;
      return [
        sq ? 'Kjo është pozicioni yt deri më sot:' : 'Here is your position as of today:',
        '',
        sq ? `• Detyrime të hapura: ${money(outstanding)}` : `• Outstanding obligations: ${money(outstanding)}`,
        sq ? `• Të ardhura nga fillimi i vitit: ${money(position?.revenueYtd)}` : `• Revenue year to date: ${money(position?.revenueYtd)}`,
        sq ? `• Shpenzime nga fillimi i vitit: ${money(position?.expensesYtd)}` : `• Expenses year to date: ${money(position?.expensesYtd)}`,
        sq ? `• Pozicioni i TVSH-së: ${money(position?.vatPositionYtd)}` : `• VAT position year to date: ${money(position?.vatPositionYtd)}`,
        sq ? `• Sinjale të hapura: ${String(position?.openRiskSignals ?? 0)}` : `• Open possible inconsistencies: ${String(position?.openRiskSignals ?? 0)}`,
        '',
        sq
          ? 'Mund të pyesësh për atë që duhet të paguash, TVSH-në e zbritshme, afatin e radhës, parregullsitë në dokumente, ose përse ndryshoi një figurë.'
          : 'You can ask me about what you owe, deductible VAT, your next deadline, inconsistencies in your documents, or why a figure changed.',
      ].join('\n');
    }
  }
}
