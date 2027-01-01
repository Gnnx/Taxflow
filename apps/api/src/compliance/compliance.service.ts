import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import { ObligationsService } from '../payments/obligations.service';
import { round2, toAmount } from '../common/money';

/**
 * "What do I have to pay, and what keeps my record clean?"
 *
 * A corporate does not want a report — it wants an order of operations: pay this
 * first because it is late, then that one because it is due on the 20th, then
 * approve the four invoices sitting in review because unapproved documents are not
 * in the VAT base yet. This service turns the tenant's own rows (obligations,
 * documents, declarations, risk signals) into that ordered plan plus a plain
 * explanation of what is pulling the internal health indicator down.
 *
 * Two rules keep it honest:
 *  - every number here comes from a row, never from an estimate;
 *  - the indicator is *ours*, an internal health score, never a state score or a
 *    credit rating, and it says so.
 */
export interface PlanItem {
  obligationId: string;
  taxType: string;
  taxLabel: string;
  authority: string;
  amount: number;
  dueDate: string;
  daysLate: number;
  periodStart: string;
  periodEnd: string;
}

export interface HealthReason {
  code: string;
  weight: number;
  text: string;
}

export interface PaymentPlan {
  asOf: string;
  totalOutstanding: number;
  totalOverdue: number;
  overdue: PlanItem[];
  dueSoon: PlanItem[];
  later: PlanItem[];
  next: PlanItem | null;
  health: {
    score: number;
    scale: number;
    band: 'GOOD' | 'WATCH' | 'AT_RISK';
    reasons: HealthReason[];
    openSignals: number;
    highSeveritySignals: number;
    documentsAwaitingReview: number;
    unfiledPeriods: { taxType: string; periodEnd: string; label: string }[];
  };
  steps: { order: number; code: string; title: string; detail: string; amount: number | null; dueDate: string | null }[];
}

const TAX_LABELS: Record<string, { sq: string; en: string }> = {
  VAT: { sq: 'TVSH', en: 'VAT' },
  CIT: { sq: 'Tatimi mbi të ardhurat e korporatave', en: 'Corporate income tax' },
  PIT: { sq: 'Tatimi mbi të ardhurat personale', en: 'Personal income tax' },
  PAYROLL: { sq: 'Kontributet dhe tatimi i pagave', en: 'Payroll contributions and tax' },
  PROPERTY: { sq: 'Tatimi në pronë', en: 'Property tax' },
};

const SQ_MONTHS = ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function taxLabel(taxType: string, locale: 'sq' | 'en'): string {
  const entry = TAX_LABELS[taxType];
  return entry ? entry[locale] : taxType;
}

function formatDate(iso: string, locale: 'sq' | 'en'): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  if (!year || !month || !day) return iso;
  return locale === 'sq' ? `${Number(day)}.${month}.${year}` : `${Number(day)} ${EN_MONTHS[Number(month) - 1]?.slice(0, 3)} ${year}`;
}

function formatPeriod(iso: string, locale: 'sq' | 'en'): string {
  const [year, month, day] = iso.slice(0, 10).split('-');
  if (!year || !month || !day) return iso;
  if (Number(day) === 1) return `${(locale === 'sq' ? SQ_MONTHS : EN_MONTHS)[Number(month) - 1]} ${year}`;
  return formatDate(iso, locale);
}

function money(value: number, locale: 'sq' | 'en'): string {
  const amount = Math.abs(round2(value));
  const formatted =
    locale === 'sq'
      ? amount.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : amount.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? '-' : ''}€${formatted}`;
}

/** PGlite hands `date` columns back as JS Date objects; Node hands back strings. */
function isoDate(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}

function daysBetween(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const to = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

@Injectable()
export class ComplianceService {
  constructor(
    private readonly db: DatabaseService,
    private readonly obligations: ObligationsService,
  ) {}

  async plan(tenantId: string, locale: 'sq' | 'en' = 'sq'): Promise<PaymentPlan> {
    const today = new Date().toISOString().slice(0, 10);
    const rows = await this.obligations.listForTenant(tenantId, { limit: 200 });

    const open = rows
      .filter((row) => toAmount(row.balance ?? row.amount) > 0.004)
      .filter((row) => ['OPEN', 'PARTIAL', 'OVERDUE'].includes(String(row.status)))
      .map((row) => {
        const dueDate = isoDate(row.due_date);
        return {
          obligationId: row.id,
          taxType: row.tax_type,
          taxLabel: taxLabel(row.tax_type, locale),
          authority: row.authority,
          amount: round2(toAmount(row.balance ?? row.amount)),
          dueDate,
          daysLate: daysBetween(dueDate, today),
          periodStart: isoDate(row.period_start),
          periodEnd: isoDate(row.period_end),
        };
      })
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

    const overdue = open.filter((item) => item.daysLate > 0);
    const dueSoon = open.filter((item) => item.daysLate <= 0 && item.daysLate >= -30);
    const later = open.filter((item) => item.daysLate < -30);

    const totalOutstanding = round2(open.reduce((sum, item) => sum + item.amount, 0));
    const totalOverdue = round2(overdue.reduce((sum, item) => sum + item.amount, 0));

    const reviewRow = await this.db.one<{ count: string; oldest: string | null }>(
      `select count(*) as count, min(created_at)::text as oldest
         from documents where tenant_id = $1 and status in ('RECEIVED','EXTRACTING','NEEDS_REVIEW','FAILED')`,
      [tenantId],
    );
    const documentsAwaitingReview = Number(reviewRow?.count ?? 0);

    const signals = await this.db.query<{ severity: string; count: string }>(
      `select severity, count(*) as count from risk_signals
        where tenant_id = $1 and status = 'OPEN' group by severity`,
      [tenantId],
    );
    const bySeverity = signals.reduce<Record<string, number>>((acc, row) => ({ ...acc, [row.severity]: Number(row.count) }), {});
    const openSignals = Object.values(bySeverity).reduce((a, b) => a + b, 0);
    const highSeveritySignals = bySeverity.HIGH ?? 0;

    // A period with ledger activity and a VAT computation but no declaration is the
    // classic "I did the books and forgot to file" case.
    const unfiled = await this.db.query<{ tax_type: string; period_end: string }>(
      `select distinct on (c.tax_type, c.period_end) c.tax_type, c.period_end::text as period_end
         from tax_computations c
        where c.tenant_id = $1 and c.tax_type = 'VAT' and c.period_end < $2
          and not exists (
            select 1 from declarations d
             where d.tenant_id = c.tenant_id and d.tax_type = c.tax_type
               and d.period_end = c.period_end and d.status in ('SUBMITTED','ACCEPTED','AMENDED')
          )
        order by c.tax_type, c.period_end desc
        limit 6`,
      [tenantId, today],
    );
    const unfiledPeriods = unfiled.map((row) => ({
      taxType: row.tax_type,
      periodEnd: isoDate(row.period_end),
      label: taxLabel(row.tax_type, locale),
    }));

    const reasons: HealthReason[] = [];
    let score = 100;

    if (overdue.length) {
      const penalty = Math.min(40, 10 * overdue.length);
      score -= penalty;
      reasons.push({
        code: 'OVERDUE_OBLIGATIONS',
        weight: -penalty,
        text:
          locale === 'sq'
            ? `${overdue.length} detyrim(e) të vonuara me vlerë ${money(totalOverdue, locale)} — çdo ditë vonesë e dobëson pozicionin, sepse rritet rreziku i gjobave dhe kamatave.`
            : `${overdue.length} overdue obligation(s) worth ${money(totalOverdue, locale)} — every day late weakens your position, because penalties and interest grow.`,
      });
    }
    if (highSeveritySignals) {
      const penalty = Math.min(24, 8 * highSeveritySignals);
      score -= penalty;
      reasons.push({
        code: 'HIGH_RISK_SIGNALS',
        weight: -penalty,
        text:
          locale === 'sq'
            ? `${highSeveritySignals} sinjal(i) me rrezik të lartë të hapur (p.sh. fatura të dubluara) — këto janë pikërisht gjërat që një kontroll i shtetit i gjen të parat.`
            : `${highSeveritySignals} open high-risk signal(s) (duplicate invoices, for example) — these are exactly what a state audit looks at first.`,
      });
    }
    if (openSignals - highSeveritySignals > 0) {
      const others = openSignals - highSeveritySignals;
      const penalty = Math.min(16, 4 * others);
      score -= penalty;
      reasons.push({
        code: 'OPEN_SIGNALS',
        weight: -penalty,
        text:
          locale === 'sq'
            ? `${others} sinjal(e) të tjerë të hapur — shqyrtoji ose shpërfilli me arsye, që të mos mbeten të hapura gjatë.`
            : `${others} other open signal(s) — review or dismiss them with a reason so they do not sit open.`,
      });
    }
    if (documentsAwaitingReview) {
      const penalty = Math.min(12, 3 * documentsAwaitingReview);
      score -= penalty;
      reasons.push({
        code: 'DOCUMENTS_NOT_APPROVED',
        weight: -penalty,
        text:
          locale === 'sq'
            ? `${documentsAwaitingReview} dokument(e) presin aprovim — pa aprovim nuk hyjnë në libra, ndaj edhe TVSH-ja e zbritshme nuk njihet.`
            : `${documentsAwaitingReview} document(s) are waiting for approval — until they are approved they are not in the books, so their input VAT is not claimed.`,
      });
    }
    if (unfiledPeriods.length) {
      const penalty = Math.min(20, 10 * unfiledPeriods.length);
      score -= penalty;
      reasons.push({
        code: 'UNFILED_PERIODS',
        weight: -penalty,
        text:
          locale === 'sq'
            ? `${unfiledPeriods.length} periudhë(a) VAT janë llogaritur por nuk janë deklaruar — deklarimi i vonuar është shkaku më i shpeshtë i gjobave të vogla.`
            : `${unfiledPeriods.length} VAT period(s) are computed but never declared — late filing is the most common cause of small penalties.`,
      });
    }

    score = Math.max(0, Math.min(100, score));
    const band: 'GOOD' | 'WATCH' | 'AT_RISK' = score >= 85 ? 'GOOD' : score >= 60 ? 'WATCH' : 'AT_RISK';

    const steps: PaymentPlan['steps'] = [];
    const push = (code: string, title: string, detail: string, amount: number | null, dueDate: string | null) =>
      steps.push({ order: steps.length + 1, code, title, detail, amount, dueDate });

    if (overdue.length) {
      const first = overdue[0];
      push(
        'PAY_OVERDUE',
        locale === 'sq' ? `Paguaj detyrimet e vonuara — ${money(totalOverdue, locale)}` : `Pay the overdue obligations — ${money(totalOverdue, locale)}`,
        locale === 'sq'
          ? `${overdue.length} detyrim(e): ${overdue
              .map((item) => `${item.taxLabel} ${money(item.amount, locale)} (afati ${formatDate(item.dueDate, locale)}, ${item.daysLate} ditë vonesë)`)
              .join('; ')}. Fillimisht ${first.taxLabel}.`
          : `${overdue.length} obligation(s): ${overdue
              .map((item) => `${item.taxLabel} ${money(item.amount, locale)} (due ${formatDate(item.dueDate, locale)}, ${item.daysLate} day(s) late)`)
              .join('; ')}. Start with ${first.taxLabel}.`,
        totalOverdue,
        first.dueDate,
      );
    }
    if (dueSoon.length) {
      const first = dueSoon[0];
      const total = round2(dueSoon.reduce((sum, item) => sum + item.amount, 0));
      push(
        'PAY_DUE_SOON',
        locale === 'sq' ? `Përgatit pagesën për 30 ditët e ardhshme — ${money(total, locale)}` : `Prepare the next 30 days — ${money(total, locale)}`,
        locale === 'sq'
          ? `Më urgjenti: ${first.taxLabel} ${money(first.amount, locale)}, afati ${formatDate(first.dueDate, locale)} (${Math.abs(first.daysLate)} ditë). ${dueSoon.length} detyrim(e) në total.`
          : `Most urgent: ${first.taxLabel} ${money(first.amount, locale)} due ${formatDate(first.dueDate, locale)} (in ${Math.abs(first.daysLate)} day(s)). ${dueSoon.length} obligation(s) in total.`,
        total,
        first.dueDate,
      );
    }
    if (unfiledPeriods.length) {
      const first = unfiledPeriods[0];
      push(
        'FILE_DECLARATIONS',
        locale === 'sq' ? `Deklaro periudhat e padeklaruara — ${unfiledPeriods.length}` : `Declare the unfiled periods — ${unfiledPeriods.length}`,
        locale === 'sq'
          ? `${unfiledPeriods.map((period) => `${period.label} ${formatPeriod(period.periodEnd, locale)}`).join(', ')}. Përgatit deklaratën, aprovo dhe dërgo; deklarimi para afatit shmang gjobën.`
          : `${unfiledPeriods.map((period) => `${period.label} ${formatPeriod(period.periodEnd, locale)}`).join(', ')}. Prepare the declaration, approve it and submit; filing before the deadline avoids the penalty.`,
        null,
        null,
      );
    }
    if (documentsAwaitingReview) {
      push(
        'APPROVE_DOCUMENTS',
        locale === 'sq' ? `Rishiko dhe aprovo ${documentsAwaitingReview} dokument(e)` : `Review and approve ${documentsAwaitingReview} document(s)`,
        locale === 'sq'
          ? 'Çdo faturë e paaprovuar mbetet jashtë librave: TVSH-ja e zbritshme nuk njihet dhe pozicioni që shfaqet nuk është ai real. Rishikoji, korrigjo fushat dhe aprovo.'
          : 'Every unapproved invoice stays outside the books: its input VAT is not claimed and the position you see is not the real one. Review it, correct the fields and approve.',
        null,
        null,
      );
    }
    if (openSignals) {
      push(
        'CLEAR_SIGNALS',
        locale === 'sq' ? `Mbyll ose shpjego ${openSignals} sinjal(e) të hapur` : `Close or explain ${openSignals} open signal(s)`,
        locale === 'sq'
          ? 'Shko te Rreziku: nëse sinjali është i vërtetë, korrigjo dokumentin; nëse nuk është, shpërfille me arsye. Sinjalet e hapura janë ajo që e bën një kontroll të fillojë.'
          : 'Open Risk: if the signal is real, fix the document; if not, dismiss it with a reason. Open signals are what makes an audit start.',
        null,
        null,
      );
    }
    if (!steps.length) {
      push(
        'ALL_CLEAR',
        locale === 'sq' ? 'Nuk ka asgjë për të paguar tani' : 'Nothing to pay right now',
        locale === 'sq'
          ? 'Nuk ke detyrime të hapura, dokumente në pritje apo sinjale të hapura. Mbaje ritmin: aprovo faturat brenda javës dhe deklaro TVSH-në para afatit.'
          : 'No open obligations, no documents waiting and no open signals. Keep the rhythm: approve invoices within the week and file VAT before the deadline.',
        null,
        null,
      );
    }

    return {
      asOf: today,
      totalOutstanding,
      totalOverdue,
      overdue,
      dueSoon,
      later,
      next: open[0] ?? null,
      health: {
        score,
        /** The scale the internal indicator is expressed on ("87/100"). */
        scale: 100,
        band,
        reasons,
        openSignals,
        highSeveritySignals,
        documentsAwaitingReview,
        unfiledPeriods,
      },
      steps,
    };
  }
}
