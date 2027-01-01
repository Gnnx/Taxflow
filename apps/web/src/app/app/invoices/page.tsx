'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Card, CardHeader, Confidence, EmptyState, ErrorNote, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { DeleteDocumentButton } from '@/components/delete-document';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney } from '@/lib/format';
import type { DocumentSummary, List } from '@/lib/types';

const FILTERS = ['ALL', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED'] as const;

export default function InvoicesPage() {
  const { dict, locale } = useLocale();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('ALL');
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const stats = useAsync(() => api<{ needsReview: number; approved: number; rejected: number; total: number; invoiceSignals: number }>('/v1/documents/stats'), []);
  const documents = useAsync(
    () => api<List<DocumentSummary>>(`/v1/documents?limit=50${filter === 'ALL' ? '' : `&status=${filter}`}`),
    [filter],
  );

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    setMessage(null);
    const form = new FormData();
    form.append('file', file);
    try {
      const created = await api<{ id: string; status?: string }>('/v1/documents', { method: 'POST', body: form });
      setMessage(
        locale === 'sq'
          ? `U ngarkua dhe u lexua: ${file.name}. Pret rishikimin tënd.`
          : `Uploaded and read: ${file.name}. It is waiting for your review.`,
      );
      documents.reload();
      stats.reload();
      if (created?.id) window.location.href = `/app/invoices/${created.id}`;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const items = documents.data?.items ?? [];

  return (
    <>
      <PageHeader
        title={dict.navInvoices}
        subtitle={locale === 'sq' ? 'Ngarko, rishiko dhe aprovo dokumentet. Asgjë nuk hyn në libër pa aprovimin tënd.' : 'Upload, review and approve documents. Nothing enters the ledger without your approval.'}
        action={
          <label className={`btn-primary ${uploading ? 'opacity-60' : ''}`}>
            {uploading ? dict.loading : dict.uploadDocument}
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,image/*"
              className="sr-only"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void upload(file);
              }}
            />
          </label>
        }
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-4">
        <Card className="p-3">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.documents}</p>
          <p className="tnum mt-1 text-xl font-semibold">{stats.data?.total ?? '—'}</p>
        </Card>
        <Card className="p-3">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.needsReview}</p>
          <p className="tnum mt-1 text-xl font-semibold text-amber-700">{stats.data?.needsReview ?? '—'}</p>
        </Card>
        <Card className="p-3">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.approved}</p>
          <p className="tnum mt-1 text-xl font-semibold text-emerald-700">{stats.data?.approved ?? '—'}</p>
        </Card>
        <Card className="p-3">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.possibleInconsistencies}</p>
          <p className="tnum mt-1 text-xl font-semibold">{stats.data?.invoiceSignals ?? '—'}</p>
        </Card>
      </div>

      <Notice tone="neutral">{dict.dropHint}</Notice>

      {message ? (
        <div className="mt-3 rounded-control border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{message}</div>
      ) : null}
      {error ? (
        <div className="mt-3">
          <ErrorNote message={error} />
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {FILTERS.map((option) => (
          <button
            key={option}
            onClick={() => setFilter(option)}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${
              filter === option ? 'border-brand bg-brand-50 text-brand-800' : 'border-line bg-white text-muted hover:text-ink'
            }`}
          >
            {option === 'ALL' ? dict.allDocuments : option === 'NEEDS_REVIEW' ? dict.needsReview : option === 'APPROVED' ? dict.approved : dict.reject}
          </button>
        ))}
      </div>

      <Card className="mt-4">
        <CardHeader title={dict.allDocuments} subtitle={`${items.length} ${locale === 'sq' ? 'dokumente' : 'documents'}`} />
        {documents.loading ? (
          <Skeleton rows={6} />
        ) : documents.error ? (
          <div className="p-4">
            <ErrorNote message={documents.error} />
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            title={locale === 'sq' ? 'Nuk ka dokumente ende' : 'No documents yet'}
            hint={locale === 'sq' ? 'Ngarko faturën e parë — do ta lexojmë automatikisht.' : 'Upload your first invoice — we will read it for you.'}
          />
        ) : (
          <Table head={[dict.supplier, dict.invoiceNumber, dict.issueDate, dict.total, dict.vat, dict.confidence, dict.status, '']}>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <Link href={`/app/invoices/${item.id}`} className="font-medium text-ink hover:text-brand hover:underline">
                    {item.supplier ?? item.filename}
                  </Link>
                  <p className="text-2xs text-muted">{item.category ?? item.kind}</p>
                </td>
                <td className="tnum">{item.invoiceNumber ?? '—'}</td>
                <td className="tnum">{formatDate(item.issueDate, locale)}</td>
                <td className="money text-right">{formatMoney(item.total, locale)}</td>
                <td className="money text-right">{formatMoney(item.vatAmount, locale)}</td>
                <td>
                  <Confidence value={item.confidence} />
                </td>
                <td>
                  <StatusBadge status={item.status} />
                </td>
                <td className="text-right">
                  <div className="flex items-center justify-end gap-2">
                    <Link href={`/app/invoices/${item.id}`} className="text-xs font-medium text-brand hover:underline">
                      {dict.review}
                    </Link>
                    <DeleteDocumentButton
                      id={item.id}
                      filename={item.filename}
                      status={item.status}
                      onDeleted={() => {
                        documents.reload();
                        stats.reload();
                      }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card className="mt-4">
        <CardHeader title={dict.aiUnavailable} />
        <div className="px-4 py-3 text-xs text-muted">
          {locale === 'sq'
            ? 'Nëse shërbimi i leximit automatik është jashtë funksionit, dokumentet pranohen gjithsesi dhe mund t’i plotësosh manualisht.'
            : 'If the automatic reading service is unavailable, documents are still accepted and you can complete the fields by hand.'}{' '}
          <Badge tone="ok">{locale === 'sq' ? 'Degradim i butë' : 'Graceful degradation'}</Badge>
        </div>
      </Card>
    </>
  );
}
