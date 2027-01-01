import { redirect } from 'next/navigation';
import { apiServer, currentLocale } from '@/lib/server';
import { AppShell } from '@/components/shell';
import type { Notification, Principal } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const locale = await currentLocale();
  const me = await apiServer<Principal>('/v1/auth/me');

  if (me.status === 401) redirect(`/api/auth/refresh?next=${encodeURIComponent('/app')}`);
  if (me.status !== 200 || !me.data) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24">
        <div className="card p-6">
          <h1 className="text-lg font-semibold text-ink">
            {locale === 'sq' ? 'Shërbimi nuk përgjigjet' : 'The service is not responding'}
          </h1>
          <p className="mt-2 text-sm text-muted">
            {locale === 'sq'
              ? 'Nuk mund të lidhemi me API-n e platformës. Provo përsëri pas një minute.'
              : 'The platform API could not be reached. Try again in a moment.'}
          </p>
          <p className="mt-3 text-xs text-slate-400">HTTP {me.status || 'network'}</p>
        </div>
      </div>
    );
  }

  if (me.data.mustChangePassword) redirect('/set-password');

  const principal = me.data;
  const notifications = await apiServer<{ items: Notification[] }>('/v1/notifications');

  return (
    <AppShell principal={principal} notifications={notifications.data?.items ?? []} initialLocale={principal.user.locale ?? locale}>
      {children}
    </AppShell>
  );
}
