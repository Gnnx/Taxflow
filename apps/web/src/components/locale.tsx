'use client';

import { createContext, useContext } from 'react';
import { dictionaries, type Dictionary, type Locale } from '@/lib/dict';

interface LocaleContextValue {
  locale: Locale;
  dict: Dictionary;
  setLocale: (locale: Locale) => void;
}

const fallback: LocaleContextValue = {
  locale: 'sq',
  dict: dictionaries.sq,
  setLocale: () => undefined,
};

const LocaleContext = createContext<LocaleContextValue>(fallback);

export function LocaleProvider({
  locale,
  setLocale,
  children,
}: {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  children: React.ReactNode;
}) {
  return <LocaleContext.Provider value={{ locale, dict: dictionaries[locale], setLocale }}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}
