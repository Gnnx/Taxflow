'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Badge, Button, Card, CardHeader, ErrorNote, KeyValue, Notice, PageHeader, Skeleton, StatusBadge, Table } from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDateTime } from '@/lib/format';
import type { List } from '@/lib/types';

/**
 * Roles the API accepts for tenant membership. Institution roles
 * (MUNICIPAL_*, TAX_ADMIN_OFFICER, PLATFORM_ADMIN) are provisioned elsewhere
 * and are rejected here on purpose.
 */
const TEAM_ROLES = ['ACCOUNTANT', 'ACCOUNTANT_SENIOR', 'PAYROLL_OFFICER', 'PAYROLL_APPROVER', 'VIEWER', 'BUSINESS_ADMIN'] as const;

const ROLE_LABELS: Record<string, { sq: string; en: string }> = {
  BUSINESS_OWNER: { sq: 'Pronar biznesi', en: 'Business owner' },
  BUSINESS_ADMIN: { sq: 'Administrator biznesi', en: 'Business admin' },
  ACCOUNTANT: { sq: 'Kontabilist', en: 'Accountant' },
  ACCOUNTANT_SENIOR: { sq: 'Kontabilist i vjetër', en: 'Senior accountant' },
  PAYROLL_OFFICER: { sq: 'Zyttar pagash', en: 'Payroll officer' },
  PAYROLL_APPROVER: { sq: 'Aprovues pagash', en: 'Payroll approver' },
  VIEWER: { sq: 'Vëzhgues', en: 'Viewer' },
};

const roleLabel = (role: string, locale: 'sq' | 'en') =>
  ROLE_LABELS[role]?.[locale] ?? role.replace(/_/g, ' ').toLowerCase();

interface TenantResponse {
  tenant: {
    id: string;
    type: string;
    legal_name: string;
    display_name: string;
    nui: string | null;
    vat_number: string | null;
    vat_registered: boolean;
    industry: string | null;
    status: string;
  };
  settings: Record<string, unknown>;
}

interface Member {
  id: string;
  role: string;
  status: string;
  full_name: string;
  email: string;
  mfa_enabled: boolean;
  last_login_at: string | null;
}

export default function SettingsPage() {
  const { dict, locale } = useLocale();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<string>('ACCOUNTANT');
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);

  const tenant = useAsync(() => api<TenantResponse>('/v1/tenant'), []);
  const members = useAsync(() => api<List<Member>>('/v1/tenant/members'), []);

  const invite = async () => {
    setBusy('invite');
    setError(null);
    setInviteMessage(null);
    try {
      const result = await api<{ invited?: boolean; invitationSent?: boolean; userId?: string }>('/v1/tenant/members/invite', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      });
      setInviteMessage(
        result.invited || result.invitationSent
          ? locale === 'sq'
            ? 'Ftesa u regjistrua. Kodi i ftesës nuk shfaqet për arsye sigurie.'
            : 'The invitation was recorded. The invite token is never displayed, by design.'
          : locale === 'sq'
            ? 'Përdoruesi u shtua në ekip.'
            : 'The user was added to the team.',
      );
      setInviteEmail('');
      members.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Invite failed');
    } finally {
      setBusy(null);
    }
  };

  const changeRole = async (id: string, role: string) => {
    setBusy(id);
    setError(null);
    try {
      await api(`/v1/tenant/members/${id}/role`, { method: 'POST', body: JSON.stringify({ role }) });
      members.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Role change failed');
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      await api(`/v1/tenant/members/${id}/revoke`, { method: 'POST', body: JSON.stringify({}) });
      members.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Revoke failed');
    } finally {
      setBusy(null);
    }
  };

  const settings = tenant.data?.settings ?? {};
  const notificationSettings = (settings.notifications ?? {}) as Record<string, boolean>;
  const retention = (settings.retention ?? {}) as Record<string, unknown>;
  const ai = (settings.ai ?? {}) as Record<string, unknown>;

  return (
    <>
      <PageHeader
        title={dict.navSettings}
        subtitle={locale === 'sq' ? 'Klienti, ekipi dhe politikat e ruajtjes së të dhënave.' : 'Tenant, team and data-retention policy.'}
      />

      {error ? <ErrorNote message={error} /> : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title={dict.tenant} />
          <div className="px-4 py-3">
            {tenant.loading ? (
              <Skeleton rows={5} />
            ) : (
              <KeyValue
                items={[
                  [locale === 'sq' ? 'Emri ligjor' : 'Legal name', tenant.data?.tenant.legal_name ?? '—'],
                  ['NUI', tenant.data?.tenant.nui ?? '—'],
                  ['VAT', tenant.data?.tenant.vat_number ?? '—'],
                  [locale === 'sq' ? 'I regjistruar në TVSH' : 'VAT registered', tenant.data?.tenant.vat_registered ? (locale === 'sq' ? 'Po' : 'Yes') : 'No'],
                  [locale === 'sq' ? 'Sektori' : 'Industry', tenant.data?.tenant.industry ?? '—'],
                  [dict.status, <StatusBadge key="status" status={tenant.data?.tenant.status} />],
                ]}
              />
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title={dict.members} subtitle={locale === 'sq' ? 'Rolet kontrollojnë çka mund të bëjë secili.' : 'Roles determine what each person can do.'} />
          {members.loading ? (
            <Skeleton rows={4} />
          ) : (
            <Table head={[locale === 'sq' ? 'Personi' : 'Person', locale === 'sq' ? 'Roli' : 'Role', dict.status, '']}>
              {(members.data?.items ?? []).map((member) => (
                <tr key={member.id}>
                  <td>
                    <p className="text-sm font-medium text-ink">{member.full_name}</p>
                    <p className="text-2xs text-muted">{member.email}</p>
                    <p className="text-2xs text-slate-400">
                      {member.mfa_enabled ? '2FA' : locale === 'sq' ? 'pa 2FA' : 'no 2FA'}
                      {member.last_login_at ? ` · ${formatDateTime(member.last_login_at, locale)}` : ''}
                    </p>
                  </td>
                  <td>
                    <select
                      className="input py-1 text-xs"
                      value={member.role}
                      onChange={(event) => changeRole(member.id, event.target.value)}
                      disabled={busy !== null || member.role === 'BUSINESS_OWNER'}
                      aria-label={`${locale === 'sq' ? 'Roli i' : 'Role of'} ${member.full_name}`}
                    >
                      {[member.role, ...TEAM_ROLES.filter((role) => role !== member.role)].map((role) => (
                        <option key={role} value={role}>
                          {roleLabel(role, locale)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <StatusBadge status={member.status} />
                  </td>
                  <td className="text-right">
                    {member.role !== 'BUSINESS_OWNER' && member.status === 'ACTIVE' ? (
                      <Button variant="ghost" className="text-2xs" onClick={() => revoke(member.id)} disabled={busy !== null}>
                        {locale === 'sq' ? 'Hiq' : 'Revoke'}
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title={locale === 'sq' ? 'Fto anëtar' : 'Invite a member'} subtitle={locale === 'sq' ? 'Ftesa krijon lidhje me klientin; kodi nuk kthehet kurrë në përgjigje.' : 'The invite links a user to this tenant; the token is never returned in the response.'} />
          <div className="space-y-3 px-4 py-3">
            <div>
              <label className="label" htmlFor="invite-email">
                {dict.email}
              </label>
              <input id="invite-email" type="email" className="input" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="invite-role">
                {locale === 'sq' ? 'Roli' : 'Role'}
              </label>
              <select id="invite-role" className="input" value={inviteRole} onChange={(event) => setInviteRole(event.target.value)}>
                {TEAM_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {roleLabel(role, locale)}
                  </option>
                ))}
              </select>
            </div>
            {inviteMessage ? <p className="text-xs text-emerald-800">{inviteMessage}</p> : null}
            <Button onClick={invite} disabled={busy !== null || !inviteEmail.includes('@')}>
              {busy === 'invite' ? dict.loading : locale === 'sq' ? 'Dërgo ftesën' : 'Send invitation'}
            </Button>
          </div>
        </Card>

        <Card>
          <CardHeader title={locale === 'sq' ? 'Politikat' : 'Policies'} />
          <div className="space-y-3 px-4 py-3 text-xs text-muted">
            <div>
              <p className="font-medium text-ink">{locale === 'sq' ? 'Njoftimet' : 'Notifications'}</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {Object.entries(notificationSettings).map(([key, enabled]) => (
                  <Badge key={key} tone={enabled ? 'ok' : 'neutral'}>
                    {key}: {enabled ? 'on' : 'off'}
                  </Badge>
                ))}
                {!Object.keys(notificationSettings).length ? <span>—</span> : null}
              </div>
            </div>
            <div>
              <p className="font-medium text-ink">{locale === 'sq' ? 'Ruajtja e të dhënave' : 'Retention'}</p>
              <p className="mt-1">
                {Object.entries(retention)
                  .map(([key, value]) => `${key}=${String(value)}`)
                  .join(' · ') || '—'}
              </p>
            </div>
            <div>
              <p className="font-medium text-ink">AI</p>
              <p className="mt-1">
                {Object.entries(ai)
                  .map(([key, value]) => `${key}=${String(value)}`)
                  .join(' · ') || '—'}
              </p>
            </div>
            <Notice tone="neutral">
              {locale === 'sq'
                ? 'Vetëm çelësat e lejuar (njoftime, ruajtje, AI, markë, parazgjedhje faturash) pranohen nga kjo pikë.'
                : 'Only allow-listed keys (notifications, retention, AI, branding, invoice defaults) are accepted here.'}
            </Notice>
          </div>
        </Card>
      </div>
    </>
  );
}
