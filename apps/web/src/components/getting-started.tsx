'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useLocale } from './locale';
import { api, useAsync } from '@/lib/client';

export interface OnboardingState {
  tenant: { id: string; name: string; type: string; legalName: string; vatRegistered: boolean; createdAt: string | null };
  isNew: boolean;
  dismissed: boolean;
  counts: {
    documents: number;
    approved: number;
    needsReview: number;
    members: number;
    computations: number;
    declarations: number;
    properties: number;
    employees: number;
    openRiskSignals: number;
  };
  done: Record<string, boolean>;
  steps: string[];
  completed: number;
  total: number;
  nextStep: string | null;
}

export const STEP_COPY: Record<string, { sq: { title: string; body: string }; en: { title: string; body: string }; href: string }> = {
  organisation: {
    sq: { title: 'Organizata u krijua', body: 'Klienti, NUI-ja dhe pronari janë regjistruar.' },
    en: { title: 'Organisation created', body: 'The tenant, business number and owner are registered.' },
    href: '/app/settings',
  },
  upload: {
    sq: { title: 'Ngarko dokumentin e parë', body: 'Fatura, fatura e shpenzimeve ose dokumente tjera — PDF, JPG, PNG ose TIFF deri në 20 MB.' },
    en: { title: 'Upload the first document', body: 'An invoice, an expense receipt or any tax document — PDF, JPG, PNG or TIFF up to 20 MB.' },
    href: '/app/invoices',
  },
  approve: {
    sq: { title: 'Shqyrto dhe aprovo', body: 'Kontrollo fushat që lexoi TAXFLOW AI pranë dokumentit origjinal, pastaj aprovo që të hyjë në libra.' },
    en: { title: 'Review and approve', body: 'Check the fields TAXFLOW AI read against the original page, then approve so it lands in the books.' },
    href: '/app/invoices',
  },
  position: {
    sq: { title: 'Njehso pozicionin', body: 'Hap Tatimet dhe njehso muajin: TVSH-ja, CIT-i dhe zbërthimi hap pas hapi.' },
    en: { title: 'Compute the position', body: 'Open Tax and compute the month: VAT, corporate income tax and the full derivation.' },
    href: '/app/tax',
  },
  team: {
    sq: { title: 'Fto ekipin ose kontabilistin', body: 'Shto kolegë me role të ndara: përgatitja, aprovimi dhe pagesa nuk bëhen nga i njëjti person.' },
    en: { title: 'Invite the team or an accountant', body: 'Add colleagues with split roles: preparing, approving and paying are never the same person.' },
    href: '/app/settings',
  },
  declare: {
    sq: { title: 'Përgatit deklaratën', body: 'Krijo deklaratën nga njehsimi, shqyrtoe dhe dorëzoe kur të jetë gati.' },
    en: { title: 'Prepare a declaration', body: 'Turn a computation into a declaration, review it and submit it when it is ready.' },
    href: '/app/declarations',
  },
};

/** Compact first-run progress card used on the dashboard. */
export function GettingStarted({ variant = 'card' }: { variant?: 'card' | 'inline' }) {
  const { locale } = useLocale();
  const sq = locale === 'sq';
  const state = useAsync<OnboardingState>(() => api<OnboardingState>('/v1/onboarding'), []);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const data = state.data;
  if (state.loading || !data || hidden) return null;
  if (data.dismissed && variant === 'card') return null;

  const dismiss = async () => {
    setHidden(true);
    try {
      await api('/v1/tenant/settings/onboarding', {
        method: 'PATCH',
        body: JSON.stringify({ value: { dismissed: true, dismissedAt: new Date().toISOString() } }),
      });
    } catch (cause) {
      setHidden(false);
      setError(cause instanceof Error ? cause.message : sq ? 'Veprimi dështoi' : 'That did not work');
    }
  };

  const next = data.nextStep ? STEP_COPY[data.nextStep] : null;
  const percent = data.total ? Math.round((data.completed / data.total) * 100) : 0;

  const body = (
    <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          {sq ? 'Hapat e parë' : 'Getting started'} · {data.completed}/{data.total}
        </p>
        <p className="mt-1 text-sm text-ink">
          {next ? (sq ? next.sq.title : next.en.title) : sq ? 'Të gjitha hapat u kryen.' : 'Every step is done.'}
        </p>
        <p className="mt-0.5 text-xs text-muted">
          {next ? (sq ? next.sq.body : next.en.body) : sq ? 'Vazhdo me punën e përditshme — ose hap udhëzuesin për më shumë.' : 'Carry on with the daily work — or open the guide for more.'}
        </p>
        <div className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-line">
          <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
        </div>
        {error ? <p className="mt-1 text-2xs text-red-700">{error}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Link href="/app/getting-started" className="btn-secondary">
          {sq ? 'Udhëzuesi' : 'Open the guide'}
        </Link>
        {next ? (
          <Link href={next.href} className="btn-primary">
            {sq ? 'Vazhdo' : 'Continue'}
          </Link>
        ) : null}
        {variant === 'card' ? (
          <button onClick={dismiss} className="btn-ghost px-2 text-xs" aria-label={sq ? 'Fshih' : 'Dismiss'}>
            ✕
          </button>
        ) : null}
      </div>
    </div>
  );

  if (variant === 'inline') return body;

  return (
    <section className="mb-4 overflow-hidden rounded-card border border-brand/30 bg-brand/5" aria-label={sq ? 'Hapat e parë' : 'Getting started'}>
      {body}
    </section>
  );
}
