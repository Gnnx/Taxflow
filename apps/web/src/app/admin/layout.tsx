import { redirect } from 'next/navigation';
import { apiServer, currentLocale } from '@/lib/server';
import { AppShell } from '@/components/shell';
import type { Notification, Principal } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Server-side gate for platform administration. The API is the deciding party
 * (every /v1/platform route requires `platform:admin`); this only makes sure a
 * normal user never lands on a page they cannot use.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const locale = await currentLocale();
  const me = await apiServer<Principal>('/v1/auth/me');

  if (me.status === 401) redirect(`/api/auth/refresh?next=${encodeURIComponent('/admin')}`);
  if (me.status !== 200 || !me.data) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24">
        <div className="card p-6 text-sm text-muted">
          {locale === 'sq' ? 'Shërbimi nuk përgjigjet. Provo përsëri.' : 'The service is not responding. Try again.'}
        </div>
      </div>
    );
  }

  if (!me.data.permissions.includes('platform:admin')) redirect('/app');
  if (me.data.mustChangePassword) redirect('/set-password');

  const notifications = await apiServer<{ items: Notification[] }>('/v1/notifications');
  return (
    <AppShell principal={me.data} notifications={notifications.data?.items ?? []} initialLocale={me.data.user.locale ?? locale}>
      {children}
    </AppShell>
  );
}
