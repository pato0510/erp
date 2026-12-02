/* FR-H06 — the ONE parser for amounts read from import files (movement CSV/XLSX import and
   bank cartola import). Chilean format: "." groups thousands in blocks of three, "," is the
   decimal separator. Anything that does not fit is AMBIGUOUS and becomes a row error —
   never a silent truncation ("1.234.567" used to become 1.234; "1.5" used to become 15).

   Accepted (after trimming spaces, NBSP and a leading "$"):
     "1234567"       → 1234567
     "1.234.567"     → 1234567       (also "1.234" → 1234: a 3-digit group is thousands)
     "1.234.567,89"  → 1234567.89
     "1234567,89"    → 1234567.89
     "-1.000"        → -1000         (the caller decides whether negatives are allowed)
   Rejected as ambiguous: "1.5", "1.23", "1234567.89", "1,234,567", "1.2345", "12.34.567".
   A numeric spreadsheet cell (typeof number) is already typed: accepted as-is if finite. */

export type ChileanNumberResult =
  | { kind: 'empty' }
  | { kind: 'ok'; value: number }
  | { kind: 'invalid'; raw: string };

const INTEGER = /^\d+$/;
const DOT_THOUSANDS = /^\d{1,3}(?:\.\d{3})+$/;
const COMMA_DECIMAL = /^(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/;

export const CHILEAN_NUMBER_HINT = 'Usa el formato chileno: 1.234.567 o 1.234.567,89.';

export function parseChileanNumber(raw: unknown): ChileanNumberResult {
  if (raw === null || raw === undefined) return { kind: 'empty' };
  if (typeof raw === 'number') {
    return Number.isFinite(raw)
      ? { kind: 'ok', value: raw }
      : { kind: 'invalid', raw: String(raw) };
  }
  const original = raw.toString();
  const s = original.replace(/[\s\u00a0]/g, '').replace(/^(-?)\$/, '$1');
  if (!s) return { kind: 'empty' };

  const negative = s.startsWith('-');
  const body = negative ? s.slice(1) : s;
  const sign = negative ? -1 : 1;

  let normalized: string | null = null;
  if (INTEGER.test(body)) normalized = body;
  else if (DOT_THOUSANDS.test(body)) normalized = body.replace(/\./g, '');
  else if (COMMA_DECIMAL.test(body)) normalized = body.replace(/\./g, '').replace(',', '.');

  if (normalized === null) return { kind: 'invalid', raw: original.trim() };
  const value = Number(normalized);
  if (!Number.isFinite(value)) return { kind: 'invalid', raw: original.trim() };
  return { kind: 'ok', value: sign * value };
}
