'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  ErrorNote,
  Grid,
  Modal,
  Notice,
  PageHeader,
  Skeleton,
  StatTile,
  StatusBadge,
  Table,
} from '@/components/ui';
import { api, useAsync } from '@/lib/client';
import { formatDate, formatMoney, formatNumber } from '@/lib/format';

interface Overview {
  organisations: number;
  activeOrganisations: number;
  suspendedOrganisations: number;
  newOrganisations: number;
  users: number;
  documents: number;
  outstanding: number;
  overdue: number;
  byType: { type: string; count: number }[];
}

interface Organisation {
  id: string;
  type: string;
  legal_name: string;
  display_name: string | null;
  nui: string | null;
  vat_number: string | null;
  vat_registered: boolean;
  industry: string | null;
  municipality_id: string | null;
  status: string;
  created_at: string;
  municipality_name: string | null;
  members: number;
  documents: number;
  outstanding: number;
  owner_email: string | null;
  owner_name: string | null;
}

interface ActivityRow {
  id: string;
  action: string;
  actor_email: string | null;
  created_at: string;
  tenant_name: string | null;
  after: { legalName?: string; status?: string; ownerEmail?: string } | null;
}

interface Municipality {
  id: string;
  code: string;
  name_sq: string;
  name_en: string;
}

interface CreatedOrganisation {
  tenant: { id: string; legal_name: string; type: string };
  owner: {
    email: string;
    fullName: string;
    role: string;
    linkedExistingAccount: boolean;
    revivedAccount?: boolean;
    mustChangePassword?: boolean;
    temporaryPassword?: string;
  };
}

interface DeletionCounts {
  members: number;
  documents: number;
  documentBytes: number;
  ledgerEntries: number;
  computations: number;
  declarations: number;
  payrollRuns: number;
  employees: number;
  properties: number;
  obligations: number;
  payments: number;
  riskSignals: number;
  conversations: number;
  engagements: number;
  invitations: number;
  institutionCases: number;
}

interface DeletionPreview {
  tenant: { id: string; legal_name: string; display_name: string | null; type: string; status: string };
  requiresConfirmation: string;
  canDelete: boolean;
  blockers: string[];
  counts: DeletionCounts;
  outstanding: number;
  accountsToDisable: { id: string; email: string; full_name: string; role: string }[];
}

interface DeletionResult {
  deleted: boolean;
  tenant: { id: string; legalName: string };
  removed: DeletionCounts;
  disabledAccounts: { email: string; fullName: string }[];
  storage: { cleared: boolean; removedFiles: number; removedBytes: number };
}

const TYPES = [
  { value: 'BUSINESS', sq: 'Biznes (SH.P.K.)', en: 'Business (LLC)' },
  { value: 'ACCOUNTING_FIRM', sq: 'Firmë kontabiliteti', en: 'Accounting firm' },
  { value: 'PERSONAL', sq: 'Person fizik', en: 'Individual' },
] as const;

const ACTIVITY_LABELS: Record<string, { sq: string; en: string }> = {
  'organisation.created': { sq: 'Korporatë e re', en: 'Corporate created' },
  'organisation.status_changed': { sq: 'Statusi u ndryshua', en: 'Status changed' },
  'organisation.updated': { sq: 'Të dhënat u përditësuan', en: 'Details updated' },
  'organisation.deleted': { sq: 'Korporata u fshi', en: 'Corporate deleted' },
};

const emptyEdit = {
  legalName: '',
  displayName: '',
  nui: '',
  vatRegistered: false,
  vatNumber: '',
  industry: '',
  municipalityId: '',
  status: 'ACTIVE',
};

const emptyForm = {
  type: 'BUSINESS',
  legalName: '',
  displayName: '',
  nui: '',
  vatRegistered: false,
  vatNumber: '',
  industry: '',
  municipalityId: '',
  ownerFullName: '',
  ownerEmail: '',
  ownerPassword: '',
};

/**
 * Platform administration. This screen manages *organisations* — who is on the
 * platform, who owns the account and whether it is active. It deliberately does
 * not open another tenant's invoices or tax figures: that would need support
 * access with its own grant and audit trail.
 */
export default function PlatformPage() {
  const { locale } = useLocale();
  const sq = locale === 'sq';

  const overview = useAsync(() => api<Overview>('/v1/platform/overview'), []);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const organisations = useAsync(
    () =>
      api<{ items: Organisation[]; total: number }>(
        `/v1/platform/tenants?query=${encodeURIComponent(search)}&status=${statusFilter}`,
      ),
    [search, statusFilter],
  );
  const municipalities = useAsync(() => api<{ items: Municipality[] }>('/v1/municipalities'), []);
  const activity = useAsync(() => api<{ items: ActivityRow[] }>('/v1/platform/activity?limit=8'), []);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyForm });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedOrganisation | null>(null);
  const [removing, setRemoving] = useState<Organisation | null>(null);
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [reason, setReason] = useState('');
  const [deleted, setDeleted] = useState<DeletionResult | null>(null);
  const [editing, setEditing] = useState<Organisation | null>(null);
  const [editForm, setEditForm] = useState({ ...emptyEdit });
  const [saved, setSaved] = useState<string | null>(null);

  const set = (field: keyof typeof emptyForm) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((current) => ({
      ...current,
      [field]: event.target instanceof HTMLInputElement && event.target.type === 'checkbox'
        ? event.target.checked
        : event.target.value,
    }));

  const submit = async () => {
    setBusy('create');
    setError(null);
    try {
      const result = await api<CreatedOrganisation>('/v1/platform/tenants', {
        method: 'POST',
        body: JSON.stringify({
          type: form.type,
          legalName: form.legalName,
          displayName: form.displayName || undefined,
          nui: form.nui || undefined,
          vatRegistered: form.vatRegistered,
          vatNumber: form.vatRegistered ? form.vatNumber || undefined : undefined,
          industry: form.industry || undefined,
          municipalityId: form.municipalityId || undefined,
          owner: {
            fullName: form.ownerFullName,
            email: form.ownerEmail,
            password: form.ownerPassword || undefined,
            locale,
          },
        }),
      });
      setCreated(result);
      setForm({ ...emptyForm });
      setOpen(false);
      organisations.reload();
      overview.reload();
      activity.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Create failed');
    } finally {
      setBusy(null);
    }
  };

  const setStatus = async (organisation: Organisation, status: 'ACTIVE' | 'SUSPENDED') => {
    setBusy(organisation.id);
    setError(null);
    try {
      await api(`/v1/platform/tenants/${organisation.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      organisations.reload();
      overview.reload();
      activity.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Update failed');
    } finally {
      setBusy(null);
    }
  };

  /**
   * Corrections. The form starts from what is stored, not from what the row
   * prints, so an accidental edit of an untouched field is not possible and the
   * server can tell what actually moved (it audits only the fields that change).
   */
  const openEdit = (organisation: Organisation) => {
    setEditing(organisation);
    setError(null);
    setSaved(null);
    setEditForm({
      legalName: organisation.legal_name,
      displayName: organisation.display_name ?? '',
      nui: organisation.nui ?? '',
      vatRegistered: Boolean(organisation.vat_registered),
      vatNumber: organisation.vat_number ?? '',
      industry: organisation.industry ?? '',
      municipalityId: organisation.municipality_id ?? '',
      status: organisation.status,
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(editing.id);
    setError(null);
    try {
      await api(`/v1/platform/tenants/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          legalName: editForm.legalName,
          displayName: editForm.displayName,
          nui: editForm.nui,
          vatRegistered: editForm.vatRegistered,
          vatNumber: editForm.vatNumber,
          industry: editForm.industry,
          municipalityId: editForm.municipalityId,
          status: editForm.status,
        }),
      });
      setSaved(editForm.legalName);
      setEditing(null);
      organisations.reload();
      overview.reload();
      activity.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Update failed');
    } finally {
      setBusy(null);
    }
  };

  const setEdit =
    (field: keyof typeof emptyEdit) =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setEditForm((current) => ({
        ...current,
        [field]:
          event.target instanceof HTMLInputElement && event.target.type === 'checkbox'
            ? event.target.checked
            : event.target.value,
      }));

  /**
   * Deletion always starts with the server's own description of what would be
   * removed, so the administrator confirms the real thing and not the row label.
   */
  const openDeletion = async (organisation: Organisation) => {
    setRemoving(organisation);
    setPreview(null);
    setConfirmName('');
    setReason('');
    setError(null);
    try {
      setPreview(await api<DeletionPreview>(`/v1/platform/tenants/${organisation.id}/deletion-preview`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load what would be deleted');
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(removing.id);
    setError(null);
    try {
      const result = await api<DeletionResult>(`/v1/platform/tenants/${removing.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirm: confirmName, reason: reason || undefined }),
      });
      setDeleted(result);
      setRemoving(null);
      setPreview(null);
      organisations.reload();
      overview.reload();
      activity.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Delete failed');
    } finally {
      setBusy(null);
    }
  };

  const data = overview.data;
  const items = organisations.data?.items ?? [];

  return (
    <>
      <PageHeader
        title={sq ? 'Administrimi i platformës' : 'Platform administration'}
        subtitle={
          sq
            ? 'Regjistro korporata të reja, cakto pronarin dhe kontrollo statusin. Vetëm administratorët e platformës e shohin këtë faqe.'
            : 'Register new corporates, assign the owner and control the status. Only platform administrators see this page.'
        }
        action={
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => { organisations.reload(); overview.reload(); activity.reload(); }}>
              {sq ? 'Rifresko' : 'Refresh'}
            </Button>
            <Button onClick={() => { setCreated(null); setError(null); setOpen(true); }}>
              {sq ? '+ Korporatë e re' : '+ New corporate'}
            </Button>
          </div>
        }
      />

      {error ? <ErrorNote message={error} /> : null}

      {saved ? (
        <div className="mb-4">
          <Notice tone="info">
            <p className="font-semibold">{sq ? 'Të dhënat u përditësuan' : 'Details updated'}</p>
            <p className="mt-1 text-xs">
              {sq
                ? `${saved} u ruajt. Ndryshimet janë shënuar në zinxhirin e auditimit me vlerat e vjetra dhe të reja; dokumentet dhe deklaratat e mëparshme nuk rishkruhen.`
                : `${saved} was saved. The changes are recorded in the audit chain with the old and new values; documents and declarations already made are not rewritten.`}
            </p>
            <button className="mt-2 text-2xs underline" onClick={() => setSaved(null)}>
              {sq ? 'Mbyll' : 'Dismiss'}
            </button>
          </Notice>
        </div>
      ) : null}

      {created ? (
        <div className="mb-4">
          <Notice tone="info">
            <p className="font-semibold">
              {created.tenant.legal_name} — {sq ? 'u krijua me sukses' : 'created successfully'}
            </p>
            <p className="mt-1 text-xs">
              {created.owner.linkedExistingAccount
                ? sq
                  ? `${created.owner.fullName} kishte llogari; u lidh me korporatën e re. Fjalëkalimi i vjetër vlen ende.`
                  : `${created.owner.fullName} already had an account and is now linked to the new corporate. The existing password still applies.`
                : sq
                  ? `Pronari: ${created.owner.email}. Jepini kredencialet personit përkatës; në hyrjen e parë do t'i kërkohet menjëherë të vendosë fjalëkalimin e vet.`
                  : `Owner: ${created.owner.email}. Hand these credentials over — on the first sign-in the owner is asked to set a password of their own.`}
            </p>
            {created.owner.temporaryPassword ? (
              <p className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs">
                <span className="rounded bg-white px-2 py-1">{created.owner.email}</span>
                <span className="rounded bg-white px-2 py-1">{created.owner.temporaryPassword}</span>
                <button
                  className="btn-secondary text-2xs"
                  onClick={() => navigator.clipboard?.writeText(`TAXFLOW AI\n${created.owner.email}\n${created.owner.temporaryPassword}`)}
                >
                  {sq ? 'Kopjo' : 'Copy'}
                </button>
                <span className="text-muted">{sq ? 'shfaqet vetëm një herë' : 'shown once'}</span>
                {created.owner.mustChangePassword ? (
                  <Badge tone="warn" title={sq ? 'Do të zëvendësohet në hyrjen e parë' : 'Replaced at first sign-in'}>
                    {sq ? 'Fjalëkalim i përkohshëm' : 'Temporary password'}
                  </Badge>
                ) : null}
              </p>
            ) : null}
            <button className="mt-2 text-2xs underline" onClick={() => setCreated(null)}>
              {sq ? 'Mbyll' : 'Dismiss'}
            </button>
          </Notice>
        </div>
      ) : null}

      {deleted ? (
        <div className="mb-4">
          <Notice tone="warn">
            <p className="font-semibold">
              {deleted.tenant.legalName} — {sq ? 'u fshi përgjithmonë' : 'permanently deleted'}
            </p>
            <p className="mt-1 text-xs">
              {sq
                ? `U hoqën ${formatNumber(deleted.removed.documents)} dokumente, ${formatNumber(deleted.removed.ledgerEntries)} zëra libri, ${formatNumber(deleted.removed.computations)} llogaritje tatimore, ${formatNumber(deleted.removed.declarations)} deklarata dhe ${formatNumber(deleted.removed.members)} anëtarë.`
                : `${formatNumber(deleted.removed.documents)} documents, ${formatNumber(deleted.removed.ledgerEntries)} ledger entries, ${formatNumber(deleted.removed.computations)} tax computations, ${formatNumber(deleted.removed.declarations)} declarations and ${formatNumber(deleted.removed.members)} members were removed.`}
            </p>
            <p className="mt-1 text-xs">
              {deleted.disabledAccounts.length
                ? sq
                  ? `Llogaritë pa korporatë tjetër u çaktivizuan: ${deleted.disabledAccounts.map((account) => account.email).join(', ')}. Regjistrimi i së njëjtës email më vonë e riaktivizon llogarinë me fjalëkalim të re.`
                  : `Accounts left without any organisation were disabled: ${deleted.disabledAccounts.map((account) => account.email).join(', ')}. Registering the same email again revives the account with a new password.`
                : sq
                  ? 'Çdo llogari e prekur i përkiste edhe një korporate tjetër, ndaj mbeti e hapur. Fshirja është shënuar në zinxhirin e auditimit.'
                  : 'Every affected account also belonged to another corporate, so it stayed open. The deletion is recorded in the audit chain.'}
            </p>
            <p className="mt-1 text-2xs text-muted">
              {deleted.storage.cleared
                ? sq
                  ? `Skedarët e ruajtur u fshinë (${formatNumber(deleted.storage.removedFiles)}).`
                  : `Stored files were removed (${formatNumber(deleted.storage.removedFiles)}).`
                : sq
                  ? 'Skedarët e ruajtur u shkëputën nga baza; pastrimi i hapësirës së ruajtjes dështoi dhe duhet kontrolluar.'
                  : 'Stored files are unreachable, but clearing the storage directory failed and needs a check.'}
            </p>
            <button className="mt-2 text-2xs underline" onClick={() => setDeleted(null)}>
              {sq ? 'Mbyll' : 'Dismiss'}
            </button>
          </Notice>
        </div>
      ) : null}

      {data ? (
        <Grid cols={4}>
          <StatTile label={sq ? 'Korporatat' : 'Corporates'} value={formatNumber(data.organisations)} hint={`${data.activeOrganisations} ${sq ? 'aktive' : 'active'} · ${data.suspendedOrganisations} ${sq ? 'pezulluar' : 'suspended'}`} />
          <StatTile label={sq ? 'Të reja (30 ditë)' : 'New (30 days)'} value={formatNumber(data.newOrganisations)} hint={`${data.users} ${sq ? 'përdorues' : 'users'}`} />
          <StatTile label={sq ? 'Dokumente' : 'Documents'} value={formatNumber(data.documents)} hint={sq ? 'të gjitha korporatat' : 'across all corporates'} />
          <StatTile label={sq ? 'Detyrime të hapura' : 'Outstanding'} value={formatMoney(data.outstanding)} hint={`${formatMoney(data.overdue)} ${sq ? 'të vonuara' : 'overdue'}`} />
        </Grid>
      ) : (
        <Skeleton rows={2} />
      )}

      <div className="mt-4 grid gap-4">
        <Card>
          <CardHeader
            title={sq ? 'Korporatat' : 'Corporates'}
            subtitle={sq ? 'Bizneset, firmat e kontabilitetit dhe personat fizikë në platformë.' : 'Businesses, accounting firms and individuals on the platform.'}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="input w-48"
                  placeholder={sq ? 'Kërko emër, NUI ose email' : 'Search name, NUI or email'}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label={sq ? 'Kërko' : 'Search'}
                />
                <select
                  className="input w-36"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value)}
                  aria-label={sq ? 'Statusi' : 'Status'}
                >
                  <option value="">{sq ? 'Të gjitha' : 'All'}</option>
                  <option value="ACTIVE">{sq ? 'Aktive' : 'Active'}</option>
                  <option value="SUSPENDED">{sq ? 'Pezulluar' : 'Suspended'}</option>
                  <option value="CLOSED">{sq ? 'Mbyllur' : 'Closed'}</option>
                </select>
              </div>
            }
          />
          <div className="px-4 pb-4">
            {organisations.loading ? (
              <Skeleton rows={5} />
            ) : items.length === 0 ? (
              <EmptyState
                title={sq ? 'Asnjë korporatë nuk përputhet' : 'No corporate matches'}
                hint={sq ? 'Pastro filtrat ose regjistro një korporatë të re.' : 'Clear the filters or register a new corporate.'}
              />
            ) : (
              <Table
                head={[
                  sq ? 'Korporata' : 'Corporate',
                  sq ? 'Pronari' : 'Owner',
                  sq ? 'Anëtarë' : 'Members',
                  sq ? 'Detyrime' : 'Outstanding',
                  sq ? 'Krijuar' : 'Created',
                  sq ? 'Statusi' : 'Status',
                  '',
                ]}
              >
                {items.map((organisation) => (
                  <tr key={organisation.id}>
                    <td>
                      <p className="font-medium text-ink">{organisation.display_name ?? organisation.legal_name}</p>
                      <p className="text-2xs text-muted">
                        {organisation.legal_name}
                        {organisation.nui ? ` · NUI ${organisation.nui}` : ''}
                        {organisation.vat_registered ? ' · TVSH' : ''}
                        {organisation.municipality_name ? ` · ${organisation.municipality_name}` : ''}
                      </p>
                    </td>
                    <td>
                      <p className="text-xs text-ink">{organisation.owner_name ?? '—'}</p>
                      <p className="text-2xs text-muted">{organisation.owner_email ?? '—'}</p>
                    </td>
                    <td className="text-xs">{formatNumber(organisation.members)}</td>
                    <td className="text-xs">
                      {formatMoney(organisation.outstanding)}
                      <span className="ml-1 text-2xs text-muted">{`· ${formatNumber(organisation.documents)} ${sq ? 'dok.' : 'docs'}`}</span>
                    </td>
                    <td className="text-xs text-muted">{formatDate(organisation.created_at)}</td>
                    <td>
                      <StatusBadge status={organisation.status} />
                    </td>
                    <td className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="secondary"
                          className="text-2xs"
                          disabled={busy !== null}
                          onClick={() => openEdit(organisation)}
                          title={sq ? 'Ndrysho të dhënat' : 'Edit the details'}
                        >
                          {sq ? 'Ndrysho' : 'Edit'}
                        </Button>
                        {organisation.status === 'SUSPENDED' ? (
                          <Button
                            variant="secondary"
                            className="text-2xs"
                            disabled={busy !== null}
                            onClick={() => setStatus(organisation, 'ACTIVE')}
                          >
                            {sq ? 'Riaktivizo' : 'Reactivate'}
                          </Button>
                        ) : (
                          <Button
                            variant="ghost"
                            className="text-2xs"
                            disabled={busy !== null}
                            onClick={() => setStatus(organisation, 'SUSPENDED')}
                          >
                            {sq ? 'Pezullo' : 'Suspend'}
                          </Button>
                        )}
                        <Button
                          variant="danger"
                          className="text-2xs"
                          disabled={busy !== null}
                          onClick={() => openDeletion(organisation)}
                          title={sq ? 'Fshi përgjithmonë' : 'Delete permanently'}
                        >
                          {sq ? 'Fshi' : 'Delete'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title={sq ? 'Aktiviteti i fundit i platformës' : 'Recent platform activity'}
            subtitle={sq ? 'Veprimet e administratorëve në zinxhirin e auditimit.' : 'Administrator actions, straight from the audit chain.'}
          />
          <div className="px-4 pb-4">
            {activity.loading ? (
              <Skeleton rows={3} />
            ) : (activity.data?.items ?? []).length === 0 ? (
              <p className="text-xs text-muted">{sq ? 'Asnjë veprim ende.' : 'No action yet.'}</p>
            ) : (
              <ul className="space-y-1 text-xs">
                {(activity.data?.items ?? []).map((row) => (
                  <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line/60 py-1">
                    <span className="text-ink">
                      <span className="font-medium">{ACTIVITY_LABELS[row.action]?.[sq ? 'sq' : 'en'] ?? row.action}</span>
                      {' · '}
                      {row.tenant_name ?? row.after?.legalName ?? '—'}
                    </span>
                    <span className="text-2xs text-muted">
                      {row.actor_email ?? '—'} · {formatDate(row.created_at)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title={sq ? 'Si funksionon' : 'How this works'}
            subtitle={sq ? 'Çfarë bën dhe çfarë nuk bën administratori i platformës.' : 'What a platform administrator can and cannot do.'}
          />
          <ul className="space-y-1 px-4 pb-4 text-xs text-muted">
            <li>
              {sq
                ? 'Regjistrimi krijon korporatën, pronarin, anëtarësimin dhe cilësimet e paracaktuara në një transaksion të vetëm.'
                : 'Registering creates the corporate, its owner, the membership and the default settings in one transaction.'}
            </li>
            <li>
              {sq
                ? 'Nëse email-i i pronarit ekziston, llogaria ekzistuese lidhet me korporatën e re — një person mund të zotërojë disa biznese.'
                : 'If the owner email already exists, that account is linked to the new corporate — one person can own several businesses.'}
            </li>
            <li>
              {sq
                ? 'Të dhënat e korporatës mund të korrigjohen: emri i regjistruar, NUI, numri i TVSH-së, komuna, sektori dhe emri i shfaqur. Çdo fushë që ndryshon shënohet në auditim me vlerën e vjetër dhe të re; ajo që nuk ndryshon nuk shkruhet.'
                : 'The organisation details can be corrected: registered name, NUI, VAT number, municipality, industry and display name. Every field that moves is audited with its old and new value; fields that do not change are not written.'}
            </li>
            <li>
              {sq
                ? 'Pezullimi bllokon çdo veprim të mëtejshëm në atë korporatë; të dhënat mbeten të paprekura.'
                : 'Suspending blocks further activity in that corporate; the data stays untouched.'}
            </li>
            <li>
              {sq
                ? 'Fshirja është e plotë dhe e pakthyeshme: korporata, dokumentet, skedarët, librat, llogaritjet dhe deklaratat hiqen. Kërkon të shkruash emrin e korporatës dhe lihet në auditim me emrin tënd.'
                : 'Deleting is complete and irreversible: the corporate, its documents, stored files, books, computations and declarations go. It requires typing the organisation name and is recorded in the audit chain under your name.'}
            </li>
            <li>
              {sq
                ? 'Administratori nuk hap faturat, dokumentet apo llogaritjet e një klienti. Për atë nevojitet një grant mbështetjeje me afat.'
                : 'The administrator does not open a client’s invoices, documents or tax computations. That needs a time-boxed support grant.'}
            </li>
            <li>
              {sq
                ? 'Çdo veprim shkruhet në zinxhirin e auditimit me emrin e administratorit që e kreu.'
                : 'Every action is written to the audit chain together with the administrator who performed it.'}
            </li>
          </ul>
        </Card>
      </div>

      <Modal
        open={editing !== null}
        title={sq ? 'Ndrysho të dhënat e korporatës' : 'Edit the corporate details'}
        onClose={() => { if (busy === null) setEditing(null); }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)} disabled={busy !== null}>
              {sq ? 'Anulo' : 'Cancel'}
            </Button>
            <Button
              onClick={saveEdit}
              disabled={busy !== null || editForm.legalName.trim().length < 2}
            >
              {busy !== null ? (sq ? 'Duke ruajtur…' : 'Saving…') : sq ? 'Ruaj ndryshimet' : 'Save changes'}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <p className="text-xs text-muted">
            {sq
              ? `Po ndryshon të dhënat e ${editing?.legal_name ?? ''}. Vetëm fushat që ndryshojnë shkojnë në auditim — me vlerën e vjetër dhe të re.`
              : `You are editing ${editing?.legal_name ?? ''}. Only the fields that change go to the audit chain — with their old and new value.`}
          </p>

          <div className="grid gap-1">
            <label className="label" htmlFor="edit-name">{sq ? 'Emri i regjistruar' : 'Registered name'}</label>
            <input id="edit-name" className="input" value={editForm.legalName} onChange={setEdit('legalName')} />
          </div>

          <div className="grid gap-1">
            <label className="label" htmlFor="edit-display">{sq ? 'Emri i shfaqur' : 'Display name'}</label>
            <input
              id="edit-display"
              className="input"
              value={editForm.displayName}
              onChange={setEdit('displayName')}
              placeholder={sq ? 'Lëre bosh për emrin e regjistruar' : 'Leave empty to use the registered name'}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <label className="label" htmlFor="edit-nui">{sq ? 'Numri i biznesit (NUI)' : 'Business number (NUI)'}</label>
              <input id="edit-nui" className="input" inputMode="numeric" value={editForm.nui} onChange={setEdit('nui')} />
              <p className="text-2xs text-muted">{sq ? '9 shifra' : '9 digits'}</p>
            </div>
            <div className="grid gap-1">
              <label className="label" htmlFor="edit-industry">{sq ? 'Sektori' : 'Industry'}</label>
              <input id="edit-industry" className="input" value={editForm.industry} onChange={setEdit('industry')} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <label className="label" htmlFor="edit-municipality">{sq ? 'Komuna' : 'Municipality'}</label>
              <select id="edit-municipality" className="input" value={editForm.municipalityId} onChange={setEdit('municipalityId')}>
                <option value="">{sq ? '— pa komunë —' : '— none —'}</option>
                {(municipalities.data?.items ?? []).map((municipality) => (
                  <option key={municipality.id} value={municipality.id}>
                    {sq ? municipality.name_sq : municipality.name_en}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <label className="label" htmlFor="edit-vat-registered">
                <span className="flex items-center gap-2">
                  <input
                    id="edit-vat-registered"
                    type="checkbox"
                    checked={editForm.vatRegistered}
                    onChange={setEdit('vatRegistered')}
                  />
                  {sq ? 'I regjistruar për TVSH' : 'VAT registered'}
                </span>
              </label>
              <input
                className="input"
                disabled={!editForm.vatRegistered}
                value={editForm.vatNumber}
                onChange={setEdit('vatNumber')}
                placeholder="K811234567"
                aria-label={sq ? 'Numri i TVSH-së' : 'VAT number'}
              />
              <p className="text-2xs text-muted">{sq ? 'Shkronjë + 8 shifra' : 'A letter + 8 digits'}</p>
            </div>
          </div>

          <div className="grid gap-1">
            <label className="label" htmlFor="edit-status">{sq ? 'Statusi' : 'Status'}</label>
            <select id="edit-status" className="input" value={editForm.status} onChange={setEdit('status')}>
              <option value="ACTIVE">{sq ? 'Aktive' : 'Active'}</option>
              <option value="SUSPENDED">{sq ? 'Pezulluar' : 'Suspended'}</option>
              <option value="CLOSED">{sq ? 'Mbyllur' : 'Closed'}</option>
            </select>
          </div>

          <p className="text-2xs text-muted">
            {sq
              ? 'Lloji i korporatës dhe të dhënat e saj (faturat, dokumentet, llogaritjet) nuk ndryshohen këtu. Korrigjimi nuk i rishkruan dokumentet e mëparshme — ndryshimi shihet në auditim.'
              : 'The kind of organisation and its data (invoices, documents, computations) are not changed here. A correction does not rewrite earlier documents — it shows up in the audit chain.'}
          </p>
        </div>
      </Modal>
      <Modal
        open={open}
        title={sq ? 'Regjistro korporatë të re' : 'Register a new corporate'}
        onClose={() => setOpen(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy !== null}>
              {sq ? 'Anulo' : 'Cancel'}
            </Button>
            <Button onClick={submit} disabled={busy !== null || form.legalName.trim().length < 2 || !form.ownerEmail.includes('@')}>
              {busy === 'create' ? (sq ? 'Duke krijuar…' : 'Creating…') : sq ? 'Krijo korporatën' : 'Create corporate'}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <div className="grid gap-1">
            <label className="label" htmlFor="org-type">{sq ? 'Lloji' : 'Type'}</label>
            <select id="org-type" className="input" value={form.type} onChange={set('type')}>
              {TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {sq ? type.sq : type.en}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-1">
            <label className="label" htmlFor="org-name">{sq ? 'Emri i regjistruar' : 'Registered name'}</label>
            <input id="org-name" className="input" value={form.legalName} onChange={set('legalName')} placeholder="Arta Retail SH.P.K." />
          </div>

          <div className="grid gap-1">
            <label className="label" htmlFor="org-display">{sq ? 'Emri i shfaqur (opsional)' : 'Display name (optional)'}</label>
            <input id="org-display" className="input" value={form.displayName} onChange={set('displayName')} placeholder="Arta Retail" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <label className="label" htmlFor="org-nui">{sq ? 'Numri i biznesit (NUI)' : 'Business number (NUI)'}</label>
              <input id="org-nui" className="input" inputMode="numeric" value={form.nui} onChange={set('nui')} placeholder="811234567" />
            </div>
            <div className="grid gap-1">
              <label className="label" htmlFor="org-industry">{sq ? 'Sektori' : 'Industry'}</label>
              <input id="org-industry" className="input" value={form.industry} onChange={set('industry')} placeholder={sq ? 'Tregti me pakicë' : 'Retail'} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <label className="label" htmlFor="org-municipality">{sq ? 'Komuna' : 'Municipality'}</label>
              <select id="org-municipality" className="input" value={form.municipalityId} onChange={set('municipalityId')}>
                <option value="">{sq ? '— zgjidh —' : '— select —'}</option>
                {(municipalities.data?.items ?? []).map((municipality) => (
                  <option key={municipality.id} value={municipality.id}>
                    {sq ? municipality.name_sq : municipality.name_en}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <label className="label" htmlFor="org-vat">
                <span className="flex items-center gap-2">
                  <input id="org-vat" type="checkbox" checked={form.vatRegistered} onChange={set('vatRegistered')} />
                  {sq ? 'I regjistruar për TVSH' : 'VAT registered'}
                </span>
              </label>
              <input
                className="input"
                disabled={!form.vatRegistered}
                value={form.vatNumber}
                onChange={set('vatNumber')}
                placeholder="K811234567"
                aria-label={sq ? 'Numri i TVSH-së' : 'VAT number'}
              />
            </div>
          </div>

          <hr className="border-line" />

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <label className="label" htmlFor="owner-name">{sq ? 'Pronari — emri' : 'Owner — full name'}</label>
              <input id="owner-name" className="input" value={form.ownerFullName} onChange={set('ownerFullName')} />
            </div>
            <div className="grid gap-1">
              <label className="label" htmlFor="owner-email">{sq ? 'Pronari — email' : 'Owner — email'}</label>
              <input id="owner-email" type="email" className="input" value={form.ownerEmail} onChange={set('ownerEmail')} />
            </div>
          </div>

          <div className="grid gap-1">
            <label className="label" htmlFor="owner-password">
              {sq ? 'Fjalëkalimi fillestar (opsional)' : 'Initial password (optional)'}
            </label>
            <input id="owner-password" className="input" value={form.ownerPassword} onChange={set('ownerPassword')} autoComplete="new-password" />
            <p className="text-2xs text-muted">
              {sq
                ? 'Lëre bosh dhe platforma gjeneron një fjalëkalim të fortë, të shfaqur vetëm një herë pas krijimit.'
                : 'Leave empty and the platform generates a strong password, shown once after creation.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {(['BUSINESS', 'ACCOUNTING_FIRM', 'PERSONAL'] as const).map((type) => (
              <Badge key={type} tone={type === form.type ? 'ok' : 'neutral'}>
                {TYPES.find((entry) => entry.value === type)?.[sq ? 'sq' : 'en']}
              </Badge>
            ))}
          </div>
        </div>
      </Modal>
      <Modal
        open={removing !== null}
        title={sq ? 'Fshi korporatën përgjithmonë' : 'Delete the corporate permanently'}
        onClose={() => { if (busy === null) { setRemoving(null); setPreview(null); } }}
        footer={
          <>
            <Button variant="secondary" onClick={() => { setRemoving(null); setPreview(null); }} disabled={busy !== null}>
              {sq ? 'Anulo' : 'Cancel'}
            </Button>
            <Button
              variant="danger"
              onClick={remove}
              disabled={
                busy !== null ||
                !preview ||
                !preview.canDelete ||
                confirmName.trim().toLowerCase() !== (preview?.requiresConfirmation ?? '').trim().toLowerCase()
              }
            >
              {busy ? (sq ? 'Duke fshirë…' : 'Deleting…') : sq ? 'Fshi përgjithmonë' : 'Delete permanently'}
            </Button>
          </>
        }
      >
        {!preview ? (
          <Skeleton rows={4} />
        ) : (
          <div className="grid gap-3">
            <Notice tone="warn">
              <p className="font-semibold">
                {sq
                  ? `${preview.tenant.legal_name} do të fshihet me të gjitha të dhënat e saj.`
                  : `${preview.tenant.legal_name} and all of its data will be deleted.`}
              </p>
              <p className="mt-1 text-xs">
                {sq
                  ? 'Ky veprim nuk mund të kthehet. Nuk ka arkiv ose fshirje të butë: rreshtat hiqen nga baza dhe skedarët nga ruajtja.'
                  : 'This cannot be undone. There is no archive and no soft delete: the rows leave the database and the files leave storage.'}
              </p>
            </Notice>

            {preview.blockers.length ? (
              <ErrorNote message={preview.blockers[0]} />
            ) : null}

            <div>
              <p className="label">{sq ? 'Çfarë do të hiqet' : 'What will be removed'}</p>
              <div className="grid grid-cols-2 gap-1 text-xs">
                {(
                  [
                    [sq ? 'Anëtarë' : 'Members', preview.counts.members],
                    [sq ? 'Dokumente' : 'Documents', preview.counts.documents],
                    [sq ? 'Zëra libri' : 'Ledger entries', preview.counts.ledgerEntries],
                    [sq ? 'Llogaritje tatimore' : 'Tax computations', preview.counts.computations],
                    [sq ? 'Deklarata' : 'Declarations', preview.counts.declarations],
                    [sq ? 'Detyrime' : 'Obligations', preview.counts.obligations],
                    [sq ? 'Pagesa' : 'Payments', preview.counts.payments],
                    [sq ? 'Punonjës' : 'Employees', preview.counts.employees],
                    [sq ? 'Prona' : 'Properties', preview.counts.properties],
                    [sq ? 'Rregulla risku' : 'Risk signals', preview.counts.riskSignals],
                    [sq ? 'Biseda me asistentin' : 'Assistant chats', preview.counts.conversations],
                    [sq ? 'Çështje institucioni' : 'Institution cases', preview.counts.institutionCases],
                  ] as [string, number][]
                ).map(([label, value]) => (
                  <div key={label} className="flex items-baseline justify-between gap-2 border-b border-line/60 py-1">
                    <span className="text-muted">{label}</span>
                    <span className={value > 0 ? 'font-medium text-ink' : 'text-muted'}>{formatNumber(value)}</span>
                  </div>
                ))}
              </div>
              {preview.counts.documentBytes > 0 ? (
                <p className="mt-1 text-2xs text-muted">
                  {sq ? 'Skedarë të ruajtur' : 'Stored files'}: {formatNumber(Math.round(preview.counts.documentBytes / 1024))} KB
                </p>
              ) : null}
            </div>

            <div>
              <p className="label">{sq ? 'Llogaritë që çaktivizohen' : 'Accounts that get disabled'}</p>
              {preview.accountsToDisable.length === 0 ? (
                <p className="text-xs text-muted">
                  {sq
                    ? 'Asnjë llogari nuk humbet aksesin — të gjitha i përkasin edhe një korporate tjetër.'
                    : 'No account loses access — every one of them also belongs to another corporate.'}
                </p>
              ) : (
                <ul className="space-y-1 text-xs">
                  {preview.accountsToDisable.map((account) => (
                    <li key={account.id} className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="text-ink">{account.full_name}</span>
                      <span className="text-2xs text-muted">{account.email}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-2xs text-muted">
                {sq
                  ? 'Llogaritë nuk fshihen: çaktivizohen dhe sesionet mbyllen, ndaj emri mbetet i lexueshëm në auditim. Regjistrimi i së njëjtës email më vonë e riaktivizon llogarinë.'
                  : 'Accounts are not deleted: they are disabled and their sessions revoked, so the audit trail keeps its meaning. Registering the same email again revives the account.'}
              </p>
            </div>

            <div className="grid gap-1">
              <label className="label" htmlFor="delete-reason">{sq ? 'Arsyeja (opsionale)' : 'Reason (optional)'}</label>
              <input
                id="delete-reason"
                className="input"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={sq ? 'Kërkesë e klientit për fshirje' : 'Customer asked for erasure'}
              />
            </div>

            <div className="grid gap-1">
              <label className="label" htmlFor="delete-confirm">
                {sq ? 'Shkruaj emrin e korporatës për të konfirmuar' : 'Type the organisation name to confirm'}
              </label>
              <input
                id="delete-confirm"
                className="input font-mono"
                value={confirmName}
                onChange={(event) => setConfirmName(event.target.value)}
                placeholder={preview.requiresConfirmation}
                autoComplete="off"
                aria-describedby="delete-confirm-hint"
              />
              <p id="delete-confirm-hint" className="text-2xs text-muted">
                {sq ? 'Duhet të përputhet saktësisht me' : 'Must match exactly'}{' '}
                <span className="font-mono text-ink">{preview.requiresConfirmation}</span>
              </p>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
