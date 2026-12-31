import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, apiUrl, cookieOptions } from '@/lib/server';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  let body: { email?: string; password?: string; totp?: string };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'INVALID_BODY' }, { status: 400 });
  }

  const response = await fetch(apiUrl('/v1/auth/login'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: body.email, password: body.password, totp: body.totp }),
    cache: 'no-store',
  }).catch(() => null);

  if (!response || !response.ok) {
    const detail = response ? await response.text() : '';
    return NextResponse.json(
      { error: 'SIGN_IN_FAILED', status: response?.status ?? 0, detail: detail.slice(0, 300) },
      { status: response?.status === 401 ? 401 : 502 },
    );
  }

  const tokens = (await response.json()) as {
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    user: { locale?: 'sq' | 'en' };
    memberships: { tenantId: string; role: string }[];
    activeTenantId: string | null;
  };

  const result = NextResponse.json({
    ok: true,
    user: tokens.user,
    memberships: tokens.memberships,
    activeTenantId: tokens.activeTenantId,
  });

  result.cookies.set(ACCESS_COOKIE, tokens.accessToken, cookieOptions(Math.max(60, tokens.expiresIn || 900)));
  result.cookies.set(REFRESH_COOKIE, tokens.refreshToken, cookieOptions(60 * 60 * 24 * 7));
  if (tokens.user?.locale) result.cookies.set('tf_locale', tokens.user.locale, cookieOptions(60 * 60 * 24 * 365));
  return result;
}
