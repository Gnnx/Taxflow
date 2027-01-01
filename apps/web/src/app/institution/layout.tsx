import { redirect } from 'next/navigation';
import { apiServer, currentLocale } from '@/lib/server';
import { AppShell } from '@/components/shell';
import type { Notification, Principal } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function InstitutionLayout({ children }: { children: React.ReactNode }) {
  const locale = await currentLocale();
  const me = await apiServer<Principal>('/v1/auth/me');
  if (me.status === 401) redirect(`/api/auth/refresh?next=${encodeURIComponent('/institution')}`);
  if (me.status !== 200 || !me.data) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24">
        <div className="card p-6 text-sm text-muted">
          {locale === 'sq' ? 'Shërbimi nuk përgjigjet. Provo përsëri.' : 'The service is not responding. Try again.'}
        </div>
      </div>
    );
  }
  if (me.data.mustChangePassword) redirect('/set-password');
  const notifications = await apiServer<{ items: Notification[] }>('/v1/notifications');
  return (
    <AppShell principal={me.data} notifications={notifications.data?.items ?? []} initialLocale={me.data.user.locale ?? locale}>
      {children}
    </AppShell>
  );
}
