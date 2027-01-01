import { cookies } from 'next/headers';
import type { Locale } from './dict';

export const API_URL = process.env.API_URL ?? 'http://127.0.0.1:4000';
export const ACCESS_COOKIE = 'tf_at';
export const REFRESH_COOKIE = 'tf_rt';
export const LOCALE_COOKIE = 'tf_locale';

export function apiUrl(path: string): string {
  return `${API_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * Server-side call to the core API with the caller's access token.
 * Never used by the browser: tokens stay in httpOnly cookies.
 */
export async function apiServer<T>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T | null }> {
  const jar = await cookies();
  const token = jar.get(ACCESS_COOKIE)?.value;
  // The interface language is a cookie, so it has to travel with every server-side
  // call: the API phrases its own text (assistant answers, notifications, risk
  // explanations) and must speak the language the person is reading.
  const locale = jar.get(LOCALE_COOKIE)?.value === 'en' ? 'en' : 'sq';
  try {
    const response = await fetch(apiUrl(path), {
      ...init,
      headers: {
        'content-type': 'application/json',
        'x-locale': locale,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
      cache: 'no-store',
    });
    const text = await response.text();
    let data: T | null = null;
    if (text) {
      try {
        data = JSON.parse(text) as T;
      } catch {
        data = null;
      }
    }
    return { status: response.status, data };
  } catch {
    return { status: 0, data: null };
  }
}

export async function currentLocale(): Promise<Locale> {
  const jar = await cookies();
  const value = jar.get(LOCALE_COOKIE)?.value;
  return value === 'en' ? 'en' : 'sq';
}

export interface LoginTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/**
 * Was this request served over HTTPS?
 *
 * The app itself always speaks plain HTTP: HTTPS is terminated by the host's
 * proxy, which reports the original scheme in `x-forwarded-proto`. Falling back
 * to NODE_ENV (as this did) marked the cookies `Secure` on every production
 * boot, and a browser silently *drops* a Secure cookie that arrives over
 * `http://` — so the sign-in answered 200 and the very next page was signed
 * out again. `COOKIE_SECURE=true|false` overrides when a host hides the header.
 */
export function requestIsSecure(request: Request): boolean {
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const explicit = (process.env.COOKIE_SECURE ?? '').trim().toLowerCase();
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  if (forwarded) return forwarded === 'https';
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function cookieOptions(maxAge: number, secure: boolean) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge,
  };
}
