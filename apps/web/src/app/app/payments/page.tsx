'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Modal, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { daysUntil, formatDate, formatMoney, taxLabel } from '@/lib/format';
import type { List, Obligation, Payment } from '@/lib/types';

interface Instruction {
  id: string;
  obligation_id: string;
  amount: number;
  status: string;
  created_at: string;
  reference?: string | null;
}

export default function PaymentsPage() {
  const { dict, locale } = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [authorise, setAuthorise] = useState<Instruction | null>(null);

  const obligations = useAsync(() => api<List<Obligation>>('/v1/obligations'), []);
  const instructions = useAsync(() => api<List<Instruction>>('/v1/payment-instructions'), []);
  const payments = useAsync(() => api<List<Payment>>('/v1/payments'), []);

  const createInstruction = async (obligation: Obligation) => {
    setBusy(obligation.id);
    setError(null);
    try {
      await api(`/v1/obligations/${obligation.id}/instruction`, { method: 'POST', body: JSON.stringify({}) });
      instructions.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const confirmAuthorise = async () => {
    if (!authorise) return;
    setBusy(authorise.id);
    setError(null);
    try {
      await api(`/v1/payment-instructions/${authorise.id}/authorise`, {
        method: 'POST',
        body: JSON.stringify({ acknowledge: true }),
      });
      instructions.reload();
      payments.reload();
      setAuthorise(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const open = (obligations.data?.items ?? []).filter((item) => item.status !== 'SETTLED');
  const total = open.reduce((sum, item) => sum + Number(item.balance ?? 0), 0);

  return (
    <>
      <PageHeader
        title={dict.navPayments}
        subtitle={
          locale === 'sq'
            ? 'Platforma përgatit udhëzimin e pagesës; paratë lëvizin vetëm pas autorizimit tënd të shprehur.'
            : 'The platform prepares the payment instruction; money only moves after your explicit authorisation.'
        }
      />

      {error ? <ErrorNote message={error} /> : null}

      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.outstanding}</p>
          <p className="money mt-1 text-2xl font-semibold text-ink">{formatMoney(total, locale)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.overdue}</p>
          <p className="money mt-1 text-2xl font-semibold text-rose-700">
            {formatMoney(
              open.filter((item) => daysUntil(item.due_date) < 0).reduce((sum, item) => sum + Number(item.balance ?? 0), 0),
              locale,
            )}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.paymentInstructions}</p>
          <p className="tnum mt-1 text-2xl font-semibold text-ink">{instructions.data?.items.length ?? 0}</p>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title={dict.obligations} subtitle={`${open.length} ${locale === 'sq' ? 'të hapura' : 'open'}`} />
        {obligations.loading ? (
          <Skeleton rows={5} />
        ) : !obligations.data?.items.length ? (
          <EmptyState title={dict.noData} />
        ) : (
          <Table head={[dict.taxType, dict.period, dict.dueDate, dict.amount, dict.balance, dict.status, '']}>
            {obligations.data.items.map((item) => {
              const remaining = daysUntil(item.due_date);
              return (
                <tr key={item.id}>
                  <td className="font-medium text-ink">
                    {taxLabel(item.tax_type, locale)}
                    <p className="text-2xs text-muted">{item.authority.replace(/_/g, ' ').toLowerCase()}</p>
                  </td>
                  <td className="tnum text-xs">{formatDate(item.period_start, locale)}</td>
                  <td className="tnum">
                    {formatDate(item.due_date, locale)}
                    {item.status !== 'SETTLED' ? (
                      <span className={remaining < 0 ? 'ml-2 text-2xs text-rose-700' : 'ml-2 text-2xs text-muted'}>
                        {remaining < 0 ? `${Math.abs(remaining)} ${dict.daysAgo}` : `${remaining} ${dict.daysLeft}`}
                      </span>
                    ) : null}
                  </td>
                  <td className="money text-right">{formatMoney(item.amount, locale)}</td>
                  <td className="money text-right font-medium">{formatMoney(item.balance, locale)}</td>
                  <td>
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="text-right">
                    {item.status !== 'SETTLED' ? (
                      <Button variant="secondary" className="text-2xs" onClick={() => createInstruction(item)} disabled={busy !== null}>
                        {busy === item.id ? dict.loading : dict.createInstruction}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader title={dict.paymentInstructions} />
        {!instructions.data?.items.length ? (
          <EmptyState title={locale === 'sq' ? 'Nuk ka udhëzime' : 'No instructions'} hint={locale === 'sq' ? 'Krijo një udhëzim nga një detyrim i hapur.' : 'Create one from an open obligation.'} />
        ) : (
          <Table head={[dict.amount, dict.status, '', '']}>
            {instructions.data.items.map((item) => (
              <tr key={item.id}>
                <td className="money">{formatMoney(item.amount, locale)}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="text-2xs text-muted">{formatDate(item.created_at, locale)}</td>
                <td className="text-right">
                  {item.status !== 'AUTHORISED' && item.status !== 'PAID' ? (
                    <Button className="text-2xs" onClick={() => setAuthorise(item)}>
                      {dict.authorise}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader title={dict.payments} />
        {!payments.data?.items.length ? (
          <EmptyState title={dict.noData} />
        ) : (
          <Table head={[dict.paidOn, dict.amount, dict.method, dict.reference, dict.status]}>
            {payments.data.items.map((item) => (
              <tr key={item.id}>
                <td className="tnum">{formatDate(item.paid_on, locale)}</td>
                <td className="money text-right">{formatMoney(item.amount, locale)}</td>
                <td className="text-xs">{item.method.replace(/_/g, ' ').toLowerCase()}</td>
                <td className="text-xs text-muted">{item.reference ?? '—'}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4">
        <Notice tone="neutral">
          {locale === 'sq'
            ? 'Regjistrimi i pagesës nuk e shlyen automatikisht detyrimin: shlyerja ndodh kur pagesa përputhet me detyrimin.'
            : 'Recording a payment does not settle an obligation automatically: settlement happens when the payment is matched to it.'}
        </Notice>
      </div>

      <Modal
        open={Boolean(authorise)}
        title={dict.authorise}
        onClose={() => setAuthorise(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAuthorise(null)}>
              {dict.cancel}
            </Button>
            <Button onClick={confirmAuthorise} disabled={busy !== null}>
              {busy ? dict.loading : dict.authorise}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {locale === 'sq'
            ? 'Autorizimi regjistrohet në auditim me identitetin dhe kohën tënde. Platforma nuk ekzekuton pagesën vetë.'
            : 'Authorisation is recorded in the audit log with your identity and the time. The platform does not execute the payment itself.'}
        </p>
        {authorise ? (
          <div className="mt-3 flex items-center justify-between rounded border border-line px-3 py-2">
            <span className="text-xs text-muted">{dict.amount}</span>
            <span className="money font-semibold">{formatMoney(authorise.amount, locale)}</span>
          </div>
        ) : null}
        <p className="mt-3 text-2xs text-muted">
          <Badge tone="warn">{locale === 'sq' ? 'Veprim i pakthyeshëm' : 'Consequential action'}</Badge>
        </p>
      </Modal>
    </>
  );
}
