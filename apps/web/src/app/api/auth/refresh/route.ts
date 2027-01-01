import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, REFRESH_COOKIE, apiUrl, cookieOptions, requestIsSecure } from '@/lib/server';

export const runtime = 'nodejs';

/** Rotates the session and returns the user to the page they were reading. */
export async function GET(request: Request) {
  const secure = requestIsSecure(request);
  const url = new URL(request.url);
  const next = url.searchParams.get('next') || '/app';
  const refreshToken = request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${REFRESH_COOKIE}=`))
    ?.split('=')[1];

  if (!refreshToken) return NextResponse.redirect(new URL('/login?expired=1', url.origin));

  const response = await fetch(apiUrl('/v1/auth/refresh'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
    cache: 'no-store',
  }).catch(() => null);

  if (!response || !response.ok) {
    const failed = NextResponse.redirect(new URL('/login?expired=1', url.origin));
    failed.cookies.set(ACCESS_COOKIE, '', { ...cookieOptions(0, secure), maxAge: 0 });
    failed.cookies.set(REFRESH_COOKIE, '', { ...cookieOptions(0, secure), maxAge: 0 });
    return failed;
  }

  const tokens = (await response.json()) as { accessToken: string; refreshToken: string; expiresIn: number };
  const redirect = NextResponse.redirect(new URL(next.startsWith('/') ? next : '/app', url.origin));
  redirect.cookies.set(ACCESS_COOKIE, tokens.accessToken, cookieOptions(Math.max(60, tokens.expiresIn || 900), secure));
  redirect.cookies.set(REFRESH_COOKIE, tokens.refreshToken, cookieOptions(60 * 60 * 24 * 7, secure));
  return redirect;
}
