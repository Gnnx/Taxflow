/**
 * Date handling. Storage returns ISO strings (either `YYYY-MM-DD` or a full
 * timestamp), and callers may pass either form; this parses both deterministically
 * in UTC without relying on the host timezone.
 */
export function parseIsoDate(value: string | Date): Date {
  if (value instanceof Date) return new Date(value.getTime());
  const trimmed = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return new Date(`${trimmed}T00:00:00.000Z`);
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date: ${value}`);
  return parsed;
}

export function isoDate(value: string | Date): string {
  return parseIsoDate(value).toISOString().slice(0, 10);
}

export function daysBetween(from: string | Date, to: string | Date): number {
  const a = parseIsoDate(from).getTime();
  const b = parseIsoDate(to).getTime();
  return Math.round((b - a) / 86_400_000);
}

export function monthStartIso(year: number, month: number): string {
  return new Date(Date.UTC(year, month - 1, 1)).toISOString().slice(0, 10);
}

export function monthEndIso(year: number, month: number): string {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

export function formatDateFor(value: string | Date, locale: 'sq' | 'en'): string {
  const date = parseIsoDate(value);
  const day = String(date.getUTCDate()).padStart(2, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const year = date.getUTCFullYear();
  return locale === 'sq' ? `${day}.${month}.${year}` : `${day}/${month}/${year}`;
}
