'use client';

import { useLocale } from '@/components/locale';
import { Badge, Card, CardHeader, ErrorNote, Notice, PageHeader, Skeleton, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type { AuditEntry, List } from '@/lib/types';

interface VerifyResult {
  valid?: boolean;
  checked?: number;
  brokenAt?: string | null;
}

export default function AuditPage() {
  const { dict, locale } = useLocale();
  const entries = useAsync(() => api<List<AuditEntry>>('/v1/audit?limit=100'), []);
  const verify = useAsync(() => api<VerifyResult>('/v1/audit/verify'), []);

  return (
    <>
      <PageHeader
        title={dict.auditLog}
        subtitle={
          locale === 'sq'
            ? 'Çdo veprim i ndjeshëm regjistrohet në një zinxhir hash — ndryshimet pas faktit zbulohen.'
            : 'Every consequential action is written to a hash chain — after-the-fact edits are detectable.'
        }
        action={
          verify.data ? (
            <Badge tone={verify.data.valid ? 'ok' : 'danger'}>
              {verify.data.valid
                ? locale === 'sq'
                  ? `Zinxhiri i vlefshëm (${verify.data.checked ?? 0})`
                  : `Chain valid (${verify.data.checked ?? 0})`
                : locale === 'sq'
                  ? 'Zinxhiri i dëmtuar'
                  : 'Chain broken'}
            </Badge>
          ) : null
        }
      />

      <div className="mb-4">
        <Notice tone="neutral">
          {locale === 'sq'
            ? 'Regjistri përmban aktorin, veprimin, objektin dhe kohën; IP-të dhe ID-të e kërkesave ruhen për hetim.'
            : 'Entries carry the actor, the action, the entity and the time; IPs and request ids are kept for investigation.'}
        </Notice>
      </div>

      <Card>
        <CardHeader title={dict.auditLog} subtitle={`${entries.data?.items.length ?? 0} ${locale === 'sq' ? 'regjistrime' : 'entries'}`} />
        {entries.loading ? (
          <Skeleton rows={8} />
        ) : entries.error ? (
          <div className="p-4">
            <ErrorNote message={entries.error} />
          </div>
        ) : (
          <Table head={[dict.when, dict.actor, dict.action, locale === 'sq' ? 'Objekti' : 'Entity', locale === 'sq' ? 'Rezultati' : 'Outcome']}>
            {(entries.data?.items ?? []).map((entry) => (
              <tr key={entry.id}>
                <td className="tnum whitespace-nowrap text-xs">{formatDateTime(entry.created_at, locale)}</td>
                <td className="text-xs">{entry.actor_email ?? entry.actor_kind.toLowerCase()}</td>
                <td className="font-mono text-2xs">{entry.action}</td>
                <td className="text-2xs text-muted">{entry.entity_type}</td>
                <td>
                  <Badge tone={entry.outcome === 'SUCCESS' ? 'ok' : entry.outcome === 'DENIED' ? 'danger' : 'neutral'}>
                    {entry.outcome.toLowerCase()}
                  </Badge>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </>
  );
}
