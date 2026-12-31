'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, EmptyState, ErrorNote, Modal, Notice, PageHeader, SeverityBadge, Skeleton } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate } from '@/lib/format';
import type { List, RiskSignal } from '@/lib/types';

interface Summary {
  openSignals: number;
  bySeverity: Record<string, number>;
  band: string;
  score: number;
  top: RiskSignal[];
}

export default function RiskPage() {
  const { dict, locale } = useLocale();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState<string | null>(null);
  const [dismissTarget, setDismissTarget] = useState<RiskSignal | null>(null);
  const [reason, setReason] = useState('');

  const summary = useAsync(() => api<Summary>('/v1/risk/summary'), []);
  const signals = useAsync(() => api<List<RiskSignal>>('/v1/risk/signals?limit=50'), []);

  const act = async (id: string, action: 'acknowledge' | 'dismiss', note?: string) => {
    setBusy(`${id}:${action}`);
    setError(null);
    try {
      // Dismissing an indicator closes it for good, so the API requires a reason
      // and the reason is kept with the signal and in the audit trail.
      await api(`/v1/risk/signals/${id}/${action}`, { method: 'POST', body: JSON.stringify({ note: note ?? null }) });
      setDismissTarget(null);
      setReason('');
      signals.reload();
      summary.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const scan = async () => {
    setBusy('scan');
    setError(null);
    setScanned(null);
    try {
      const result = await api<{ created?: number; updated?: number; total?: number }>('/v1/risk/scan', { method: 'POST', body: JSON.stringify({}) });
      const created = result.created ?? 0;
      const total = result.total ?? 0;
      setScanned(
        locale === 'sq'
          ? `Kontrolli përfundoi — ${created} sinjale të reja, ${total} gjithsej në monitorim.`
          : `Scan complete — ${created} new signals, ${total} under monitoring.`,
      );
      signals.reload();
      summary.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Scan failed');
    } finally {
      setBusy(null);
    }
  };

  const items = signals.data?.items ?? [];
  const open = items.filter((item) => item.status === 'OPEN');

  return (
    <>
      <PageHeader
        title={dict.navRisk}
        subtitle={
          locale === 'sq'
            ? 'Tregues të mundshëm parregullsie për rishikim njerëzor — kurrë konstatim shkeljeje apo akuzë.'
            : 'Possible inconsistency indicators for human review — never a finding of wrongdoing or an accusation.'
        }
        action={
          <Button variant="secondary" onClick={scan} disabled={busy !== null}>
            {busy === 'scan' ? dict.loading : locale === 'sq' ? 'Skano tani' : 'Scan now'}
          </Button>
        }
      />

      {error ? <ErrorNote message={error} /> : null}
      {scanned ? (
        <div className="mt-3 rounded-control border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">{scanned}</div>
      ) : null}

      <div className="mt-4 grid gap-4 sm:grid-cols-4">
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.riskBand}</p>
          <p className="mt-1 text-xl font-semibold text-ink">{summary.data?.band ?? '—'}</p>
          <p className="text-2xs text-muted">{summary.data?.score ?? 0}/100</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">{dict.openSignals}</p>
          <p className="tnum mt-1 text-xl font-semibold">{summary.data?.openSignals ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">High</p>
          <p className="tnum mt-1 text-xl font-semibold text-rose-700">{summary.data?.bySeverity?.HIGH ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-2xs uppercase tracking-wide text-muted">Medium</p>
          <p className="tnum mt-1 text-xl font-semibold text-amber-700">{summary.data?.bySeverity?.MEDIUM ?? 0}</p>
        </Card>
      </div>

      <div className="mt-4">
        <Notice tone="warn">{dict.advisoryNotice}</Notice>
      </div>

      <Card className="mt-4">
        <CardHeader title={dict.possibleInconsistencies} subtitle={`${open.length} ${dict.openSignals}`} />
        {signals.loading ? (
          <Skeleton rows={5} />
        ) : items.length === 0 ? (
          <EmptyState
            title={locale === 'sq' ? 'Asnjë parregullsi e hapur' : 'No open inconsistencies'}
            hint={locale === 'sq' ? 'Kontrolluam dublikatat, TVSH-në, marzhet, pagat dhe kohën e dokumenteve.' : 'We checked duplicates, VAT patterns, margins, payroll and document timing.'}
          />
        ) : (
          <ul className="divide-y divide-line/70">
            {items.map((item) => (
              <li key={item.id} className="px-4 py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={item.severity} />
                      <Badge tone="neutral">{item.code}</Badge>
                      {item.status !== 'OPEN' ? <Badge tone="ok">{item.status.toLowerCase()}</Badge> : null}
                      <span className="text-2xs text-slate-400">{formatDate(item.detected_at, locale)}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-ink">{item.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.explanation}</p>
                    {Object.keys(item.evidence ?? {}).length ? (
                      <p className="mt-1 font-mono text-2xs text-slate-400">
                        {Object.entries(item.evidence)
                          .filter(([, value]) => typeof value !== 'object')
                          .map(([key, value]) => `${key}=${String(value)}`)
                          .join(' · ')}
                      </p>
                    ) : null}
                  </div>
                  {item.status === 'OPEN' ? (
                    <div className="flex gap-2">
                      <Button variant="secondary" className="text-2xs" onClick={() => act(item.id, 'acknowledge')} disabled={busy !== null}>
                        {dict.acknowledge}
                      </Button>
                      <Button variant="ghost" className="text-2xs" onClick={() => { setReason(''); setDismissTarget(item); }} disabled={busy !== null}>
                        {dict.dismiss}
                      </Button>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Modal
        open={dismissTarget !== null}
        title={locale === 'sq' ? 'Shpërfill sinjalin' : 'Dismiss signal'}
        onClose={() => setDismissTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDismissTarget(null)}>
              {dict.cancel}
            </Button>
            <Button
              onClick={() => dismissTarget && act(dismissTarget.id, 'dismiss', reason)}
              disabled={busy !== null || reason.trim().length < 5}
            >
              {dict.dismiss}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {locale === 'sq'
            ? 'Shpjegoni pse ky sinjal nuk kërkon veprim. Shënimi ruhet me sinjalin dhe në regjistrin e auditimit.'
            : 'Explain why this signal needs no action. The note is stored with the signal and in the audit trail.'}
        </p>
        {dismissTarget ? <p className="mt-2 text-xs font-medium">{dismissTarget.title}</p> : null}
        <textarea
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={3}
          className="mt-3 w-full rounded-lg border border-line px-3 py-2 text-sm"
          placeholder={locale === 'sq' ? 'p.sh. verifikuar me furnitorin, faturë e dyfishtë e anuluar' : 'e.g. verified with the supplier, duplicate invoice voided'}
        />
        {error ? <p className="mt-2 text-xs text-rose-700">{error}</p> : null}
      </Modal>
    </>
  );
}
