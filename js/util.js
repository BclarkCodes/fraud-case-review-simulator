// Small, dependency-free helpers shared by the scoring module and the UI.

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape text for safe insertion into HTML. All UI strings go through this. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

export const money = (n, digits = 0) =>
  Number(n).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

/** Format a 0..1 ratio as a percentage; null/undefined renders as an em dash. */
export const pct = (ratio, digits = 0) => (ratio == null ? '—' : `${(ratio * 100).toFixed(digits)}%`);

export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Median of a numeric array; null for an empty array. */
export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** "95 min" -> "1 h 35 min". */
export function duration(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** Account age in days -> "4 days", "7 months", "3.5 yrs". */
export function tenure(days) {
  if (days < 30) return `${days} day${days === 1 ? '' : 's'}`;
  if (days < 730) return `${Math.round(days / 30)} months`;
  return `${(days / 365).toFixed(1)} yrs`;
}
