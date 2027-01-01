import { redirect } from 'next/navigation';
import { apiServer, currentLocale } from '@/lib/server';
import { LocaleProviderClient } from '@/components/locale-provider-client';
import { PasswordGate } from '@/components/password-gate';
import type { Principal } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Where a provisioned account lands after signing in with the password somebody
 * else chose for it. There is no app shell and no navigation on purpose: the only
 * thing this account can do until the password is replaced is replace it.
 */
export default async function SetPasswordPage() {
  const locale = await currentLocale();
  const me = await apiServer<Principal>('/v1/auth/me');

  if (me.status === 401) redirect(`/api/auth/refresh?next=${encodeURIComponent('/set-password')}`);
  if (me.status !== 200 || !me.data) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24">
        <div className="card p-6 text-sm text-muted">
          {locale === 'sq' ? 'Shërbimi nuk përgjigjet. Provo përsëri.' : 'The service is not responding. Try again.'}
        </div>
      </div>
    );
  }
  if (!me.data.mustChangePassword) redirect('/app');

  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <div className="mb-6 flex items-center gap-2">
        <span aria-hidden className="grid h-8 w-8 place-items-center rounded bg-brand text-xs font-bold text-white">
          TF
        </span>
        <div>
          <p className="text-sm font-semibold leading-tight text-ink">TAXFLOW AI</p>
          <p className="text-2xs text-muted">{locale === 'sq' ? 'Kontabilitet dhe tatime, të verifikueshme' : 'Bookkeeping and tax, verifiable'}</p>
        </div>
      </div>
      <LocaleProviderClient locale={me.data.user.locale ?? locale}>
        <PasswordGate email={me.data.user.email} />
      </LocaleProviderClient>
    </div>
  );
}
