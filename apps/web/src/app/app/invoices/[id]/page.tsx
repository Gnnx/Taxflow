'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, Confidence, ErrorNote, KeyValue, Modal, Notice, SeverityBadge, Skeleton, StatusBadge } from '@/components/ui';
import { DeleteDocumentButton } from '@/components/delete-document';
import { ApiError, api, useAsync } from '@/lib/client';
import { formatDate, formatMoney } from '@/lib/format';
import type { DocumentDetail } from '@/lib/types';

interface ExtractedFields {
  invoiceNumber?: string | null;
  issueDate?: string | null;
  dueDate?: string | null;
  supplier?: { name?: string | null; vatNumber?: string | null };
  customer?: { name?: string | null; vatNumber?: string | null };
  currency?: string;
  subtotal?: number | null;
  vatAmount?: number | null;
  total?: number | null;
  vatRate?: number | null;
  suggestedCategoryLabel?: string | null;
  paymentMethod?: string | null;
  iban?: string | null;
  lineItems?: { description: string; quantity?: number; netAmount: number; vatRate: number; vatAmount: number }[];
}

export default function DocumentReviewPage() {
  const { dict, locale } = useLocale();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [duplicateConfirm, setDuplicateConfirm] = useState(false);
  const [reason, setReason] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({});

  const document = useAsync(() => api<DocumentDetail>(`/v1/documents/${id}`), [id]);

  const act = async (action: 'approve' | 'reject' | 'reextract' | 'review', body?: unknown) => {
    setBusy(action);
    setError(null);
    try {
      await api(`/v1/documents/${id}/${action}`, { method: 'POST', body: JSON.stringify(body ?? {}) });
      if (action === 'reject') {
        router.push('/app/invoices');
        return;
      }
      setDuplicateConfirm(false);
      document.reload();
    } catch (cause) {
      // A suspected duplicate is a confirmation, not a dead end: the human decides.
      if (action === 'approve' && cause instanceof ApiError && cause.code === 'DUPLICATE_SUSPECT') {
        setDuplicateConfirm(true);
        setError(typeof cause.message === 'string' ? cause.message : null);
      } else {
        setError(cause instanceof Error ? cause.message : 'Action failed');
      }
    } finally {
      setBusy(null);
      setRejectOpen(false);
    }
  };

  const saveCorrections = async () => {
    const fields: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(edits)) {
      if (!value) continue;
      if (key === 'supplierName') fields.supplier = { name: value };
      else if (key === 'invoiceNumber') fields.invoiceNumber = value;
      else if (key === 'issueDate') fields.issueDate = value;
      else if (key === 'total') fields.total = Number(value);
      else if (key === 'subtotal') fields.subtotal = Number(value);
      else if (key === 'vatAmount') fields.vatAmount = Number(value);
    }
    await act('review', { corrections: fields, note: locale === 'sq' ? 'Korrigjim manual' : 'Manual correction' });
    setEdits({});
  };

  const doc = document.data;
  const fields = (doc?.extraction?.fields ?? {}) as unknown as ExtractedFields;
  const blocking = (doc?.extraction?.validations ?? []).filter((validation) => validation.severity === 'ERROR');

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/app/invoices" className="text-xs text-muted hover:text-brand">
            ← {dict.navInvoices}
          </Link>
          <h1 className="mt-1 text-xl font-semibold text-ink">{doc?.supplier ?? doc?.filename ?? dict.loading}</h1>
          <p className="mt-0.5 text-xs text-muted">
            {doc?.filename} · {doc ? `${(doc.sizeBytes / 1024).toFixed(0)} KB` : ''} {doc ? <StatusBadge status={doc.status} /> : null}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/api/proxy/v1/documents/${id}/file`}
            target="_blank"
            rel="noreferrer"
            className="btn-secondary"
          >
            {locale === 'sq' ? 'Hap dokumentin origjinal' : 'Open the original'}
          </a>
          <Button variant="secondary" onClick={() => act('reextract')} disabled={busy !== null}>
            {busy === 'reextract' ? dict.loading : locale === 'sq' ? 'Rilexo automatikisht' : 'Re-run extraction'}
          </Button>
          <Button variant="danger" onClick={() => setRejectOpen(true)} disabled={busy !== null}>
            {dict.reject}
          </Button>
          {doc ? (
            <DeleteDocumentButton
              id={id}
              filename={doc.filename}
              status={doc.status}
              className="text-sm"
              onDeleted={() => router.push('/app/invoices')}
            />
          ) : null}
          <Button onClick={() => act('approve')} disabled={busy !== null || doc?.status === 'APPROVED' || blocking.length > 0}>
            {busy === 'approve' ? dict.loading : dict.approve}
          </Button>
        </div>
      </div>

      {error ? <ErrorNote message={error} /> : null}
      {doc?.status === 'APPROVED' ? (
        <div className="mb-3">
          <Notice tone="info">
            {locale === 'sq'
              ? 'Ky dokument është aprovuar dhe është kthyer në shënim libri. Ndryshimet kërkojnë korrigjim zyrtar.'
              : 'This document is approved and posted to the ledger. Changes need a formal correction.'}
          </Notice>
        </div>
      ) : null}
      {blocking.length > 0 ? (
        <div className="mb-3 rounded-control border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900">
          <p className="font-semibold">{locale === 'sq' ? 'Aprovimi është i bllokuar' : 'Approval is blocked'}</p>
          <ul className="mt-1 list-disc pl-4">
            {blocking.map((validation) => (
              <li key={validation.code}>{validation.message}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {document.loading ? (
        <Card>
          <Skeleton rows={8} />
        </Card>
      ) : !doc ? (
        <ErrorNote message={document.error ?? dict.errorTitle} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader title={locale === 'sq' ? 'Dokumenti origjinal' : 'Original document'} subtitle={doc.filename} />
            <div className="p-3">
              <iframe
                title={doc.filename}
                src={`/api/proxy/v1/documents/${id}/file`}
                className="h-[70vh] w-full rounded border border-line bg-canvas"
              />
            </div>
          </Card>

          <div className="space-y-4 lg:col-span-3">
            <Card>
              <CardHeader
                title={dict.extractedFields}
                action={<Confidence value={doc.extraction?.confidence ?? doc.confidence} />}
                subtitle={
                  doc.extraction
                    ? `${doc.extraction.provider ?? 'local'} · ${doc.extraction.model ?? 'taxflow-extract-v1'}`
                    : locale === 'sq'
                      ? 'Pa lexim automatik'
                      : 'No automatic reading'
                }
              />
              <div className="px-4 py-3">
                <KeyValue
                  items={[
                    [dict.supplier, fields.supplier?.name ?? '—'],
                    [locale === 'sq' ? 'NUI furnitorit' : 'Supplier VAT no.', fields.supplier?.vatNumber ?? '—'],
                    [dict.invoiceNumber, fields.invoiceNumber ?? '—'],
                    [dict.issueDate, formatDate(fields.issueDate, locale)],
                    [dict.dueDate, formatDate(fields.dueDate, locale)],
                    [dict.total, formatMoney(fields.total, locale)],
                    [dict.vat, `${formatMoney(fields.vatAmount, locale)} (${fields.vatRate ? `${(fields.vatRate * 100).toFixed(0)}%` : '—'})`],
                    [locale === 'sq' ? 'Kategoria e propozuar' : 'Suggested category', fields.suggestedCategoryLabel ?? '—'],
                    [locale === 'sq' ? 'Mënyra e pagesës' : 'Payment method', fields.paymentMethod ?? '—'],
                    ['IBAN', fields.iban ?? '—'],
                  ]}
                />
              </div>
            </Card>

            {fields.lineItems?.length ? (
              <Card>
                <CardHeader title={locale === 'sq' ? 'Artikujt' : 'Line items'} />
                <div className="overflow-x-auto">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{locale === 'sq' ? 'Përshkrimi' : 'Description'}</th>
                        <th className="text-right">{locale === 'sq' ? 'Sasia' : 'Qty'}</th>
                        <th className="text-right">{locale === 'sq' ? 'Neto' : 'Net'}</th>
                        <th className="text-right">VAT</th>
                      </tr>
                    </thead>
                    <tbody>
                      {fields.lineItems.map((line, index) => (
                        <tr key={index}>
                          <td>{line.description}</td>
                          <td className="tnum text-right">{line.quantity ?? 1}</td>
                          <td className="money text-right">{formatMoney(line.netAmount, locale)}</td>
                          <td className="money text-right">{formatMoney(line.vatAmount, locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ) : null}

            {(doc.extraction?.validations ?? []).length > 0 ? (
              <Card>
                <CardHeader title={locale === 'sq' ? 'Kontrollat' : 'Checks'} />
                <ul className="divide-y divide-line/70">
                  {doc.extraction!.validations.map((validation) => (
                    <li key={validation.code} className="flex items-start justify-between gap-3 px-4 py-2 text-xs">
                      <span className="text-muted">{validation.message}</span>
                      <Badge tone={validation.severity === 'ERROR' ? 'danger' : validation.severity === 'WARNING' ? 'warn' : 'neutral'}>
                        {validation.code}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}

            {doc.extraction?.evidence?.length ? (
              <Card>
                <CardHeader title={locale === 'sq' ? 'Dëshmia e leximit' : 'Reading evidence'} />
                <ul className="divide-y divide-line/70">
                  {doc.extraction.evidence.map((evidence, index) => (
                    <li key={index} className="px-4 py-2 text-xs">
                      <p className="font-medium text-ink">{evidence.field}</p>
                      <p className="mt-0.5 font-mono text-2xs text-muted">“{evidence.text}”</p>
                    </li>
                  ))}
                </ul>
              </Card>
            ) : null}

            {doc.status !== 'APPROVED' ? (
              <Card>
                <CardHeader title={locale === 'sq' ? 'Korrigjimet e tua' : 'Your corrections'} subtitle={locale === 'sq' ? 'Plotëso vetëm ato që i lexoi gabim.' : 'Fill in only the fields that were read incorrectly.'} />
                <div className="grid gap-3 px-4 py-3 sm:grid-cols-2">
                  <div>
                    <label className="label" htmlFor="supplierName">
                      {dict.supplier}
                    </label>
                    <input
                      id="supplierName"
                      className="input"
                      placeholder={fields.supplier?.name ?? ''}
                      value={edits.supplierName ?? ''}
                      onChange={(event) => setEdits({ ...edits, supplierName: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="invoiceNumber">
                      {dict.invoiceNumber}
                    </label>
                    <input
                      id="invoiceNumber"
                      className="input"
                      placeholder={fields.invoiceNumber ?? ''}
                      value={edits.invoiceNumber ?? ''}
                      onChange={(event) => setEdits({ ...edits, invoiceNumber: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="issueDate">
                      {dict.issueDate}
                    </label>
                    <input
                      id="issueDate"
                      type="date"
                      className="input"
                      value={edits.issueDate ?? ''}
                      onChange={(event) => setEdits({ ...edits, issueDate: event.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label" htmlFor="total">
                      {dict.total}
                    </label>
                    <input
                      id="total"
                      inputMode="decimal"
                      className="input"
                      placeholder={fields.total ? String(fields.total) : ''}
                      value={edits.total ?? ''}
                      onChange={(event) => setEdits({ ...edits, total: event.target.value })}
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
                  <Button variant="secondary" onClick={() => setEdits({})} disabled={busy !== null}>
                    {dict.cancel}
                  </Button>
                  <Button onClick={saveCorrections} disabled={busy !== null || Object.keys(edits).length === 0}>
                    {busy === 'review' ? dict.loading : locale === 'sq' ? 'Ruaj korrigjimet' : 'Save corrections'}
                  </Button>
                </div>
              </Card>
            ) : null}
          </div>
        </div>
      )}

      <Modal
        open={duplicateConfirm}
        title={locale === 'sq' ? 'Dublikat i mundshëm' : 'Possible duplicate'}
        onClose={() => setDuplicateConfirm(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDuplicateConfirm(false)}>
              {dict.cancel}
            </Button>
            <Button onClick={() => act('approve', { acknowledgeDuplicate: true })} disabled={busy !== null}>
              {locale === 'sq' ? 'Aprovo gjithsesi' : 'Approve anyway'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {locale === 'sq'
            ? 'Ky dokument ngjan me një faturë tjetër të të njëjtit furnitor. Nëse të dyja janë reale, vazhdo; përndryshe refuzoje këtë.'
            : 'This document looks like another invoice from the same supplier. If both are genuine, continue; otherwise reject this one.'}
        </p>
        {error ? <p className="mt-2 text-xs text-rose-700">{error}</p> : null}
      </Modal>

      <Modal
        open={rejectOpen}
        title={dict.reject}
        onClose={() => setRejectOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)}>
              {dict.cancel}
            </Button>
            <Button variant="danger" onClick={() => act('reject', { reason })} disabled={reason.trim().length < 3 || busy !== null}>
              {dict.reject}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{locale === 'sq' ? 'Arsyeja ruhet në auditim. Refuzimi nuk e fshin dokumentin.' : 'The reason is recorded in the audit log. Rejecting does not delete the document.'}</p>
        <textarea className="input mt-3 min-h-24" value={reason} onChange={(event) => setReason(event.target.value)} placeholder={locale === 'sq' ? 'P.sh. faturë e dublikuar' : 'e.g. duplicate invoice'} />
      </Modal>
    </>
  );
}
