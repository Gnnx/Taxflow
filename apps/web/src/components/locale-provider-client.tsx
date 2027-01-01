'use client';

import { LocaleProvider } from '@/components/locale';
import type { Locale } from '@/lib/dict';

/**
 * Locale context for standalone screens (the first-sign-in password form) that
 * live outside the app shell. Switching language there would only reload the
 * same page, so the setter is a no-op.
 */
export function LocaleProviderClient({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return (
    <LocaleProvider locale={locale} setLocale={() => undefined}>
      {children}
    </LocaleProvider>
  );
}
