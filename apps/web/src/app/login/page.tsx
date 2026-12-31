import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ACCESS_COOKIE } from '@/lib/server';
import { currentLocale } from '@/lib/server';
import { dictionaries } from '@/lib/dict';
import { LoginForm } from './login-form';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const jar = await cookies();
  if (jar.get(ACCESS_COOKIE)) redirect('/app');
  const { expired } = await searchParams;
  const locale = await currentLocale();
  const dict = dictionaries[locale];
  return <LoginForm locale={locale} dict={dict} expired={expired === '1'} />;
}
