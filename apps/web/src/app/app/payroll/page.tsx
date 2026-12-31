'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney, monthName } from '@/lib/format';
import type { Employee, List, PayrollRun } from '@/lib/types';

export default function PayrollPage() {
  const { dict, locale } = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth() + 1);

  const employees = useAsync(() => api<List<Employee>>('/v1/employees'), []);
  const runs = useAsync(() => api<List<PayrollRun>>('/v1/payroll/runs?limit=12'), []);
  const inconsistencies = useAsync(() => api<List<{ code: string; message: string }>>('/v1/payroll/inconsistencies'), []);

  const act = async (runId: string, action: 'calculate' | 'approve' | 'post') => {
    setBusy(`${runId}:${action}`);
    setError(null);
    try {
      await api(`/v1/payroll/runs/${runId}/${action}`, { method: 'POST', body: JSON.stringify({}) });
      runs.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const createRun = async () => {
    setBusy('create');
    setError(null);
    try {
      await api('/v1/payroll/runs', { method: 'POST', body: JSON.stringify({ year, month }) });
      runs.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not create the run');
    } finally {
      setBusy(null);
    }
  };

  const rows = runs.data?.items ?? [];
  const people = employees.data?.items ?? [];

  return (
    <>
      <PageHeader
        title={dict.navPayroll}
        subtitle={
          locale === 'sq'
            ? 'Paga bruto €1.500 jep neto €1.343,00: kontributi 5% i punëmarrësit dhe tatimi progresiv llogariten hap pas hapi.'
            : 'A €1,500 gross salary yields €1,343.00 net: the 5% employee contribution and progressive tax are computed step by step.'
        }
        action={<Button onClick={createRun} disabled={busy !== null}>{dict.createRun}</Button>}
      />

      {error ? <ErrorNote message={error} /> : null}

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="month">
            {dict.period}
          </label>
          <div className="flex gap-2">
            <input id="month" type="number" min={1} max={12} className="input w-20" value={month} onChange={(event) => setMonth(Number(event.target.value))} />
            <input type="number" className="input w-24" value={year} onChange={(event) => setYear(Number(event.target.value))} />
          </div>
        </div>
        <p className="pb-2 text-xs text-muted">
          {monthName(month, locale)} {year}
        </p>
      </div>

      <Card className="mt-4">
        <CardHeader title={dict.payrollRuns} subtitle={`${rows.length} ${locale === 'sq' ? 'përpunime' : 'runs'}`} />
        {runs.loading ? (
          <Skeleton rows={4} />
        ) : rows.length === 0 ? (
          <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Krijo përpunimin e muajit.' : 'Create this month’s run.'} />
        ) : (
          <Table head={[dict.period, dict.gross, dict.incomeTax, dict.pension, dict.net, dict.status, '']}>
            {rows.map((run) => (
              <tr key={run.id}>
                <td className="font-medium text-ink">
                  {monthName(run.month, locale)} {run.year}
                  <p className="text-2xs text-muted">
                    {run.totals.employees} {dict.employees.toLowerCase()}
                  </p>
                </td>
                <td className="money text-right">{formatMoney(run.totals.gross, locale)}</td>
                <td className="money text-right">{formatMoney(run.totals.incomeTax, locale)}</td>
                <td className="money text-right">{formatMoney(run.totals.employeePension + run.totals.employerPension, locale)}</td>
                <td className="money text-right font-medium">{formatMoney(run.totals.net, locale)}</td>
                <td>
                  <div className="flex flex-col gap-1">
                    <StatusBadge status={run.status} />
                    {run.totals.usesUnverifiedRules ? <Badge tone="warn">{locale === 'sq' ? 'rregulla pa verifikim' : 'unverified rules'}</Badge> : null}
                  </div>
                </td>
                <td className="text-right">
                  <div className="flex justify-end gap-2">
                    {run.status === 'DRAFT' ? (
                      <Button variant="secondary" className="text-2xs" onClick={() => act(run.id, 'calculate')} disabled={busy !== null}>
                        {dict.calculate}
                      </Button>
                    ) : null}
                    {run.status === 'CALCULATED' ? (
                      <Button className="text-2xs" onClick={() => act(run.id, 'approve')} disabled={busy !== null}>
                        {dict.approve}
                      </Button>
                    ) : null}
                    {run.status === 'APPROVED' ? (
                      <Button className="text-2xs" onClick={() => act(run.id, 'post')} disabled={busy !== null}>
                        {dict.post}
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title={dict.employees} subtitle={locale === 'sq' ? 'Të dhënat personale janë të mbrojtura: vetëm 4 shifrat e fundit' : 'Personal data is protected: last four digits only'} />
          {people.length === 0 ? (
            <EmptyState title={dict.noData} />
          ) : (
            <Table head={[locale === 'sq' ? 'Emri' : 'Name', locale === 'sq' ? 'Pozita' : 'Position', dict.gross, locale === 'sq' ? 'Kontrata' : 'Contract']}>
              {people.map((person) => (
                <tr key={person.id}>
                  <td>
                    <p className="font-medium text-ink">{person.full_name}</p>
                    <p className="text-2xs text-muted">
                      ID …{person.personal_id_last4 ?? '—'} · {person.bank_account_masked ?? '—'}
                    </p>
                  </td>
                  <td className="text-xs">{person.position ?? person.department ?? '—'}</td>
                  <td className="money text-right">{formatMoney(person.gross_salary + person.allowances, locale)}</td>
                  <td className="text-xs text-muted">{person.contract_type.replace(/_/g, ' ').toLowerCase()}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title={locale === 'sq' ? 'Kontrollat e pagave' : 'Payroll checks'} />
          <div className="px-4 py-3">
            {inconsistencies.data?.items.length ? (
              <ul className="space-y-2">
                {inconsistencies.data.items.map((item) => (
                  <li key={item.code} className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-2xs text-amber-900">
                    {item.message}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted">
                {locale === 'sq' ? 'Nuk u gjet parregullsi në përputhjen e pagave me kontratat.' : 'No payroll inconsistencies against contracts were found.'}
              </p>
            )}
            <div className="mt-3">
              <Notice tone="neutral">
                {locale === 'sq'
                  ? 'Postimi i një përpunimi krijon detyrime tatimore dhe është i pakthyeshëm.'
                  : 'Posting a run creates tax obligations and cannot be undone.'}
              </Notice>
            </div>
            {rows[0]?.posted_at ? (
              <p className="mt-2 text-2xs text-muted">
                {locale === 'sq' ? 'I fundit i postuar' : 'Last posted'}: {formatDate(rows[0].posted_at, locale)}
              </p>
            ) : null}
          </div>
        </Card>
      </div>
    </>
  );
}
