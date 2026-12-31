import type { Locale } from './dict';

const money = (value: number, locale: Locale) =>
  new Intl.NumberFormat(locale === 'sq' ? 'de-DE' : 'en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(value));

export function formatMoney(value: number | string | null | undefined, locale: Locale = 'sq', signed = false): string {
  const number = typeof value === 'string' ? Number.parseFloat(value) : (value ?? 0);
  if (!Number.isFinite(number)) return '—';
  const sign = number < 0 ? '−' : signed && number > 0 ? '+' : '';
  return `${sign}€${money(number, locale)}`;
}

export function formatNumber(value: number | string | null | undefined, locale: Locale = 'sq'): string {
  const number = typeof value === 'string' ? Number.parseFloat(value) : (value ?? 0);
  if (!Number.isFinite(number)) return '—';
  return new Intl.NumberFormat(locale === 'sq' ? 'de-DE' : 'en-GB').format(number);
}

export function formatPercent(ratio: number | null | undefined, locale: Locale = 'sq'): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return '—';
  return `${new Intl.NumberFormat(locale === 'sq' ? 'de-DE' : 'en-GB', {
    maximumFractionDigits: 2,
  }).format(ratio * 100)}%`;
}

const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(value: string | null | undefined, locale: Locale = 'sq'): string {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return '—';
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = date.getUTCFullYear();
  return locale === 'sq' ? `${day}.${month}.${year}` : `${Number(day)} ${EN_MONTHS[date.getUTCMonth()]} ${year}`;
}

export function formatDateTime(value: string | null | undefined, locale: Locale = 'sq'): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${formatDate(value, locale)} · ${time}`;
}

export function formatPeriod(start: string, end: string, locale: Locale = 'sq'): string {
  const s = formatDate(start, locale);
  const e = formatDate(end, locale);
  return `${s} – ${e}`;
}

export function monthName(month: number, locale: Locale = 'sq'): string {
  return locale === 'sq'
    ? ['Janar', 'Shkurt', 'Mars', 'Prill', 'Maj', 'Qershor', 'Korrik', 'Gusht', 'Shtator', 'Tetor', 'Nëntor', 'Dhjetor'][month - 1] ?? ''
    : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][month - 1] ?? '';
}

export function daysUntil(dateString: string): number {
  const target = new Date(`${dateString.slice(0, 10)}T00:00:00Z`).getTime();
  const today = new Date();
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((target - start) / 86_400_000);
}

const TAX_LABELS: Record<string, { sq: string; en: string }> = {
  VAT: { sq: 'TVSH', en: 'VAT' },
  CIT: { sq: 'Tatimi i korporatave', en: 'Corporate income tax' },
  PIT: { sq: 'Tatimi mbi të ardhurat', en: 'Income tax' },
  PAYROLL: { sq: 'Pagat', en: 'Payroll' },
  PROPERTY: { sq: 'Prona', en: 'Property' },
  GENERAL: { sq: 'Të përgjithshme', en: 'General' },
};

export function taxLabel(type: string | null | undefined, locale: Locale = 'sq'): string {
  const entry = TAX_LABELS[String(type ?? '').toUpperCase()];
  return entry ? entry[locale] : String(type ?? '—');
}

export function tierFor(confidence: number): 'low' | 'medium' | 'high' {
  if (confidence >= 0.9) return 'high';
  if (confidence >= 0.75) return 'medium';
  return 'low';
}
