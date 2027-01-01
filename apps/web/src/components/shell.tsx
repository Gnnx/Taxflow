'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import clsx from 'clsx';
import { LocaleProvider, useLocale } from './locale';
import { dictionaries, type Locale, type Dictionary } from '@/lib/dict';
import type { Principal, Notification } from '@/lib/types';
import { APP_VERSION } from '@/lib/version';
import { PasswordGate } from './password-gate';

interface NavItem {
  href: string;
  key: keyof Dictionary;
  permission?: string;
}

const NAV: NavItem[] = [
  { href: '/app', key: 'navOverview' },
  { href: '/app/getting-started', key: 'navGuide' },
  { href: '/app/invoices', key: 'navInvoices', permission: 'document:read' },
  { href: '/app/tax', key: 'navTax', permission: 'tax:compute' },
  { href: '/app/declarations', key: 'navDeclarations', permission: 'declaration:prepare' },
  { href: '/app/property-tax', key: 'navProperty', permission: 'property:read' },
  { href: '/app/payroll', key: 'navPayroll', permission: 'employee:read' },
  { href: '/app/payments', key: 'navPayments', permission: 'obligation:read' },
  { href: '/app/plan', key: 'navPlan', permission: 'document:read' },
  { href: '/app/risk', key: 'navRisk', permission: 'risk:read' },
  { href: '/app/assistant', key: 'navAssistant', permission: 'assistant:use' },
  { href: '/app/reports', key: 'navReports', permission: 'report:read' },
  { href: '/admin', key: 'navPlatform', permission: 'platform:admin' },
];

function LocaleSwitch() {
  const { locale, setLocale, dict } = useLocale();
  return (
    <div className="flex items-center gap-1 rounded-control border border-line p-0.5" role="group" aria-label={dict.language}>
      {(['sq', 'en'] as Locale[]).map((option) => (
        <button
          key={option}
          onClick={() => setLocale(option)}
          aria-pressed={locale === option}
          className={clsx(
            'rounded px-2 py-1 text-2xs font-semibold uppercase tracking-wide transition-colors',
            locale === option ? 'bg-brand text-white' : 'text-muted hover:text-ink',
          )}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function NotificationBell({ items }: { items: Notification[] }) {
  const { dict, locale } = useLocale();
  const [open, setOpen] = useState(false);
  const unread = items.filter((item) => !item.read_at).length;
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((value) => !value)}
        className="relative rounded-control border border-line bg-white px-2.5 py-1.5 text-sm text-muted hover:text-ink"
        aria-label={`${dict.notifications} (${unread})`}
        aria-expanded={open}
      >
        <span aria-hidden>🔔</span>
        {unread > 0 ? (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-semibold text-white">
            {unread}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 z-40 mt-2 w-80 rounded-card border border-line bg-white p-2 shadow-xl">
          <p className="px-2 py-1 text-2xs font-semibold uppercase tracking-wide text-muted">{dict.notifications}</p>
          {items.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">{dict.noData}</p>
          ) : (
            <ul className="max-h-72 overflow-y-auto">
              {items.slice(0, 8).map((item) => (
                <li key={item.id}>
                  <Link
                    href={item.link ?? '/app'}
                    onClick={() => setOpen(false)}
                    className="block rounded px-2 py-2 hover:bg-canvas"
                  >
                    <p className="text-xs font-medium text-ink">{item.title}</p>
                    <p className="mt-0.5 line-clamp-2 text-2xs text-muted">{item.body}</p>
                    <p className="mt-1 text-2xs text-slate-400">
                      {new Date(item.created_at).toLocaleDateString(locale === 'sq' ? 'de-DE' : 'en-GB')}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

export function AppShell({
  principal,
  notifications,
  initialLocale,
  children,
}: {
  principal: Principal;
  notifications: Notification[];
  initialLocale: Locale;
  children: React.ReactNode;
}) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);
  const pathname = usePathname();
  const router = useRouter();
  const dict = dictionaries[locale];

  const setLocale = (next: Locale) => {
    setLocaleState(next);
    document.cookie = `tf_locale=${next}; path=/; max-age=${60 * 60 * 24 * 365}`;
    router.refresh();
  };

  const signOut = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
  };

  // Last line of defence: the layouts already redirect here, but the shell will
  // not render a single workspace screen while the password is still pending.
  if (principal.mustChangePassword) {
    return (
      <LocaleProvider locale={locale} setLocale={setLocale}>
        <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
          <PasswordGate email={principal.user.email} />
        </div>
      </LocaleProvider>
    );
  }

  const visible = NAV.filter((item) => !item.permission || principal.permissions.includes(item.permission));
  const isInstitution = Boolean(principal.institutionId);

  return (
    <LocaleProvider locale={locale} setLocale={setLocale}>
      <div className="min-h-screen lg:flex">
        <aside className="border-b border-line bg-white lg:min-h-screen lg:w-56 lg:shrink-0 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-2 px-4 py-4">
            <span aria-hidden className="grid h-7 w-7 place-items-center rounded bg-brand text-xs font-bold text-white">
              TF
            </span>
            <div>
              <p className="text-sm font-semibold leading-tight text-ink">{dict.appName}</p>
              <p className="text-2xs text-muted">{dict.productTagline}</p>
            </div>
          </div>
          <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-2 pb-3 scroll-thin lg:flex-col lg:overflow-visible">
            {visible.map((item) => {
              const active = item.href === '/app' ? pathname === '/app' : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={clsx(
                    'whitespace-nowrap rounded-control px-3 py-2 text-sm font-medium transition-colors',
                    active ? 'bg-brand-50 text-brand-800' : 'text-muted hover:bg-canvas hover:text-ink',
                  )}
                >
                  {dict[item.key]}
                </Link>
              );
            })}
            {isInstitution ? (
              <Link
                href="/institution"
                className={clsx(
                  'whitespace-nowrap rounded-control px-3 py-2 text-sm font-medium',
                  pathname.startsWith('/institution') ? 'bg-amber-50 text-amber-800' : 'text-muted hover:bg-canvas hover:text-ink',
                )}
              >
                {dict.navInstitution}
              </Link>
            ) : null}
          </nav>
          <div className="hidden border-t border-line px-3 py-3 lg:block">
            <Link href="/app/settings" className="block rounded px-2 py-1.5 text-xs text-muted hover:bg-canvas hover:text-ink">
              {dict.navSettings}
            </Link>
            <Link href="/app/audit" className="block rounded px-2 py-1.5 text-xs text-muted hover:bg-canvas hover:text-ink">
              {dict.navAudit}
            </Link>
            <p className="mt-2 px-2 text-2xs text-muted" aria-label="Version">
              v{APP_VERSION} · {dict.productTagline}
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-4 py-3">
            <div className="min-w-0">
              <p className="text-2xs uppercase tracking-wide text-muted">{dict.tenant}</p>
              <p className="truncate text-sm font-semibold text-ink">
                {principal.tenant?.name ?? principal.user.fullName}
                <span className="ml-2 rounded bg-canvas px-1.5 py-0.5 text-2xs font-medium text-muted">
                  {principal.tenant?.role?.replace(/_/g, ' ').toLowerCase() ?? '—'}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <LocaleSwitch />
              <NotificationBell items={notifications} />
              <button onClick={signOut} className="btn-secondary text-xs">
                {dict.signOut}
              </button>
            </div>
          </header>

          {isInstitution ? (
            <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
              {dict.institutionalBanner}
            </div>
          ) : null}

          <main className="min-w-0 flex-1 px-4 py-6 lg:px-8">{children}</main>
        </div>
      </div>
    </LocaleProvider>
  );
}
