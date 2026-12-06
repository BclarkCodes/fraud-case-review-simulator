// Rendering for the queue list and the case detail. Functions take plain data
// and return HTML strings; every dynamic value goes through esc().

import { RULES, geoSummary, riskBand, riskOf, scoreDecision } from './scoring.js';
import { duration, esc, money, tenure } from './util.js';

const ACTION_LABEL = { approve: 'Approved', decline: 'Declined', escalate: 'Escalated' };

export function renderQueueList(order, session, selectedId) {
  return order
    .map((c, i) => {
      const d = session.decisions[c.id];
      const risk = riskOf(c);
      return `<li><button class="q-item${d ? ' done' : ''}" type="button" data-case="${esc(c.id)}"${c.id === selectedId ? ' aria-current="true"' : ''}>
        <span class="rank">${i + 1}</span>
        <span><span class="id">${esc(c.id)}</span> <span class="badge ${riskBand(risk)}" title="Risk score ${risk} (${riskBand(risk)})">${risk}</span></span>
        <span class="q-status">${d ? esc(d.action) : 'open'}</span>
        <span class="meta">${money(c.amount)} · ${esc(c.merchant.name)} · ${duration(c.expiresInMin)} left</span>
      </button></li>`;
    })
    .join('');
}

function geoCard(c) {
  const rows = geoSummary(c.geo)
    .map((g) => `<tr>
      <td>${esc(g.role)}</td>
      <td>${esc(g.name)}<br><span class="kv">${esc(g.note)}</span></td>
      <td class="num">${g.role === 'Billing' ? '—' : `${g.km.toLocaleString('en-US')} km`}${g.flagged ? '<br><span class="flag">⚠ mismatch</span>' : ''}</td>
    </tr>`)
    .join('');
  return `<section class="card"><h3>Geo summary</h3>
    <table><thead><tr><th>Source</th><th>Location</th><th class="num">From billing</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function rulesCard(c) {
  const items = c.rules
    .map((id) => `<li><span class="pts">+${RULES[id].points}</span><strong>${esc(RULES[id].label)}</strong><span class="desc">${esc(RULES[id].desc)}</span></li>`)
    .join('');
  return `<section class="card"><h3>Rules fired (${c.rules.length})</h3>
    <ul class="rules">${items}</ul>
    <p class="formula">Combined: 1 − Π(1 − points/100) = <strong>${riskOf(c)}</strong>. Signals add up but never pass 100.</p></section>`;
}

function contextCard(c) {
  return `<section class="card"><h3>Context an analyst would check</h3>
    <ul class="context">${c.context.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>`;
}

function timelineCard(c) {
  const items = c.timeline
    .map((e) => `<li class="${e.flag ? 'flagged' : ''}"><span class="when">${esc(e.when)}</span><span class="what">${esc(e.text)}${e.flag ? '<span class="sr-only"> (suspicious)</span>' : ''}</span></li>`)
    .join('');
  return `<section class="card"><h3>Customer timeline</h3><ol class="timeline">${items}</ol></section>`;
}

function feedbackBlock(c, decision) {
  const r = scoreDecision(c, decision.action);
  const money$ = [];
  if (r.prevented) money$.push(`fraud prevented: <strong>${money(r.prevented)}</strong>`);
  if (r.missed) money$.push(`fraud loss: <strong>${money(r.missed)}</strong>`);
  if (r.fpCost) money$.push(`customer friction cost: <strong>${money(r.fpCost)}</strong>`);
  if (r.escCost) money$.push(`escalation cost: <strong>${money(r.escCost)}</strong>`);
  const truth = c.truth === 'fraud' ? 'This was <strong>fraud</strong>' : 'This was a <strong>legitimate customer</strong>';
  const head = r.correct
    ? `✓ Matches the playbook (${esc(r.ideal)})`
    : `✗ The playbook call was <em>${esc(r.ideal)}</em>${c.ambiguous && r.outcome !== 'fraud-approved' && r.outcome !== 'legit-declined' ? ' (the data could not settle this one)' : ''}`;
  return `<section class="feedback ${r.correct ? 'good' : 'bad'}" role="status">
    <h3>${head}</h3>
    <p>${truth}${c.ambiguous ? ', but the signals were ambiguous, so contacting the customer was the right move' : ''}. ${money$.length ? `Result: ${money$.join(' · ')}.` : 'No money moved either way.'}</p>
    <p>${esc(c.explain)}</p></section>`;
}

export function renderDetail(c, decision, { instant, hasNext }) {
  const risk = riskOf(c);
  const band = riskBand(risk);
  const cust = c.customer;
  const locked = decision
    ? `<span class="locked">${ACTION_LABEL[decision.action]} · decision recorded</span>`
    : '';
  const disabled = decision ? ' disabled' : '';
  return `
    ${decision && instant ? feedbackBlock(c, decision) : ''}
    <section class="card case-head">
      <div>
        <h2>${esc(c.id)} <span class="kv">· ${esc(c.merchant.name)} <span class="kv">(${esc(c.merchant.category)})</span></span></h2>
        <p class="kv">Customer <b>${esc(cust.name)}</b> ${esc(cust.acct)} · account age <b>${tenure(cust.tenureDays)}</b> · typical order <b>${cust.avgTicket ? money(cust.avgTicket) : 'no history'}</b></p>
        <p class="kv">Arrived ${duration(c.arrivedMinAgo)} ago · hold auto-releases (order approved) in <b>${duration(c.expiresInMin)}</b></p>
      </div>
      <div class="big-amount" aria-label="Amount at stake">${money(c.amount)}</div>
      <div class="meter">
        <div class="meter-label"><span>Risk score</span><span><strong>${risk}</strong> / 100 · ${band}</span></div>
        <div class="bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${risk}" aria-label="Risk score ${risk} out of 100, ${band}"><div class="fill ${band}" style="width:${risk}%"></div></div>
      </div>
    </section>
    <div class="grid-2">${geoCard(c)}${rulesCard(c)}</div>
    <div class="grid-2">${timelineCard(c)}${contextCard(c)}</div>
    <div class="actions" role="group" aria-label="Decision">
      <button class="btn approve" type="button" data-action="approve"${disabled}>Approve <kbd>A</kbd></button>
      <button class="btn decline" type="button" data-action="decline"${disabled}>Decline <kbd>D</kbd></button>
      <button class="btn escalate" type="button" data-action="escalate"${disabled}>Escalate <kbd>E</kbd></button>
      ${locked}
      ${decision ? `<button class="btn" type="button" data-next="1"${hasNext ? '' : ' disabled'} id="next-btn">Next open case <kbd>N</kbd></button>` : ''}
      <span class="keys"><kbd>J</kbd>/<kbd>K</kbd> move through the queue</span>
    </div>`;
}

export function renderAllDone() {
  return `<section class="card"><h2>Queue cleared</h2>
    <p>Every case has a decision. Press <strong>Finish &amp; score</strong> to see how you did.</p></section>`;
}
