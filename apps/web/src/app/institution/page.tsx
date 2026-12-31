'use client';

import Link from 'next/link';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Grid, Notice, PageHeader, Skeleton, StatTile, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import type { List } from '@/lib/types';

interface Overview {
  totalAssessed: number;
  totalCollected: number;
  outstanding: number;
  filingRate: number;
  taxpayers?: number;
  openCases?: number;
  byMunicipality?: { name: string; assessed: number; collected: number; outstanding: number }[];
  ageing?: { bucket: string; amount: number }[];
}

interface Case {
  id: string;
  taxpayer_name?: string | null;
  title?: string;
  subject?: string;
  status: string;
  priority?: string;
  opened_at?: string;
  created_at?: string;
}

export default function InstitutionPage() {
  const { dict, locale } = useLocale();
  const overview = useAsync(() => api<Overview>('/v1/institution/overview'), []);
  const cases = useAsync(() => api<List<Case>>('/v1/institution/cases'), []);

  const data = overview.data;

  return (
    <>
      <PageHeader
        title={locale === 'sq' ? 'Pamje institucionale' : 'Institutional view'}
        subtitle={
          locale === 'sq'
            ? 'Të dhëna të agreguara. Hyrja në dosjen e një tatimpaguesi kërkon arsye dhe regjistrohet në auditim.'
            : 'Aggregate data. Opening a taxpayer file requires a stated purpose and is written to the audit log.'
        }
        action={
          <Link href="/app" className="btn-secondary">
            {locale === 'sq' ? 'Kthehu te klienti' : 'Back to client view'}
          </Link>
        }
      />

      <div className="mb-4">
        <Notice tone="warn">
          {locale === 'sq'
            ? 'Qasja institucionale është e kufizuar me grante: secili grant ka qëllim, fushëveprim dhe afat.'
            : 'Institutional access is grant-gated: each grant carries a purpose, a scope and an expiry.'}
        </Notice>
      </div>

      {overview.loading ? (
        <Grid>
          {[0, 1, 2, 3].map((key) => (
            <Card key={key}>
              <Skeleton rows={2} />
            </Card>
          ))}
        </Grid>
      ) : overview.error ? (
        <ErrorNote message={overview.error} />
      ) : (
        <>
          <Grid>
            <StatTile label={locale === 'sq' ? 'Vlerësuar gjithsej' : 'Total assessed'} value={formatMoney(data?.totalAssessed ?? 0, locale)} emphasis />
            <StatTile label={locale === 'sq' ? 'Arkëtuar' : 'Collected'} value={formatMoney(data?.totalCollected ?? 0, locale)} />
            <StatTile label={locale === 'sq' ? 'Pa arkëtuar' : 'Outstanding'} value={formatMoney(data?.outstanding ?? 0, locale)} tone="danger" />
            <StatTile label={locale === 'sq' ? 'Norma e deklarimit' : 'Filing rate'} value={formatPercent((data?.filingRate ?? 0) > 1 ? (data?.filingRate ?? 0) / 100 : data?.filingRate ?? 0, locale)} />
          </Grid>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader title={locale === 'sq' ? 'Sipas komunës' : 'By municipality'} />
              {data?.byMunicipality?.length ? (
                <Table head={[dict.municipality, locale === 'sq' ? 'Vlerësuar' : 'Assessed', locale === 'sq' ? 'Arkëtuar' : 'Collected', locale === 'sq' ? 'Pa arkëtuar' : 'Outstanding']}>
                  {data.byMunicipality.map((row) => (
                    <tr key={row.name}>
                      <td className="text-sm">{row.name}</td>
                      <td className="money text-right">{formatMoney(row.assessed, locale)}</td>
                      <td className="money text-right">{formatMoney(row.collected, locale)}</td>
                      <td className="money text-right text-rose-700">{formatMoney(row.outstanding, locale)}</td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Nuk ka të dhëna komunale për këtë grant.' : 'No municipal data for this grant.'} />
              )}
            </Card>

            <Card>
              <CardHeader title={locale === 'sq' ? 'Vjetërsia e borxhit' : 'Outstanding ageing'} />
              {data?.ageing?.length ? (
                <ul className="divide-y divide-line/70">
                  {data.ageing.map((bucket) => (
                    <li key={bucket.bucket} className="flex items-center justify-between px-4 py-2 text-sm">
                      <span className="text-muted">{bucket.bucket}</span>
                      <span className="money font-medium">{formatMoney(bucket.amount, locale)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title={dict.noData} />
              )}
            </Card>
          </div>
        </>
      )}

      <Card className="mt-4">
        <CardHeader
          title={locale === 'sq' ? 'Rastet' : 'Cases'}
          subtitle={locale === 'sq' ? 'Hapja e një rasti kërkon arsye dhe regjistrohet.' : 'Opening a case requires a purpose and is logged.'}
          action={<Badge tone="neutral">{cases.data?.items.length ?? 0}</Badge>}
        />
        {cases.loading ? (
          <Skeleton rows={4} />
        ) : !cases.data?.items.length ? (
          <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Nuk ka raste të hapura.' : 'No open cases.'} />
        ) : (
          <Table head={[locale === 'sq' ? 'Rasti' : 'Case', locale === 'sq' ? 'Tatimpaguesi' : 'Taxpayer', dict.status, locale === 'sq' ? 'Hapur' : 'Opened']}>
            {cases.data.items.map((item) => (
              <tr key={item.id}>
                <td className="text-sm font-medium text-ink">{item.title ?? item.subject ?? item.id.slice(0, 8)}</td>
                <td className="text-xs">{item.taxpayer_name ?? '—'}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="tnum text-xs">{formatDate(item.opened_at ?? item.created_at ?? null, locale)}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={locale === 'sq' ? 'Statistika të tjera' : 'Other statistics'} />
          <div className="grid grid-cols-2 gap-3 px-4 py-3 text-sm">
            <div>
              <p className="text-2xs uppercase tracking-wide text-muted">{locale === 'sq' ? 'Tatimpagues' : 'Taxpayers'}</p>
              <p className="tnum mt-1 font-semibold">{formatNumber(data?.taxpayers ?? 0, locale)}</p>
            </div>
            <div>
              <p className="text-2xs uppercase tracking-wide text-muted">{locale === 'sq' ? 'Raste të hapura' : 'Open cases'}</p>
              <p className="tnum mt-1 font-semibold">{formatNumber(data?.openCases ?? cases.data?.items.length ?? 0, locale)}</p>
            </div>
          </div>
        </Card>
        <Card>
          <CardHeader title={locale === 'sq' ? 'Kufizimet' : 'Limits'} />
          <div className="px-4 py-3 text-xs text-muted">
            {locale === 'sq'
              ? 'Institucioni nuk mund të ndryshojë deklarata, të aprovojë pagesa ose të shohë të dhëna jashtë grantit aktiv. Çdo përpjekje refuzohet dhe regjistrohet.'
              : 'An institution cannot modify declarations, approve payments or read data outside the active grant. Every attempt is denied and logged.'}
          </div>
        </Card>
      </div>
    </>
  );
}
