import { NextResponse } from 'next/server';
import { apiUrl } from '@/lib/server';
import { APP_VERSION } from '@/lib/version';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The health check a host's load balancer calls, at the same path the API uses.
 *
 * A deployment is one public URL in front of two processes, and the platform a
 * button on "does this URL serve?" should not have to know that. 200 means the
 * web app answered *and* the API behind it is healthy; 503 means the app is up
 * but its own dependency is not, which is exactly when a restart helps.
 */
export async function GET() {
  const response = await fetch(apiUrl('/health'), { cache: 'no-store' }).catch(() => null);
  const api = response?.ok ? await response.json().catch(() => null) : null;
  return NextResponse.json(
    { ok: Boolean(api), version: APP_VERSION, api: api ?? { status: response?.status ?? 'unreachable' } },
    { status: api ? 200 : 503 },
  );
}
