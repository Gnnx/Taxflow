/**
 * Grounding check for assistant answers.
 *
 * The assistant may only state figures that came out of a tool call — either
 * directly, or as the difference between two of them (the phrasing always shows
 * both operands, e.g. "€1,783.95 versus €2,043.17, a change of €259.22"). Every
 * other number is reported and the answer is suppressed or down-weighted.
 *
 * Years, dates, day counts, article numbers and percentages are structural and
 * are ignored: suppressing an answer because it says "20 December 2026" would
 * make the assistant useless without making it safer.
 */
export function collectNumbers(value: unknown, acc = new Set<string>()): Set<string> {
  if (value === null || value === undefined) return acc;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) {
      acc.add(String(value));
      acc.add(value.toFixed(2));
    }
    return acc;
  }
  if (typeof value === 'string') {
    const matches = value.match(/-?\d+(?:[.,]\d+)?/g) ?? [];
    for (const match of matches) acc.add(match.replace(',', '.'));
    return acc;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectNumbers(item, acc);
    return acc;
  }
  if (typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) collectNumbers(item, acc);
  }
  return acc;
}

/**
 * Reconciles thousands separators: `5.599,83`, `4,629.12` and `1240` all become
 * plain decimal strings that can be compared with the tool results.
 */
export function normalizeNumericToken(raw: string): string {
  let token = raw.trim().replace(/[.,]+$/, '');
  const lastComma = token.lastIndexOf(',');
  const lastDot = token.lastIndexOf('.');
  if (lastComma >= 0 && lastDot >= 0) {
    // Whichever separator comes last is the decimal mark; the other groups thousands.
    token = lastComma > lastDot ? token.replace(/\./g, '').replace(',', '.') : token.replace(/,/g, '');
  } else if (lastComma >= 0) {
    token = /^\d{1,3}(,\d{3})+$/.test(token) ? token.replace(/,/g, '') : token.replace(',', '.');
  } else if (lastDot >= 0) {
    token = /^\d{1,3}(\.\d{3})+$/.test(token) ? token.replace(/\./g, '') : token;
  }
  return token;
}

/** Money values that are arithmetically determined by two tool figures. */
function derivableValues(allowed: Set<string>): Set<string> {
  const numbers = [...allowed]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value))
    .slice(0, 200);
  const derivable = new Set<string>();
  for (let i = 0; i < numbers.length; i += 1) {
    for (let j = i + 1; j < numbers.length; j += 1) {
      const difference = Math.abs(numbers[i] - numbers[j]);
      if (difference === 0) continue;
      derivable.add(difference.toFixed(2));
      derivable.add(String(Math.round(difference * 100) / 100));
    }
  }
  return derivable;
}

/** Returns the numbers in `answer` that are not backed by `allowed`. */
export function ungroundedNumbers(answer: string, allowed: Set<string>, options: { allowDerived?: boolean } = {}): string[] {
  const allowDerived = options.allowDerived ?? true;
  const derivable = allowDerived ? derivableValues(allowed) : new Set<string>();
  const numbers = answer.match(/-?\d[\d.,]*/g) ?? [];
  const ungrounded: string[] = [];

  for (const raw of numbers) {
    // Dates (31.10.2026, 2026-10-31) are structural, never amounts.
    if (/^\d{1,4}[.,]\d{1,2}[.,]\d{2,4}$/.test(raw.replace(/[.,]$/, ''))) continue;

    const normalized = normalizeNumericToken(raw);
    const asFloat = Number.parseFloat(normalized);
    if (!Number.isFinite(asFloat)) continue;

    if (Number.isInteger(asFloat) && asFloat >= 1900 && asFloat <= 2100) continue;
    if (Number.isInteger(asFloat) && asFloat <= 31) {
      if (!allowed.has(normalized) && !allowed.has(raw) && !allowed.has(`${asFloat}.00`)) continue;
    }

    const magnitude = Math.abs(asFloat);
    const candidates = [
      normalized,
      raw,
      asFloat.toFixed(2),
      asFloat.toFixed(0),
      String(asFloat),
      magnitude.toFixed(2),
      String(magnitude),
    ];
    if (candidates.some((candidate) => allowed.has(candidate) || derivable.has(candidate))) continue;
    ungrounded.push(raw);
  }

  return ungrounded;
}
