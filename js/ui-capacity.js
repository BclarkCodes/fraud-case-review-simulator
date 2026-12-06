// Capacity-simulator output: summary stats, a mode comparison table, and an
// accessible SVG chart of cumulative fraud prevented over the shift.

import { MODES, compareModes, riskOf } from './scoring.js';
import { duration, esc, money, pct } from './util.js';

const LINE_CLASS = { fifo: 'l1', risk: 'l2', expectedLoss: 'l3', smart: 'l4' };
const DASH_CLASS = { fifo: '', risk: 'd2', expectedLoss: 'd3', smart: '' };

function chart(results) {
  const W = 640, H = 270, m = { l: 58, r: 14, t: 14, b: 38 };
  const shiftMin = results[0].shiftMin;
  const maxY = Math.max(results[0].totalFraudUsd, 1);
  const x = (t) => m.l + (t / shiftMin) * (W - m.l - m.r);
  const y = (v) => H - m.b - (v / maxY) * (H - m.t - m.b);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * maxY);
  const xTicks = Array.from({ length: 5 }, (_, i) => (i / 4) * shiftMin);
  const grid = yTicks.map((v) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}"/><text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${money(Math.round(v / 100) * 100)}</text>`).join('');
  const xs = xTicks.map((t) => `<text x="${x(t)}" y="${H - m.b + 16}" text-anchor="middle">${duration(t)}</text>`).join('');
  const lines = results
    .map((r) => {
      const d = r.curve.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.prevented).toFixed(1)}`).join('');
      return `<path class="line ${LINE_CLASS[r.mode]} ${DASH_CLASS[r.mode]}" d="${d}"/>`;
    })
    .join('');
  const legend = results.map((r) => `<span><span class="sw ${LINE_CLASS[r.mode]}"></span>${esc(MODES[r.mode].label)}</span>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Line chart of cumulative fraud dollars prevented over the shift for each work order. The comparison table below has the same numbers.">
      ${grid}${xs}
      <line class="axis" x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}"/><line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}"/>
      ${lines}
      <text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle">Time into shift</text>
    </svg><div class="legend">${legend}</div>`;
}

export function renderCapacity(cases, { casesPerHour, hours, accuracy, mode }) {
  const results = compareModes(cases, { casesPerHour, hours, accuracy });
  const cur = results.find((r) => r.mode === mode);
  const bestPrevented = Math.max(...results.map((r) => r.preventedUsd));
  const fraudCount = cases.filter((c) => c.truth === 'fraud').length;
  const missedFraud = [...cur.expired, ...cur.notReached].filter((c) => c.truth === 'fraud').sort((a, b) => b.amount - a.amount);
  const lostTotal = missedFraud.reduce((s, c) => s + c.amount, 0);
  const rows = results
    .map((r) => `<tr class="${r.preventedUsd === bestPrevented ? 'best' : ''}">
      <td>${esc(MODES[r.mode].label)}${r.mode === mode ? ' <span class="kv">(selected)</span>' : ''}<br><span class="kv">${esc(MODES[r.mode].blurb)}</span></td>
      <td class="num">${r.worked.length}</td><td class="num">${r.expired.length}</td>
      <td class="num">${money(r.preventedUsd)}</td><td class="num">${pct(r.preventedPct)}</td>
      <td class="num">${money(r.missedUsd)}</td><td class="num">${money(r.fpCostUsd)}</td></tr>`)
    .join('');
  return `
    <div class="stats">
      <div class="stat"><div class="label">Cases worked</div><div class="value">${cur.worked.length}<span class="kv"> of ${cases.length}</span></div><div class="note">${casesPerHour}/h × ${hours} h = ${Math.floor(casesPerHour * hours)} slots</div></div>
      <div class="stat good"><div class="label">Fraud prevented</div><div class="value">${money(cur.preventedUsd)}</div><div class="note">${pct(cur.preventedPct)} of ${money(cur.totalFraudUsd)} (${fraudCount} fraud cases)</div></div>
      <div class="stat bad"><div class="label">Fraud missed</div><div class="value">${money(cur.missedUsd)}</div><div class="note">${missedFraud.length} fraud cases never worked, ${money(lostTotal)}</div></div>
      <div class="stat"><div class="label">Holds that expired</div><div class="value">${cur.expired.length}</div><div class="note">auto-released before the analyst arrived</div></div>
      <div class="stat"><div class="label">Friction from mistakes</div><div class="value">${money(cur.fpCostUsd)}</div><div class="note">good customers declined at ${100 - Math.round(accuracy * 100)}% error rate</div></div>
    </div>
    <div class="panel"><h2>Fraud prevented over the shift</h2>${chart(results)}</div>
    <div class="panel"><h2>Same shift, four work orders</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Work order</th><th class="num">Worked</th><th class="num">Expired</th><th class="num">Prevented</th><th class="num">% of fraud $</th><th class="num">Missed</th><th class="num">Friction</th></tr></thead>
        <tbody>${rows}</tbody></table></div>
      <p class="hint">Expected values for one analyst at ${Math.round(accuracy * 100)}% accuracy. The best row is highlighted. Differences between the three score-based orders are small on this data set; the gap to first-in-first-out is the lesson.</p>
    </div>
    <div class="panel"><h2>Fraud that slipped through (${esc(MODES[mode].label)})</h2>
      ${missedFraud.length
        ? `<ul class="missed-list">${missedFraud.map((c) => `<li>${esc(c.id)} · ${money(c.amount)} · risk ${riskOf(c)}</li>`).join('')}</ul>`
        : '<p>None: every fraud case in this queue was reached before its hold expired.</p>'}
    </div>`;
}
