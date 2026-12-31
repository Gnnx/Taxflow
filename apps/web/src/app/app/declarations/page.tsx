'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Modal, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney, formatPeriod, taxLabel } from '@/lib/format';
import type { Computation, Declaration, List } from '@/lib/types';

export default function DeclarationsPage() {
  const { dict, locale } = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [prepareOpen, setPrepareOpen] = useState(false);
  const [selectedComputation, setSelectedComputation] = useState<string>('');
  const [acknowledge, setAcknowledge] = useState(false);

  const declarations = useAsync(() => api<List<Declaration>>('/v1/declarations'), []);
  const computations = useAsync(() => api<List<Computation>>('/v1/tax/computations?limit=20'), []);

  const act = async (id: string, action: 'review' | 'approve' | 'submit') => {
    setBusy(`${id}:${action}`);
    setError(null);
    try {
      await api(`/v1/declarations/${id}/${action}`, {
        method: 'POST',
        body: JSON.stringify(action === 'submit' ? { acknowledgeUnverified: acknowledge } : {}),
      });
      declarations.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const prepare = async () => {
    const computation = computations.data?.items.find((item) => item.id === selectedComputation);
    if (!computation) return;
    setBusy('prepare');
    setError(null);
    try {
      await api('/v1/declarations', {
        method: 'POST',
        body: JSON.stringify({
          taxType: computation.tax_type,
          periodStart: computation.period_start,
          periodEnd: computation.period_end,
          computationId: computation.id,
        }),
      });
      setPrepareOpen(false);
      declarations.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Prepare failed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHeader
        title={dict.navDeclarations}
        subtitle={
          locale === 'sq'
            ? 'Përgatitja, aprovimi dhe dorëzimi janë hapa të ndarë. Dorëzimi kërkon paketë rregullash të verifikuar ose pranim të shprehur.'
            : 'Preparation, approval and submission are separate steps. Submission requires a verified rule pack or an explicit acknowledgement.'
        }
        action={<Button onClick={() => setPrepareOpen(true)}>{dict.prepareDeclaration}</Button>}
      />

      {error ? <ErrorNote message={error} /> : null}

      <Card className="mt-4">
        <CardHeader title={dict.navDeclarations} subtitle={`${declarations.data?.items.length ?? 0} ${locale === 'sq' ? 'deklarata' : 'declarations'}`} />
        {declarations.loading ? (
          <Skeleton rows={5} />
        ) : !declarations.data?.items.length ? (
          <EmptyState
            title={locale === 'sq' ? 'Nuk ka deklarata' : 'No declarations yet'}
            hint={locale === 'sq' ? 'Përgatit një deklaratë nga një llogaritje ekzistuese.' : 'Prepare one from an existing computation.'}
          />
        ) : (
          <Table head={[dict.taxType, dict.period, dict.amount, dict.status, dict.reference, '']}>
            {declarations.data.items.map((item) => (
              <tr key={item.id}>
                <td className="font-medium text-ink">{taxLabel(item.tax_type, locale)}</td>
                <td className="tnum">{formatPeriod(item.period_start, item.period_end, locale)}</td>
                <td className="money text-right">{formatMoney(item.total_declared, locale)}</td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="text-xs text-muted">{item.reference ?? '—'}</td>
                <td className="text-right">
                  <div className="flex justify-end gap-2">
                    {['DRAFT', 'PREPARED'].includes(item.status) ? (
                      <Button variant="secondary" className="text-2xs" onClick={() => act(item.id, 'review')} disabled={busy !== null}>
                        {locale === 'sq' ? 'Dërgo në rishikim' : 'Send for review'}
                      </Button>
                    ) : null}
                    {item.status === 'IN_REVIEW' ? (
                      <Button className="text-2xs" onClick={() => act(item.id, 'approve')} disabled={busy !== null}>
                        {dict.approve}
                      </Button>
                    ) : null}
                    {item.status === 'APPROVED' ? (
                      <Button className="text-2xs" onClick={() => act(item.id, 'submit')} disabled={busy !== null}>
                        {dict.submit}
                      </Button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <div className="mt-4">
        <Notice tone="warn">
          {locale === 'sq'
            ? 'Ndarja e detyrave: përgatitësi nuk mund ta aprovоjë deklaratën e vet; dorëzimi regjistrohet me referencë të jashtme.'
            : 'Separation of duties: the preparer cannot approve their own declaration; submission records the external reference.'}
        </Notice>
      </div>

      <Modal
        open={prepareOpen}
        title={dict.prepareDeclaration}
        onClose={() => setPrepareOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPrepareOpen(false)}>
              {dict.cancel}
            </Button>
            <Button onClick={prepare} disabled={!selectedComputation || busy !== null}>
              {busy === 'prepare' ? dict.loading : dict.prepareDeclaration}
            </Button>
          </>
        }
      >
        <p className="text-xs text-muted">
          {locale === 'sq'
            ? 'Deklarata lidhet me një llogaritje ekzistuese — shifrat nuk rillogariten.'
            : 'The declaration links to an existing computation — figures are not recalculated.'}
        </p>
        <select className="input mt-3" value={selectedComputation} onChange={(event) => setSelectedComputation(event.target.value)}>
          <option value="">{locale === 'sq' ? 'Zgjidh llogaritjen…' : 'Select a computation…'}</option>
          {(computations.data?.items ?? []).map((item) => (
            <option key={item.id} value={item.id}>
              {taxLabel(item.tax_type, locale)} · {formatPeriod(item.period_start, item.period_end, locale)} · {formatMoney(item.total_due, locale)}
            </option>
          ))}
        </select>
        <label className="mt-3 flex items-start gap-2 text-xs text-muted">
          <input type="checkbox" checked={acknowledge} onChange={(event) => setAcknowledge(event.target.checked)} className="mt-0.5" />
          {locale === 'sq'
            ? 'Pranoj dorëzimin edhe nëse paketa e rregullave përmban rregulla në pritje të verifikimit.'
            : 'I accept submitting even if the rule pack contains rules pending verification.'}
        </label>
        <div className="mt-3 text-2xs text-muted">
          {locale === 'sq' ? 'Llogaritjet e fundit:' : 'Recent computations:'} {computations.data?.items.length ?? 0}
        </div>
      </Modal>
    </>
  );
}
