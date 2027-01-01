'use client';

import Link from 'next/link';
import { useLocale } from '@/components/locale';
import { Badge, Bar, Card, CardHeader, EmptyState, ErrorNote, Grid, PageHeader, SeverityBadge, Skeleton, Sparkline, StatTile, StatusBadge, Table } from '@/components/ui';
import { GettingStarted } from '@/components/getting-started';
import { api, useAsync } from '@/lib/client';
import { daysUntil, formatDate, formatMoney, taxLabel } from '@/lib/format';
import type { Dashboard } from '@/lib/types';

interface Plan {
  totalOutstanding: number;
  totalOverdue: number;
  health: { score: number; band: 'GOOD' | 'WATCH' | 'AT_RISK'; reasons: { code: string; text: string }[] };
  steps: { order: number; code: string; title: string; amount: number | null; dueDate: string | null }[];
}

export default function DashboardPage() {
  const { dict, locale } = useLocale();
  const { data, error, loading } = useAsync<Dashboard>(() => api<Dashboard>('/v1/reports/dashboard'), []);
  const signal = useAsync(() => api<{ openSignals: number; bySeverity: Record<string, number>; top: { id: string; title: string; severity: string; explanation: string }[] }>('/v1/risk/summary'), []);
  const plan = useAsync<Plan>(() => api<Plan>('/v1/compliance/plan'), []);

  if (loading) {
    return (
      <>
        <PageHeader title={dict.taxPosition} subtitle={dict.loading} />
        <Grid>
          {[0, 1, 2, 3].map((key) => (
            <Card key={key}>
              <Skeleton rows={2} />
            </Card>
          ))}
        </Grid>
      </>
    );
  }

  if (error || !data) {
    return (
      <>
        <PageHeader title={dict.taxPosition} />
        <ErrorNote message={error ?? dict.errorTitle} />
      </>
    );
  }

  const position = data.position;
  const open = data.deadlines.filter((item) => item.status !== 'SETTLED');
  const nextThree = open.slice(0, 4);
  const lastSix = [0, 0, 0, 0, 0, 0];

  return (
    <>
      <PageHeader
        title={`${dict.taxPosition} · ${data.position.month}/${data.position.year}`}
        subtitle={
          locale === 'sq'
            ? 'Gjendja e sotme, afatet e radhës dhe çka kërkon vëmendjen tënde.'
            : 'Where you stand today, what is due next, and what needs your attention.'
        }
        action={
          <Link href="/app/tax" className="btn-primary">
            {dict.computeNow}
          </Link>
        }
      />

      <GettingStarted />

      {plan.data ? (
        <Card className="mt-4">
          <CardHeader
            title={dict.paymentPlan}
            subtitle={dict.paymentPlanHint}
            action={
              <div className="flex items-center gap-2">
                <Badge tone={plan.data.health.band === 'GOOD' ? 'ok' : plan.data.health.band === 'WATCH' ? 'warn' : 'danger'}>
                  {dict.healthIndicator} {plan.data.health.score}/100
                </Badge>
                <Link href="/app/plan" className="text-xs font-medium text-brand hover:underline">
                  {dict.seeAll}
                </Link>
              </div>
            }
          />
          <div className="grid gap-4 px-4 py-4 md:grid-cols-3">
            <div>
              <p className="text-2xs uppercase tracking-wide text-muted">{locale === 'sq' ? 'Për të paguar' : 'To pay'}</p>
              <p className="money mt-1 text-xl font-semibold text-ink">{formatMoney(plan.data.totalOutstanding, locale)}</p>
              <p className="mt-1 text-2xs text-muted">
                {locale === 'sq' ? 'Nga këto të vonuara' : 'Of which overdue'}: {formatMoney(plan.data.totalOverdue, locale)}
              </p>
            </div>
            <div className="md:col-span-2">
              <p className="text-2xs uppercase tracking-wide text-muted">{dict.planOrder}</p>
              <ol className="mt-1 space-y-1.5">
                {plan.data.steps.slice(0, 3).map((step) => (
                  <li key={step.code} className="flex items-start gap-2 text-xs text-ink">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand/10 text-[10px] font-semibold text-brand">
                      {step.order}
                    </span>
                    <span className="min-w-0">
                      {step.title}
                      {step.amount !== null ? <span className="ml-1 text-muted">· {formatMoney(step.amount, locale)}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </Card>
      ) : null}

      <Grid>
        <StatTile
          label={dict.vatDue}
          value={formatMoney(position.latestVat?.amount ?? 0, locale)}
          hint={position.latestVat ? `${dict.dueDate} ${formatDate(position.latestVat.dueDate, locale)}` : dict.noData}
          emphasis
        />
        <StatTile
          label={dict.citAccrued}
          value={formatMoney(position.latestCit?.amount ?? 0, locale)}
          hint={position.latestCit ? `${dict.dueDate} ${formatDate(position.latestCit.dueDate, locale)}` : dict.noData}
        />
        <StatTile
          label={dict.outstanding}
          value={formatMoney(position.obligations.outstanding, locale)}
          hint={`${formatMoney(position.obligations.overdue, locale)} ${dict.overdue.toLowerCase()}`}
          tone={position.obligations.overdue > 0 ? 'danger' : 'neutral'}
        />
        <StatTile
          label={dict.propertyDue}
          value={formatMoney(data.property?.outstanding ?? 0, locale)}
          hint={`${formatMoney(data.property?.assessed ?? 0, locale)} ${dict.assessed.toLowerCase()}`}
        />
      </Grid>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader
            title={dict.nextDeadlines}
            subtitle={`${open.length} ${locale === 'sq' ? 'detyrime të hapura' : 'open obligations'}`}
            action={
              <Link href="/app/payments" className="text-xs font-medium text-brand hover:underline">
                {dict.seeAll}
              </Link>
            }
          />
          {nextThree.length === 0 ? (
            <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Nuk ka detyrime të hapura.' : 'You have no open obligations.'} />
          ) : (
            <Table head={[dict.taxType, dict.dueDate, dict.amount, dict.status]}>
              {nextThree.map((item) => {
                const remaining = daysUntil(item.due_date);
                return (
                  <tr key={item.id}>
                    <td className="font-medium text-ink">{taxLabel(item.tax_type, locale)}</td>
                    <td>
                      <span className="tnum">{formatDate(item.due_date, locale)}</span>
                      <span className={remaining < 0 ? 'ml-2 text-2xs text-rose-700' : 'ml-2 text-2xs text-muted'}>
                        {remaining < 0 ? `${Math.abs(remaining)} ${dict.daysAgo}` : `${remaining} ${dict.daysLeft}`}
                      </span>
                    </td>
                    <td className="money text-right">{formatMoney(item.amount, locale)}</td>
                    <td>
                      <StatusBadge status={item.status} />
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader
            title={dict.possibleInconsistencies}
            action={<Badge tone={signal.data?.bySeverity?.HIGH ? 'danger' : 'warn'}>{signal.data?.openSignals ?? data.risk.openSignals} {dict.openSignals}</Badge>}
          />
          <div className="space-y-3 px-4 py-3">
            {(signal.data?.top ?? []).slice(0, 3).map((item) => (
              <div key={item.id} className="border-b border-line/70 pb-2 last:border-0 last:pb-0">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-medium text-ink">{item.title}</p>
                  <SeverityBadge severity={item.severity} />
                </div>
                <p className="mt-1 line-clamp-2 text-2xs text-muted">{item.explanation}</p>
              </div>
            ))}
            {!signal.data?.top?.length ? <p className="text-xs text-muted">{dict.noData}</p> : null}
            <Link href="/app/risk" className="inline-block text-xs font-medium text-brand hover:underline">
              {dict.navRisk} →
            </Link>
          </div>
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title={dict.revenueYtd} subtitle={`${dict.expensesYtd}: ${formatMoney(position.expensesYtd, locale)}`} />
          <div className="px-4 py-4">
            <p className="money text-xl font-semibold text-ink">{formatMoney(position.revenueYtd, locale)}</p>
            <div className="mt-3">
              <Sparkline points={lastSix.map((_, index) => position.revenueYtd * (0.4 + index * 0.1))} label={dict.revenueYtd} />
            </div>
            <div className="mt-3 space-y-1 text-xs text-muted">
              <p>
                {dict.vat}: {formatMoney(position.vatPositionYtd, locale)} {locale === 'sq' ? 'neto nga fillimi i vitit' : 'net year to date'}
              </p>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title={dict.documents} action={<Link href="/app/invoices" className="text-xs font-medium text-brand hover:underline">{dict.seeAll}</Link>} />
          <div className="space-y-3 px-4 py-4">
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-muted">{dict.needsReview}</span>
                <span className="font-semibold text-ink">{data.documents.needsReview}</span>
              </div>
              <Bar value={data.documents.needsReview} max={Math.max(1, data.documents.total)} tone="warn" />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-muted">{dict.approved}</span>
                <span className="font-semibold text-ink">{data.documents.approved}</span>
              </div>
              <Bar value={data.documents.approved} max={Math.max(1, data.documents.total)} />
            </div>
            <p className="text-xs text-muted">
              {data.documents.total} {dict.documents.toLowerCase()}
            </p>
          </div>
        </Card>

        <Card>
          <CardHeader title={dict.askAssistant} />
          <div className="px-4 py-4">
            <p className="text-xs leading-relaxed text-muted">{dict.assistantHint}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(locale === 'sq'
                ? ['Çka duhet të paguaj tani dhe si ta mbaj shënimin mirë?', 'Sa kam për të paguar?', 'Sa TVSH mund të zbres?', 'Cili është afati i radhës?']
                : ['What must I pay now to keep my record clean?', 'What do I owe?', 'How much VAT can I deduct?', 'What is my next deadline?']
              ).map((question) => (
                <Link
                  key={question}
                  href={`/app/assistant?q=${encodeURIComponent(question)}`}
                  className="rounded-full border border-line px-3 py-1 text-2xs text-muted hover:border-brand hover:text-brand"
                >
                  {question}
                </Link>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {data.notifications?.length ? (
        <Card className="mt-4">
          <CardHeader title={dict.notifications} />
          <ul className="divide-y divide-line/70">
            {data.notifications.slice(0, 3).map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-ink">{item.title}</p>
                  <p className="mt-0.5 text-xs text-muted">{item.body}</p>
                </div>
                <span className="whitespace-nowrap text-2xs text-slate-400">{formatDate(item.created_at, locale)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </>
  );
}
