/**
 * Money helpers. All persisted amounts are numeric(18,2) in PostgreSQL and are
 * handled as JS numbers rounded at every documented boundary (half-up, 2 dp).
 * Rates are decimal fractions: 18% is 0.18.
 */

export function round2(value: number): number {
  if (!Number.isFinite(value)) throw new Error('Non-finite amount in monetary calculation');
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  return (sign * Math.round((abs + Number.EPSILON) * 100)) / 100;
}

export function round6(value: number): number {
  return Math.round((value + Number.EPSILON) * 1e6) / 1e6;
}

export function sum(values: readonly number[]): number {
  return round2(values.reduce((acc, v) => acc + v, 0));
}

/** Proportional allocation that always sums exactly to `total`. */
export function allocate(total: number, weights: readonly number[]): number[] {
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / weightSum);
  const rounded = raw.map(round2);
  const drift = round2(total - rounded.reduce((a, b) => a + b, 0));
  if (drift !== 0 && rounded.length > 0) rounded[0] = round2(rounded[0] + drift);
  return rounded;
}

/** Parse a value coming from PostgreSQL numeric (string) or JSON. */
export function toAmount(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value));
  return Number.isFinite(n) ? round2(n) : 0;
}

/** Rates keep 6 decimals (0.002 must not be rounded to 0). */
export function toRate(value: unknown): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : Number.parseFloat(String(value));
  return Number.isFinite(n) ? round6(n) : 0;
}

export function formatMoney(value: number, locale: 'sq' | 'en' = 'en'): string {
  const formatted = Math.abs(round2(value)).toLocaleString(locale === 'sq' ? 'de-DE' : 'en-GB', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${value < 0 ? '-' : ''}€${formatted}`;
}
