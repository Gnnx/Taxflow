'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, KeyValue, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney, formatNumber, formatPercent } from '@/lib/format';
import type { List, Property, PropertyBill } from '@/lib/types';

interface Summary {
  year: number;
  assessed: number;
  computed: number;
  variance: number;
  outstanding: number;
  bills: number;
}

export default function PropertyTaxPage() {
  const { dict, locale } = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const summary = useAsync(() => api<Summary>('/v1/properties/summary'), []);
  const properties = useAsync(() => api<List<Property>>('/v1/properties'), []);
  const bills = useAsync(() => api<List<PropertyBill>>('/v1/properties/bills?limit=25'), []);

  const recompute = async (propertyId: string) => {
    setBusy(propertyId);
    setError(null);
    try {
      await api(`/v1/properties/${propertyId}/compute`, { method: 'POST', body: JSON.stringify({ year: summary.data?.year ?? new Date().getFullYear() }) });
      bills.reload();
      summary.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Recompute failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        title={dict.navProperty}
        subtitle={
          locale === 'sq'
            ? 'Fatura komunale është dokumenti ligjor; platforma rillogarit dhe tregon diferencën, pa e mbishkruar kurrë faturën.'
            : 'The municipal bill is the legal document; the platform recomputes and shows the variance without ever overwriting the bill.'
        }
      />

      {error ? <ErrorNote message={error} /> : null}

      <div className="mt-4 grid gap-4 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.assessed}</p>
          <p className="money mt-1 text-xl font-semibold">{formatMoney(summary.data?.assessed ?? 0, locale)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{locale === 'sq' ? 'Rillogaritur' : 'Recomputed'}</p>
          <p className="money mt-1 text-xl font-semibold">{formatMoney(summary.data?.computed ?? 0, locale)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.variance}</p>
          <p className="money mt-1 text-xl font-semibold">{formatMoney(summary.data?.variance ?? 0, locale, true)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.outstanding}</p>
          <p className="money mt-1 text-xl font-semibold text-rose-700">{formatMoney(summary.data?.outstanding ?? 0, locale)}</p>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title={dict.properties} />
        {properties.loading ? (
          <Skeleton rows={3} />
        ) : !properties.data?.items.length ? (
          <EmptyState title={dict.noData} hint={locale === 'sq' ? 'Shto pronën e parë.' : 'Add your first property.'} />
        ) : (
          <div className="grid gap-4 p-4 lg:grid-cols-2">
            {properties.data.items.map((item) => (
              <div key={item.id} className="rounded-card border border-line p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-ink">{item.label}</p>
                    <p className="text-2xs text-muted">{item.address}</p>
                  </div>
                  <Badge tone="brand">{item.category.toLowerCase()}</Badge>
                </div>
                <div className="mt-3">
                  <KeyValue
                    items={[
                      [dict.municipality, locale === 'sq' ? item.municipality_name_sq ?? '—' : item.municipality_name_en ?? '—'],
                      [locale === 'sq' ? 'Zona' : 'Zone', item.zone ?? '—'],
                      [dict.area, `${formatNumber(item.area_m2, locale)} m²`],
                      [locale === 'sq' ? 'Baza e vlerësimit' : 'Valuation base', formatMoney(item.valuation_base, locale)],
                      [locale === 'sq' ? 'Viti i vlerësimit' : 'Valuation year', String(item.valuation_year)],
                      [locale === 'sq' ? 'Pjesa e pronësisë' : 'Ownership share', formatPercent(item.ownership_share, locale)],
                    ]}
                  />
                </div>
                <div className="mt-3 flex justify-end">
                  <Button variant="secondary" className="text-2xs" onClick={() => recompute(item.id)} disabled={busy !== null}>
                    {busy === item.id ? dict.loading : locale === 'sq' ? 'Rillogarit' : 'Recompute'}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader title={locale === 'sq' ? 'Faturat komunale' : 'Municipal bills'} subtitle={locale === 'sq' ? 'Diferenca mbi €1,00 trajtohet si parregullsi' : 'A variance above €1.00 is raised as an inconsistency'} />
        {bills.loading ? (
          <Skeleton rows={3} />
        ) : !bills.data?.items.length ? (
          <EmptyState title={dict.noData} />
        ) : (
          <Table head={[locale === 'sq' ? 'Prona' : 'Property', dict.period, dict.assessed, locale === 'sq' ? 'Rillogaritur' : 'Computed', dict.variance, dict.status]}>
            {bills.data.items.map((bill) => (
              <tr key={bill.id}>
                <td>
                  <p className="font-medium text-ink">{bill.property_label}</p>
                  <p className="text-2xs text-muted">
                    {locale === 'sq' ? bill.municipality_name_sq : bill.municipality_name_en}
                  </p>
                </td>
                <td className="tnum text-xs">
                  {bill.year} · {bill.installment} · {formatDate(bill.due_date, locale)}
                </td>
                <td className="money text-right">{formatMoney(bill.assessed_amount, locale)}</td>
                <td className="money text-right">{formatMoney(bill.computed_amount, locale)}</td>
                <td className={`money text-right ${Math.abs(bill.variance) > 1 ? 'font-semibold text-amber-700' : ''}`}>
                  {formatMoney(bill.variance, locale, true)}
                </td>
                <td>
                  <StatusBadge status={bill.status} />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4">
        <Notice tone="neutral">
          {locale === 'sq'
            ? 'Fatura zyrtare mbetet dokumenti ligjor. Nëse rillogaritja ndryshon mbi tolerancën, hapet një parregullsi për rishikim njerëzor.'
            : 'The official bill remains the legal document. If the recomputation differs beyond tolerance, an inconsistency is opened for human review.'}
        </Notice>
      </div>
    </>
  );
}
