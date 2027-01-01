import { NextResponse } from 'next/server';
import { ACCESS_COOKIE, LOCALE_COOKIE, REFRESH_COOKIE, apiUrl, cookieOptions, requestIsSecure } from '@/lib/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

function readCookie(request: Request, name: string): string | undefined {
  return request.headers
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

async function refresh(request: Request): Promise<{ accessToken: string; refreshToken: string; expiresIn: number } | null> {
  const refreshToken = readCookie(request, REFRESH_COOKIE);
  if (!refreshToken) return null;
  const response = await fetch(apiUrl('/v1/auth/refresh'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
    cache: 'no-store',
  }).catch(() => null);
  if (!response?.ok) return null;
  return (await response.json()) as { accessToken: string; refreshToken: string; expiresIn: number };
}

/**
 * The browser only ever talks to this same-origin proxy, so tokens stay out of
 * JavaScript and there is nothing to configure for CORS.
 */
async function forward(request: Request, context: RouteContext): Promise<Response> {
  const { path } = await context.params;
  const url = new URL(request.url);
  // Callers pass the API path verbatim (e.g. /v1/documents); no prefix is added here.
  const target = apiUrl(`/${path.join('/')}${url.search}`);

  // Same reason as in apiServer: the API speaks the reader's language.
  const locale = readCookie(request, LOCALE_COOKIE) === 'en' ? 'en' : 'sq';
  const headers: Record<string, string> = { accept: 'application/json', 'x-locale': locale };
  const contentType = request.headers.get('content-type');
  if (contentType) headers['content-type'] = contentType;
  const idempotencyKey = request.headers.get('idempotency-key');
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;

  const method = request.method.toUpperCase();
  const body = method === 'GET' || method === 'HEAD' ? undefined : await request.arrayBuffer();

  const send = async (token: string | undefined) =>
    fetch(target, {
      method,
      headers: { ...headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body,
      cache: 'no-store',
      redirect: 'follow',
    }).catch(() => null);

  let token = readCookie(request, ACCESS_COOKIE);
  let response = await send(token);
  let rotated: { accessToken: string; refreshToken: string; expiresIn: number } | null = null;

  if (response && response.status === 401) {
    rotated = await refresh(request);
    if (rotated) {
      token = rotated.accessToken;
      response = await send(token);
    }
  }

  if (!response) {
    return NextResponse.json({ code: 'UPSTREAM_UNAVAILABLE' }, { status: 502 });
  }

  const payload = await response.arrayBuffer();
  const out = new NextResponse(payload, {
    status: response.status,
    headers: {
      'content-type': response.headers.get('content-type') ?? 'application/json',
      'cache-control': 'no-store',
    },
  });

  if (rotated) {
    out.cookies.set(ACCESS_COOKIE, rotated.accessToken, cookieOptions(Math.max(60, rotated.expiresIn || 900), requestIsSecure(request)));
    out.cookies.set(REFRESH_COOKIE, rotated.refreshToken, cookieOptions(60 * 60 * 24 * 7, requestIsSecure(request)));
  }

  return out;
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const PUT = forward;
export const DELETE = forward;
