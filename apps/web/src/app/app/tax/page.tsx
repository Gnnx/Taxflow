'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney, formatPeriod, taxLabel } from '@/lib/format';
import type { Computation, ComputationDetail, List } from '@/lib/types';

interface RulePack {
  id: string;
  version: string;
  title: string;
  status: string;
  verification: string;
  effective_from: string;
  hash: string;
}

export default function TaxPage() {
  const { dict, locale } = useLocale();
  const today = new Date();
  const [taxType, setTaxType] = useState<'VAT' | 'CIT' | 'PIT'>('VAT');
  const [month, setMonth] = useState(today.getUTCMonth() === 0 ? 12 : today.getUTCMonth());
  const [year, setYear] = useState(today.getUTCMonth() === 0 ? today.getUTCFullYear() - 1 : today.getUTCFullYear());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const computations = useAsync(() => api<List<Computation>>('/v1/tax/computations?limit=25'), []);
  const packs = useAsync(() => api<List<RulePack>>('/v1/rules/packs'), []);
  const detail = useAsync<ComputationDetail | null>(
    () => (selected ? api<ComputationDetail>(`/v1/tax/computations/${selected}`) : Promise.resolve(null)),
    [selected],
  );

  const compute = async () => {
    setBusy(true);
    setError(null);
    try {
      const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const monthEnd = `${year}-${String(month).padStart(2, '0')}-${lastDay}`;
      const body = taxType === 'VAT' ? { taxType, periodStart: monthStart, periodEnd: monthEnd } : { taxType, year };
      const result = await api<ComputationDetail & { computationId?: string; obligationId?: string | null }>(
        '/v1/tax/compute',
        { method: 'POST', body: JSON.stringify(body) },
      );
      computations.reload();
      const createdId = result?.computationId ?? result?.id;
      if (createdId) setSelected(createdId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Computation failed');
    } finally {
      setBusy(false);
    }
  };

  const activePack = packs.data?.items?.find((pack) => pack.status === 'ACTIVE');

  // Recomputing a period legitimately adds a version, but the list shows one row
  // per period (the newest) with a version count so history stays readable.
  const grouped = (() => {
    const seen = new Map<string, { computation: Computation; versions: number }>();
    for (const item of computations.data?.items ?? []) {
      const key = `${item.tax_type}:${item.period_start}`;
      const current = seen.get(key);
      if (current) current.versions += 1;
      else seen.set(key, { computation: item, versions: 1 });
    }
    return [...seen.values()];
  })();

  return (
    <>
      <PageHeader
        title={dict.navTax}
        subtitle={
          locale === 'sq'
            ? 'Llogaritjet janë të pandryshueshme: çdo shifër ruan paketën e rregullave me të cilën u prodhua.'
            : 'Computations are immutable: every figure keeps the rule pack it was produced with.'
        }
      />

      <Card>
        <CardHeader title={dict.computeNow} subtitle={activePack ? `${dict.rulePack}: ${activePack.version} · ${activePack.verification.replace(/_/g, ' ').toLowerCase()}` : undefined} />
        <div className="flex flex-wrap items-end gap-3 px-4 py-4">
          <div>
            <label className="label" htmlFor="taxType">
              {dict.taxType}
            </label>
            <select id="taxType" className="input" value={taxType} onChange={(event) => setTaxType(event.target.value as typeof taxType)}>
              <option value="VAT">VAT / TVSH</option>
              <option value="CIT">CIT</option>
              <option value="PIT">PIT</option>
            </select>
          </div>
          {taxType === 'VAT' ? (
            <div>
              <label className="label" htmlFor="period">
                {dict.period}
              </label>
              <input
                id="period"
                type="month"
                className="input"
                value={`${year}-${String(month).padStart(2, '0')}`}
                onChange={(event) => {
                  const [y, m] = event.target.value.split('-');
                  setYear(Number(y));
                  setMonth(Number(m));
                }}
              />
            </div>
          ) : (
            <div>
              <label className="label" htmlFor="year">
                {locale === 'sq' ? 'Viti' : 'Year'}
              </label>
              <input id="year" type="number" className="input w-28" value={year} onChange={(event) => setYear(Number(event.target.value))} />
            </div>
          )}
          <Button onClick={compute} disabled={busy}>
            {busy ? dict.loading : dict.computeNow}
          </Button>
        </div>
      </Card>

      {error ? (
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
      ) : null}

      {detail.data ? <Derivation detail={detail.data} onClose={() => setSelected(null)} /> : null}

      <Card className="mt-4">
        <CardHeader title={dict.computations} subtitle={locale === 'sq' ? 'Historik i pandryshueshëm' : 'Immutable history'} />
        {computations.loading ? (
          <Skeleton rows={5} />
        ) : computations.error ? (
          <div className="p-4">
            <ErrorNote message={computations.error} />
          </div>
        ) : grouped.length === 0 ? (
          <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Llogarit periudhën e parë më lart.' : 'Compute your first period above.'} />
        ) : (
          <Table head={[dict.taxType, dict.period, dict.amount, dict.rulePack, dict.status, '']}>
            {grouped.map(({ computation: item, versions }) => (
              <tr key={item.id}>
                <td className="font-medium text-ink">{taxLabel(item.tax_type, locale)}</td>
                <td className="tnum">
                  {formatPeriod(item.period_start, item.period_end, locale)}
                  {versions > 1 ? (
                    <span className="ml-2 text-2xs text-slate-400">
                      {versions} {locale === 'sq' ? 'versione' : 'versions'}
                    </span>
                  ) : null}
                </td>
                <td className="money text-right font-medium">{formatMoney(item.total_due, locale)}</td>
                <td className="text-xs text-muted">{packs.data?.items?.find((pack) => pack.id === item.rule_pack_id)?.version ?? '—'}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="text-right">
                  <button onClick={() => setSelected(item.id)} className="text-xs font-medium text-brand hover:underline">
                    {dict.derivation}
                  </button>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader title={dict.rulePack} subtitle={locale === 'sq' ? 'Burimi i vetëm i normave dhe afateve' : 'The only source of rates and deadlines'} />
        <div className="space-y-3 px-4 py-3">
          {(packs.data?.items ?? []).map((pack) => (
            <div key={pack.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 pb-2 last:border-0">
              <div>
                <p className="text-sm font-medium text-ink">
                  {pack.title} · {pack.version}
                </p>
                <p className="text-2xs text-muted">
                  {locale === 'sq' ? 'Në fuqi nga' : 'Effective from'} {formatDate(pack.effective_from, locale)} · hash {pack.hash.slice(0, 12)}…
                </p>
              </div>
              <div className="flex gap-2">
                <Badge tone={pack.status === 'ACTIVE' ? 'ok' : 'neutral'}>{pack.status.toLowerCase()}</Badge>
                <Badge tone={pack.verification === 'LEGALLY_VERIFIED' ? 'ok' : 'warn'}>{pack.verification.replace(/_/g, ' ').toLowerCase()}</Badge>
              </div>
            </div>
          ))}
          <Notice tone="warn">
            {locale === 'sq'
              ? 'Rregullat e shënuara “pending review” pasqyrojnë praktikën administrative dhe duhen konfirmuar nga një profesional i licencuar përpara dorëzimit.'
              : 'Rules marked “pending review” reflect administrative practice and must be confirmed by a licensed professional before filing.'}
          </Notice>
        </div>
      </Card>
    </>
  );
}

function Derivation({ detail, onClose }: { detail: ComputationDetail; onClose: () => void }) {
  const { dict, locale } = useLocale();
  const result = detail.result;
  return (
    <Card className="mt-4">
      <CardHeader
        title={`${dict.derivation} · ${taxLabel(detail.tax_type, locale)} ${formatPeriod(detail.period_start, detail.period_end, locale)}`}
        action={
          <div className="flex items-center gap-2">
            <Badge tone={result?.usesUnverifiedRules ? 'warn' : 'ok'}>
              {result?.usesUnverifiedRules
                ? locale === 'sq'
                  ? 'përfshin rregulla të paverifikuara'
                  : 'includes unverified rules'
                : locale === 'sq'
                  ? 'rregulla të verifikuara'
                  : 'verified rules'}
            </Badge>
            <button onClick={onClose} className="btn-ghost px-2 text-xs">
              {dict.close}
            </button>
          </div>
        }
      />
      {!result ? (
        <div className="p-4 text-sm text-muted">{dict.noData}</div>
      ) : (
        <div className="grid gap-4 p-4 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <Table head={['#', dict.step, dict.calculation, dict.amount]}>
              {result.steps.map((step) => (
                <tr key={step.index}>
                  <td className="w-8 text-xs text-muted">{step.index}</td>
                  <td>
                    <p className="text-sm font-medium text-ink">{step.label}</p>
                    {step.detail ? <p className="text-2xs text-muted">{step.detail}</p> : null}
                    {step.ruleCode ? (
                      <p className="mt-0.5 text-2xs text-slate-400">
                        {step.ruleCode} · {step.legalReference}
                      </p>
                    ) : null}
                  </td>
                  <td className="font-mono text-2xs text-muted">{step.expression ?? '—'}</td>
                  <td className="money text-right">{formatMoney(step.amount, locale)}</td>
                </tr>
              ))}
            </Table>
            {result.warnings.length ? (
              <ul className="mt-3 space-y-1">
                {result.warnings.map((warning, index) => (
                  <li key={index} className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-2xs text-amber-900">
                    {warning}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="space-y-3">
            <div className="rounded-card border border-brand-100 bg-brand-50 p-4">
              <p className="text-2xs font-semibold uppercase tracking-wide text-brand-800">{dict.result}</p>
              <p className="money mt-1 text-3xl font-semibold text-brand-800">{formatMoney(result.totalDue, locale)}</p>
              <p className="mt-1 text-xs text-brand-800">
                {dict.dueDate} {formatDate(result.dueDate, locale)}
              </p>
            </div>
            <div>
              <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{dict.citations}</p>
              <ul className="mt-1 space-y-1">
                {result.citations.map((citation) => (
                  <li key={citation.code} className="text-2xs text-muted">
                    <span className="font-medium text-ink">{citation.code}</span> · {citation.legalReference}
                    {citation.verification !== 'LEGALLY_VERIFIED' ? (
                      <Badge tone="warn">
                        {locale === 'sq' ? 'pa verifikim' : 'unverified'}
                      </Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
            <div className="text-2xs text-muted">
              {dict.rulePack} {result.rulePackVersion} · hash {result.rulePackHash.slice(0, 12)}…
            </div>
            <Link href="/app/declarations" className="btn-secondary w-full text-xs">
              {dict.prepareDeclaration}
            </Link>
          </div>
        </div>
      )}
    </Card>
  );
}
