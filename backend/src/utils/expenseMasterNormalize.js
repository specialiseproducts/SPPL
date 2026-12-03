/**
 * Expense master dropdown normalization.
 * Comparison key: trim → lowercase → remove all whitespace.
 * Display value: trimmed, collapsed spaces, title-cased words (with acronym allowlist).
 */

/** Keep known acronyms uppercase (MMT, UBER, IRCTC, etc.). */
const SERVICE_PROVIDER_ACRONYMS = new Set([
  'MMT',
  'UBER',
  'IRCTC',
  'OLA',
  'AWS',
  'GST',
  'GSTIN',
  'PNR',
  'AI',
]);

export function normalizeDropdownValue(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '');
}

/** Human-readable canonical display (never the normalized key). */
export function canonicalizeDisplayValue(value) {
  const collapsed = String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!collapsed) return '';
  return collapsed.replace(/\S+/g, (word) => {
    const upper = word.toUpperCase();
    if (SERVICE_PROVIDER_ACRONYMS.has(upper)) return upper;
    const lower = word.toLowerCase();
    return lower.charAt(0).toUpperCase() + lower.slice(1);
  });
}
