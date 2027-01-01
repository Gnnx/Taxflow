import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, apiUrl, cookieOptions, requestIsSecure } from '@/lib/server';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const secure = requestIsSecure(request);
  const cookie = request.headers.get('cookie') ?? '';
  const token = cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${ACCESS_COOKIE}=`))
    ?.slice(ACCESS_COOKIE.length + 1);

  await fetch(apiUrl('/v1/auth/logout'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: '{}',
    cache: 'no-store',
  }).catch(() => undefined);

  const response = NextResponse.json({ ok: true });
  response.cookies.set(ACCESS_COOKIE, '', { ...cookieOptions(0, secure), maxAge: 0 });
  response.cookies.set(REFRESH_COOKIE, '', { ...cookieOptions(0, secure), maxAge: 0 });
  return response;
}
