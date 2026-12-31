'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Notice, PageHeader, Skeleton, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatMoney } from '@/lib/format';
import type { List } from '@/lib/types';

interface CatalogEntry {
  code: string;
  title: string;
  description: string;
  format: string[];
}

interface Report {
  title: string;
  columns: string[];
  rows: (string | number)[][];
  totals?: Record<string, string | number>;
  derivation?: { index: number; label: string; expression?: string; amount: number; legalReference?: string }[];
}

export default function ReportsPage() {
  const { dict, locale } = useLocale();
  const now = new Date();
  const [year, setYear] = useState(now.getUTCFullYear());
  const [month, setMonth] = useState(now.getUTCMonth() + 1);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const catalog = useAsync(() => api<List<CatalogEntry>>('/v1/reports/catalog'), []);

  const generate = async (code: string) => {
    setBusy(code);
    setError(null);
    try {
      const result = await api<Report>(`/v1/reports/${code}/generate`, { method: 'POST', body: JSON.stringify({ year, month }) });
      setReport(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Report failed');
    } finally {
      setBusy(null);
    }
  };

  const downloadCsv = () => {
    if (!report) return;
    const header = report.columns.join(',');
    const body = report.rows.map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `taxflow-${report.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <PageHeader
        title={dict.navReports}
        subtitle={locale === 'sq' ? 'Raportet rindërtohen nga të dhënat e librit dhe mbajnë zbërthimin e tyre.' : 'Reports are rebuilt from the ledger and keep their derivation.'}
      />

      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="year">
            {locale === 'sq' ? 'Viti' : 'Year'}
          </label>
          <input id="year" type="number" className="input w-28" value={year} onChange={(event) => setYear(Number(event.target.value))} />
        </div>
        <div>
          <label className="label" htmlFor="month">
            {locale === 'sq' ? 'Muaji' : 'Month'}
          </label>
          <input id="month" type="number" min={1} max={12} className="input w-24" value={month} onChange={(event) => setMonth(Number(event.target.value))} />
        </div>
      </div>

      {error ? (
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader title={locale === 'sq' ? 'Katalogu' : 'Catalogue'} />
          {catalog.loading ? (
            <Skeleton rows={5} />
          ) : (
            <ul className="divide-y divide-line/70">
              {(catalog.data?.items ?? []).map((entry) => (
                <li key={entry.code} className="px-4 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-ink">{entry.title}</p>
                      <p className="mt-0.5 text-2xs text-muted">{entry.description}</p>
                    </div>
                    <Button variant="ghost" className="text-2xs" onClick={() => generate(entry.code)} disabled={busy !== null}>
                      {busy === entry.code ? dict.loading : locale === 'sq' ? 'Gjenero' : 'Generate'}
                    </Button>
                  </div>
                  <div className="mt-1 flex gap-1">
                    {entry.format.map((format) => (
                      <Badge key={format} tone="neutral">
                        {format}
                      </Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader
            title={report?.title ?? (locale === 'sq' ? 'Rezultati' : 'Result')}
            action={
              report ? (
                <Button variant="secondary" className="text-2xs" onClick={downloadCsv}>
                  CSV
                </Button>
              ) : null
            }
          />
          {!report ? (
            <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Zgjidh një raport nga katalogu.' : 'Pick a report from the catalogue.'} />
          ) : (
            <div>
              <Table head={report.columns}>
                {report.rows.map((row, index) => (
                  <tr key={index}>
                    {row.map((cell, cellIndex) => (
                      <td key={cellIndex} className={cellIndex === 0 ? 'text-sm' : 'money text-right'}>
                        {typeof cell === 'number' ? formatMoney(cell, locale) : cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </Table>
              {report.totals ? (
                <div className="flex flex-wrap gap-4 border-t border-line px-4 py-3 text-xs">
                  {Object.entries(report.totals).map(([key, value]) => (
                    <span key={key} className="text-muted">
                      {key}: <span className="money font-semibold text-ink">{typeof value === 'number' ? formatMoney(value, locale) : value}</span>
                    </span>
                  ))}
                </div>
              ) : null}
              {report.derivation?.length ? (
                <div className="border-t border-line px-4 py-3">
                  <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{dict.derivation}</p>
                  <ul className="mt-1 space-y-1">
                    {report.derivation.map((step) => (
                      <li key={step.index} className="text-2xs text-muted">
                        <span className="font-medium text-ink">{step.label}</span> — {step.expression ?? '—'}
                        {step.legalReference ? <span className="text-slate-400"> · {step.legalReference}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
        </Card>
      </div>

      <div className="mt-4">
        <Notice tone="neutral">
          {locale === 'sq'
            ? 'Eksportet përmbajnë shifra dhe zbërthim; nuk përmbajnë të dhëna personale përtej asaj që kërkon raporti.'
            : 'Exports contain figures and derivation; they carry no personal data beyond what the report needs.'}
        </Notice>
      </div>
    </>
  );
}
