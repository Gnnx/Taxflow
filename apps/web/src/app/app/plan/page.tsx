'use client';

import Link from 'next/link';
import { useLocale } from '@/components/locale';
import { Badge, Bar, Card, CardHeader, ErrorNote, Grid, Notice, PageHeader, Skeleton, StatTile, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney } from '@/lib/format';

interface PlanItem {
  obligationId: string;
  taxType: string;
  taxLabel: string;
  authority: string;
  amount: number;
  dueDate: string;
  daysLate: number;
}

interface Plan {
  asOf: string;
  totalOutstanding: number;
  totalOverdue: number;
  overdue: PlanItem[];
  dueSoon: PlanItem[];
  later: PlanItem[];
  next: PlanItem | null;
  health: {
    score: number;
    band: 'GOOD' | 'WATCH' | 'AT_RISK';
    reasons: { code: string; weight: number; text: string }[];
    openSignals: number;
    highSeveritySignals: number;
    documentsAwaitingReview: number;
    unfiledPeriods: { taxType: string; periodEnd: string; label: string }[];
  };
  steps: { order: number; code: string; title: string; detail: string; amount: number | null; dueDate: string | null }[];
}

export default function PaymentPlanPage() {
  const { dict, locale } = useLocale();
  const sq = locale === 'sq';
  const { data, error, loading } = useAsync<Plan>(() => api<Plan>('/v1/compliance/plan'), []);

  const header = (
    <PageHeader
      title={dict.paymentPlan}
      subtitle={dict.paymentPlanHint}
      action={
        <Link href={`/app/assistant?q=${encodeURIComponent(sq ? 'Çka duhet të paguaj tani dhe si ta mbaj shëndetin e evidencës mirë?' : 'What do I need to pay now and how do I keep my record healthy?')}`} className="btn-primary">
          {dict.askAssistant}
        </Link>
      }
    />
  );

  if (loading) {
    return (
      <>
        {header}
        <Card>
          <Skeleton rows={5} />
        </Card>
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        {header}
        <ErrorNote message={error ?? dict.errorTitle} />
      </>
    );
  }

  const band = data.health.band;
  const tone = band === 'GOOD' ? 'ok' : band === 'WATCH' ? 'warn' : 'danger';
  const bandLabel =
    band === 'GOOD' ? (sq ? 'në rregull' : 'healthy') : band === 'WATCH' ? (sq ? 'për t’u vëzhguar' : 'watch') : sq ? 'në rrezik' : 'at risk';

  return (
    <>
      {header}

      <Grid cols={3}>
        <StatTile
          label={sq ? 'Për të paguar gjithsej' : 'Total to pay'}
          value={formatMoney(data.totalOutstanding, locale)}
          hint={`${sq ? 'Nga këto të vonuara' : 'Of which overdue'}: ${formatMoney(data.totalOverdue, locale)}`}
          tone={data.totalOverdue > 0 ? 'danger' : 'neutral'}
          emphasis
        />
        <StatTile
          label={dict.healthIndicator}
          value={`${data.health.score}/100`}
          hint={bandLabel}
          tone={band === 'GOOD' ? 'neutral' : band === 'WATCH' ? 'warn' : 'danger'}
        />
        <StatTile
          label={sq ? 'Afati i radhës' : 'Next due date'}
          value={data.next ? formatDate(data.next.dueDate, locale) : '—'}
          hint={data.next ? `${data.next.taxLabel} · ${formatMoney(data.next.amount, locale)}` : sq ? 'Asgjë e hapur' : 'Nothing open'}
        />
      </Grid>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={dict.planOrder} subtitle={`${sq ? 'Gjendja më' : 'As of'} ${formatDate(data.asOf, locale)}`} />
          <ol className="divide-y divide-line/70">
            {data.steps.map((step) => (
              <li key={step.code} className="flex gap-3 px-4 py-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand/10 text-2xs font-semibold text-brand">
                  {step.order}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-ink">{step.title}</p>
                    {step.amount !== null ? <Badge tone={step.code === 'PAY_OVERDUE' ? 'danger' : 'neutral'}>{formatMoney(step.amount, locale)}</Badge> : null}
                    {step.dueDate ? <span className="text-2xs text-muted">{formatDate(step.dueDate, locale)}</span> : null}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="border-t border-line/70 px-4 py-3">
            <Link href="/app/payments" className="text-xs font-medium text-brand hover:underline">
              {dict.navPayments} →
            </Link>
          </div>
        </Card>

        <Card>
          <CardHeader title={dict.healthIndicator} action={<Badge tone={tone}>{bandLabel}</Badge>} subtitle={dict.healthIndicatorHint} />
          <div className="px-4 py-4">
            <div className="flex items-baseline justify-between">
              <p className="money text-2xl font-semibold text-ink">{data.health.score}</p>
              <span className="text-2xs text-muted">/ 100</span>
            </div>
            <div className="mt-2">
              <Bar value={data.health.score} max={100} tone={band === 'GOOD' ? 'brand' : band === 'WATCH' ? 'warn' : 'danger'} />
            </div>
            {data.health.reasons.length ? (
              <>
                <p className="mt-4 text-2xs font-semibold uppercase tracking-wide text-muted">{dict.planWhy}</p>
                <ul className="mt-2 space-y-2">
                  {data.health.reasons.map((reason) => (
                    <li key={reason.code} className="flex items-start justify-between gap-2 text-xs text-muted">
                      <span>{reason.text}</span>
                      <span className="tnum shrink-0 text-rose-700">{reason.weight}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-4 text-xs text-muted">
                {sq
                  ? 'Asnjë gjobë, asnjë sinjal i hapur dhe asnjë dokument në pritje — treguesi është në maksimum.'
                  : 'No overdue obligations, no open signals and nothing waiting for approval — the indicator is at its maximum.'}
              </p>
            )}
          </div>
        </Card>
      </div>

      <div className="mt-4">
        <Notice tone={data.totalOverdue > 0 ? 'warn' : 'info'}>
          {sq
            ? 'Ky tregues është i platformës: llogaritet nga detyrimet, dokumentet, deklaratat dhe sinjalet e tua. Nuk është notë e Administratës Tatimore dhe nuk raportohet askund jashtë llogarisë tënde.'
            : 'This indicator belongs to the platform: it is computed from your own obligations, documents, declarations and signals. It is not a Tax Administration rating and it is not reported anywhere outside your account.'}
        </Notice>
      </div>

      <Card className="mt-4">
        <CardHeader
          title={sq ? 'Detyrimet e hapura sipas afatit' : 'Open obligations by due date'}
          subtitle={sq ? `${data.overdue.length} të vonuara · ${data.dueSoon.length} brenda 30 ditëve · ${data.later.length} më vonë` : `${data.overdue.length} overdue · ${data.dueSoon.length} within 30 days · ${data.later.length} later`}
        />
        {data.overdue.length + data.dueSoon.length + data.later.length === 0 ? (
          <p className="px-4 py-4 text-xs text-muted">{sq ? 'Nuk ka detyrime të hapura.' : 'You have no open obligations.'}</p>
        ) : (
          <Table head={[sq ? 'Detyrimi' : 'Obligation', dict.dueDate, dict.amount, dict.status, sq ? 'Autoriteti' : 'Authority']}>
            {[...data.overdue, ...data.dueSoon, ...data.later].map((item) => (
              <tr key={item.obligationId}>
                <td className="font-medium text-ink">{item.taxLabel}</td>
                <td className="tnum">{formatDate(item.dueDate, locale)}</td>
                <td className="money text-right">{formatMoney(item.amount, locale)}</td>
                <td>
                  {item.daysLate > 0 ? (
                    <Badge tone="danger">{`${item.daysLate} ${sq ? 'ditë vonesë' : 'days late'}`}</Badge>
                  ) : (
                    <Badge tone="neutral">{formatDate(item.dueDate, locale)}</Badge>
                  )}
                </td>
                <td className="text-muted">{item.authority}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
