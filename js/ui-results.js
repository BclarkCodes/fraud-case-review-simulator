// Results screen (scorecard + case-by-case review) and the Playbook page.

import { riskOf } from './scoring.js';
import { esc, money, pct } from './util.js';

const card = (label, value, note, tone = '') =>
  `<div class="stat ${tone}"><div class="label">${esc(label)}</div><div class="value">${value}</div><div class="note">${note}</div></div>`;

const act = (a) => (a ? `<span class="pill-act ${esc(a)}">${esc(a)}</span>` : '<span class="kv">not worked</span>');

export function renderResults(s) {
  if (s.reviewed === 0) {
    return `<div class="panel"><h2 id="results-title">Nothing to score yet</h2>
      <p>Work a few cases in the queue, then come back. Cases you never open auto-release when their hold expires, so unworked fraud counts as missed.</p>
      <button class="btn primary" data-go="queue" type="button">Back to the queue</button></div>`;
  }
  const speed = s.medianSeconds == null ? '—' : `${s.medianSeconds.toFixed(0)} s`;
  const stats = [
    card('Accuracy', pct(s.accuracy), `${s.correct} of ${s.reviewed} matched the playbook`),
    card('Fraud loss prevented', money(s.preventedUsd), `${pct(s.preventedPct)} of ${money(s.totalFraudUsd)} fraud in the queue`, 'good'),
    card('Fraud missed', money(s.missedUsd), s.unworked ? `${money(s.missedUnworkedUsd)} of it in ${s.unworked} unworked cases` : 'all cases worked', s.missedUsd ? 'bad' : ''),
    card('False-positive rate', pct(s.fpRate), `${s.legitDeclined} of ${s.legitReviewed} good customers declined`),
    card('Decline precision', pct(s.declinePrecision), `${s.declinedFraud} of ${s.declines} declines were fraud`),
    card('Fraud recall', pct(s.fraudRecall), `${s.fraudCaught} of ${s.fraudReviewed} reviewed fraud cases stopped`),
    card('Median decision time', speed, s.casesPerHour ? `≈ ${s.casesPerHour.toFixed(0)} cases / hour pace` : ''),
    card('Net value vs. no review', money(s.netValueUsd), `${money(s.fpCostUsd)} friction + ${money(s.escCostUsd)} escalations (${s.escalations} escalated, ${s.overEscalations} unnecessary)`, s.netValueUsd >= 0 ? 'good' : 'bad'),
  ].join('');

  const rows = s.rows
    .filter((r) => r.decision)
    .map((r) => {
      const { case: c, decision: d, result } = r;
      const dollars = result.prevented ? `+${money(result.prevented)}` : result.missed ? `−${money(result.missed)}` : result.fpCost ? `−${money(result.fpCost)} friction` : '—';
      return `<tr>
        <td>${esc(c.id)}</td><td class="num">${riskOf(c)}</td><td class="num">${money(c.amount)}</td>
        <td>${act(d.action)}</td><td>${act(result.ideal)}</td>
        <td>${c.truth === 'fraud' ? 'Fraud' : 'Legit'}${c.ambiguous ? ' (ambiguous)' : ''}</td>
        <td class="num">${(d.ms / 1000).toFixed(0)} s</td><td class="num">${dollars}</td>
        <td>${result.correct ? '<span class="ok">✓</span>' : '<span class="flag">✗</span>'}</td></tr>
        ${result.correct ? '' : `<tr><td></td><td colspan="8" class="kv">${esc(c.explain)}</td></tr>`}`;
    })
    .join('');

  return `
    <div class="panel"><h2 id="results-title">Your scorecard</h2>
      ${s.unworked ? `<div class="banner info">${s.unworked} case${s.unworked === 1 ? '' : 's'} still open. Their holds auto-release, so any fraud among them counts as missed. <button class="btn" data-go="queue" type="button">Keep reviewing</button></div>` : ''}
      <div class="stats">${stats}</div>
      <p class="hint">Accuracy follows the playbook (the right call given what was knowable). Dollars follow ground truth (what actually happened). A lucky approve is still a wrong decision.</p>
      <p><button class="btn primary" data-go="restart" type="button">Restart with a fresh queue</button>
         <button class="btn" data-go="capacity" type="button">See what pace would do to the queue</button></p>
    </div>
    <div class="panel"><h2>Every decision</h2>
      <div class="table-wrap"><table>
        <thead><tr><th>Case</th><th class="num">Risk</th><th class="num">Amount</th><th>You</th><th>Playbook</th><th>Truth</th><th class="num">Time</th><th class="num">Result</th><th><span class="sr-only">Correct</span></th></tr></thead>
        <tbody>${rows}</tbody></table></div>
    </div>`;
}

export const PLAYBOOK_HTML = `
  <h2>Review playbook</h2>
  <p class="lede">Written guidelines like these are what analysts follow so that two people make the same call on the same case. Use them on every case in the queue.</p>

  <h3>Approve when</h3>
  <ul>
    <li>The unusual signal has a documented, innocent explanation in the timeline or context: a trip with a flight booked weeks ago, a repeat annual purchase, a known sale event.</li>
    <li>The device, IP history, and ship-to address are consistent with the customer’s past behavior.</li>
    <li>A single weak signal fires (new device, geo mismatch, odd hour) and nothing else supports it.</li>
  </ul>

  <h3>Decline when</h3>
  <ul>
    <li>Several independent signals line up into a known attack story: account takeover (reset → new device → new email → new ship-to → big order), card testing (burst of micro-authorizations and CVV failures), or a fresh account cashing out in gift cards.</li>
    <li>A device fingerprint is shared across many new accounts. That is a ring, so link and block the cluster, not just the one order.</li>
    <li>There is no plausible innocent explanation after reading the timeline.</li>
  </ul>

  <h3>Escalate when</h3>
  <ul>
    <li>The data can be read two ways and only the customer can settle it (new phone vs. SIM swap, traveler with a VPN vs. a stolen card, a customer being coached by a scammer).</li>
    <li>Strong behavior signals appear on a device and IP that look completely normal. Suspect authorized-push or scam cases.</li>
    <li>The amount is large and a callback is cheap compared to the loss.</li>
    <li>Do <em>not</em> escalate to avoid deciding. Every escalation costs senior time, and over-escalating is scored.</li>
  </ul>

  <h3>How to read the score</h3>
  <ul>
    <li>The risk score is a <em>triage</em> number, not a verdict: signals are combined with a noisy-OR so each extra signal raises it but it never passes 100.</li>
    <li>High-scoring cases can be legitimate and low-scoring ones can be fraud. Your job is to read the story behind the number.</li>
    <li>Work order matters because holds expire. Open the <strong>Capacity</strong> tab to see how much fraud a part-time shift can reach.</li>
  </ul>

  <h3>Shortcuts</h3>
  <ul>
    <li><kbd>A</kbd> approve · <kbd>D</kbd> decline · <kbd>E</kbd> escalate · <kbd>N</kbd> or <kbd>Enter</kbd> next open case · <kbd>J</kbd>/<kbd>K</kbd> move down/up the queue.</li>
  </ul>`;
