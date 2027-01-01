'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Dictionary, Locale } from '@/lib/dict';
import { APP_VERSION } from '@/lib/version';

const DEMO = [
  { email: 'besnik.gashi@example.com', role: 'Business owner (SH.P.K.)' },
  { email: 'lirije.berisha@example.com', role: 'Accountant' },
  { email: 'arta.krasniqi@example.com', role: 'Citizen / employee' },
  { email: 'officer@prishtina.gov.example', role: 'Municipal officer' },
  { email: 'auditor@atk.gov.example', role: 'Tax administration auditor' },
  { email: 'admin@taxflow.example', role: 'Platform administrator' },
];

export function LoginForm({ locale, dict, expired }: { locale: Locale; dict: Dictionary; expired: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState('besnik.gashi@example.com');
  const [password, setPassword] = useState('Taxflow!2026');
  const [totp, setTotp] = useState('');
  const [error, setError] = useState<string | null>(expired ? dict.signInError : null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, ...(totp ? { totp } : {}) }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        setError(body.message || dict.signInError);
        setBusy(false);
        return;
      }
      // A 200 only means the API accepted the password. Browsers drop `Secure`
      // cookies that arrive over plain http (and proxies can strip Set-Cookie),
      // which used to send the user straight back to this page with no
      // explanation. Ask who we are: if that fails, say why instead of looping.
      const probe = await fetch('/api/proxy/v1/auth/me', { cache: 'no-store' });
      if (!probe.ok) {
        setError(dict.signInNoCookie);
        setBusy(false);
        return;
      }
      router.push('/app');
      router.refresh();
    } catch {
      setError(dict.signInError);
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-brand p-10 text-white lg:flex">
        <div>
          <span className="grid h-9 w-9 place-items-center rounded bg-white/15 text-sm font-bold">TF</span>
          <h1 className="mt-8 max-w-md text-3xl font-semibold leading-tight">{dict.landingHeadline}</h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/80">{dict.landingLead}</p>
        </div>
        <ul className="space-y-3 text-sm text-white/85">
          <li>• {locale === 'sq' ? 'Çdo shifër me zbërthim dhe referencë ligjore' : 'Every figure with its derivation and legal reference'}</li>
          <li>• {locale === 'sq' ? 'Ndarje detyrash: përgatitja dhe aprovimi nga njerëz të ndryshëm' : 'Separation of duties between preparation and approval'}</li>
          <li>• {locale === 'sq' ? 'Asistent që citon vetëm të dhënat e tua' : 'An assistant that only cites your own records'}</li>
        </ul>
        <p className="text-2xs text-white/60">© {new Date().getFullYear()} TAXFLOW AI</p>
      </section>

      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <h2 className="text-lg font-semibold text-ink">{dict.signIn}</h2>
          <p className="mt-1 text-sm text-muted">{dict.signInSubtitle}</p>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <div>
              <label className="label" htmlFor="email">
                {dict.email}
              </label>
              <input id="email" type="email" autoComplete="username" required className="input" value={email} onChange={(event) => setEmail(event.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="password">
                {dict.password}
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                className="input"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor="totp">
                {locale === 'sq' ? 'Kodi 2FA (nëse është aktiv)' : '2FA code (if enabled)'}
              </label>
              <input id="totp" inputMode="numeric" className="input" value={totp} onChange={(event) => setTotp(event.target.value)} placeholder="000000" />
            </div>

            {error ? (
              <p role="alert" className="rounded-control border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                {error}
              </p>
            ) : null}

            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? dict.loading : dict.signInAction}
            </button>
          </form>

          <div className="mt-6 rounded-card border border-line bg-white p-3">
            <p className="text-2xs font-semibold uppercase tracking-wide text-muted">{dict.demoAccounts}</p>
            <ul className="mt-2 space-y-1">
              {DEMO.map((account) => (
                <li key={account.email}>
                  <button
                    type="button"
                    onClick={() => {
                      setEmail(account.email);
                      setPassword('Taxflow!2026');
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-canvas"
                  >
                    <span className="font-medium text-ink">{account.email}</span>
                    <span className="text-muted">{account.role}</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-line pt-2 text-2xs text-muted">v{APP_VERSION}</p>
          </div>
        </div>
      </section>
    </div>
  );
}
