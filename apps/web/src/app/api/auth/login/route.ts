import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, apiUrl, cookieOptions, requestIsSecure } from '@/lib/server';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const secure = requestIsSecure(request);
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
    // Forward the API's own verdict instead of flattening everything to 502: a
    // suspended organisation, a locked account or a pending MFA challenge each
    // need their own sentence on the sign-in screen.
    const raw = response ? await response.text() : '';
    let code = 'SIGN_IN_FAILED';
    let message = '';
    try {
      const problem = JSON.parse(raw) as { code?: string; detail?: string; title?: string };
      code = problem.code ?? code;
      message = problem.detail ?? problem.title ?? '';
    } catch {
      message = raw.slice(0, 300);
    }
    const apiStatus = response?.status ?? 0;
    const status = apiStatus >= 400 && apiStatus < 500 ? apiStatus : 502;
    return NextResponse.json({ error: code, message, status: apiStatus }, { status });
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

  result.cookies.set(ACCESS_COOKIE, tokens.accessToken, cookieOptions(Math.max(60, tokens.expiresIn || 900), secure));
  result.cookies.set(REFRESH_COOKIE, tokens.refreshToken, cookieOptions(60 * 60 * 24 * 7, secure));
  if (tokens.user?.locale) result.cookies.set('tf_locale', tokens.user.locale, cookieOptions(60 * 60 * 24 * 365, secure));
  return result;
}
