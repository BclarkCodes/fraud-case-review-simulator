import test from 'node:test';
import assert from 'node:assert/strict';

import { CASES, buildCases } from '../js/data.js';
import { CITIES } from '../js/cities.js';
import {
  COSTS, GEO_THRESHOLD_KM, MODES, RULES, compareModes, expectedLoss, fpCostOf, geoSummary, haversineKm,
  idealAction, riskBand, riskScore, scoreDecision, simulateCapacity, sortQueue, summarizeSession, urgencyMultiplier,
} from '../js/scoring.js';
import { createSession, decide, nextUndecided, progress } from '../js/session.js';
import { median } from '../js/util.js';

const fake = (over = {}) => ({
  id: 'T-1', truth: 'fraud', ambiguous: false, amount: 100, rules: ['VELOCITY'], arrivedMinAgo: 10, expiresInMin: 300, ...over,
});

// ----------------------------------------------------------- risk score ----

test('riskScore: no rules scores 0, one rule scores its own points', () => {
  assert.equal(riskScore([]), 0);
  assert.equal(riskScore(['CARD_TEST']), RULES.CARD_TEST.points);
});

test('riskScore: noisy-OR combines signals, never exceeds 100, ignores order and duplicates', () => {
  assert.equal(riskScore(['NEW_DEVICE', 'GEO_MISMATCH']), Math.round(100 * (1 - 0.8 * 0.7))); // 44
  assert.equal(riskScore(['GEO_MISMATCH', 'NEW_DEVICE']), riskScore(['NEW_DEVICE', 'GEO_MISMATCH']));
  assert.equal(riskScore(['NEW_DEVICE', 'NEW_DEVICE']), riskScore(['NEW_DEVICE']));
  assert.ok(riskScore(Object.keys(RULES)) <= 100);
  assert.ok(riskScore(['NEW_DEVICE', 'GEO_MISMATCH']) > riskScore(['GEO_MISMATCH']));
});

test('riskScore: unknown rule id throws instead of silently scoring zero', () => {
  assert.throws(() => riskScore(['NOT_A_RULE']), /Unknown rule id/);
});

test('riskBand thresholds', () => {
  assert.deepEqual([riskBand(39), riskBand(40), riskBand(69), riskBand(70)], ['Low', 'Medium', 'Medium', 'High']);
});

// ------------------------------------------------------------------ geo ----

test('haversineKm: zero for same point, plausible for known city pairs', () => {
  assert.equal(haversineKm(CITIES.MEM, CITIES.MEM), 0);
  const memJan = haversineKm(CITIES.MEM, CITIES.JAN);
  assert.ok(memJan > 300 && memJan < 350, `Memphis–Jackson was ${memJan}`);
  const nycLon = haversineKm(CITIES.NYC, CITIES.LON);
  assert.ok(nycLon > 5500 && nycLon < 5650, `NYC–London was ${nycLon}`);
});

test('geoSummary flags locations beyond the threshold and skips missing shipping', () => {
  const rows = geoSummary({ billing: 'MEM', ip: 'LON', shipping: null, device: 'MEM', ipType: 'datacenter' });
  assert.deepEqual(rows.map((r) => r.role), ['Billing', 'IP address', 'Device']);
  assert.equal(rows.find((r) => r.role === 'IP address').flagged, true);
  assert.equal(rows.find((r) => r.role === 'Device').flagged, false);
  assert.equal(rows[0].km, 0);
  assert.throws(() => geoSummary({ billing: 'NOPE', ip: 'MEM' }), /Unknown billing city/);
});

// ------------------------------------------------------ prioritization ----

test('expectedLoss multiplies risk by amount; urgency rises as the deadline nears', () => {
  const c = fake({ amount: 1000, rules: ['CARD_TEST'] });
  assert.equal(expectedLoss(c), 550);
  assert.equal(urgencyMultiplier(fake({ expiresInMin: 480 })), 1);
  assert.equal(urgencyMultiplier(fake({ expiresInMin: 60 })), 1.5);
  assert.equal(urgencyMultiplier(fake({ expiresInMin: 0 })), 2);
});

test('sortQueue: each mode orders as documented and does not mutate its input', () => {
  const a = fake({ id: 'A', rules: ['CARD_TEST'], amount: 20, arrivedMinAgo: 5 }); // high risk, tiny $
  const b = fake({ id: 'B', rules: ['AMOUNT_ANOMALY'], amount: 2000, arrivedMinAgo: 50 }); // lower risk, big $
  const input = [a, b];
  assert.deepEqual(sortQueue(input, 'risk').map((c) => c.id), ['A', 'B']);
  assert.deepEqual(sortQueue(input, 'expectedLoss').map((c) => c.id), ['B', 'A']);
  assert.deepEqual(sortQueue(input, 'fifo').map((c) => c.id), ['B', 'A']); // B arrived first
  assert.deepEqual(input.map((c) => c.id), ['A', 'B']);
  assert.throws(() => sortQueue(input, 'bogus'), /Unknown queue mode/);
});

test('sortQueue smart mode lets a near-expiry case jump a slightly larger one', () => {
  const urgent = fake({ id: 'U', rules: ['CARD_TEST'], amount: 100, expiresInMin: 10 });
  const roomy = fake({ id: 'R', rules: ['CARD_TEST'], amount: 120, expiresInMin: 400 });
  assert.deepEqual(sortQueue([roomy, urgent], 'expectedLoss').map((c) => c.id), ['R', 'U']);
  assert.deepEqual(sortQueue([roomy, urgent], 'smart').map((c) => c.id), ['U', 'R']);
});

// ------------------------------------------------------ decision scoring ----

test('idealAction: decline fraud, approve legit, escalate ambiguous', () => {
  assert.equal(idealAction(fake({ truth: 'fraud' })), 'decline');
  assert.equal(idealAction(fake({ truth: 'legit' })), 'approve');
  assert.equal(idealAction(fake({ truth: 'fraud', ambiguous: true })), 'escalate');
  assert.equal(idealAction(fake({ truth: 'legit', ambiguous: true })), 'escalate');
});

test('scoreDecision: all six outcomes carry the right dollars', () => {
  const fraud = fake({ truth: 'fraud', amount: 500 });
  const legit = fake({ truth: 'legit', amount: 500 });
  assert.deepEqual(scoreDecision(fraud, 'decline'), { ideal: 'decline', correct: true, outcome: 'fraud-declined', prevented: 500, missed: 0, fpCost: 0, escCost: 0 });
  assert.equal(scoreDecision(fraud, 'approve').missed, 500);
  assert.equal(scoreDecision(fraud, 'approve').correct, false);
  const esc = scoreDecision(fraud, 'escalate');
  assert.equal(esc.prevented, 500);
  assert.equal(esc.escCost, COSTS.ESCALATION);
  assert.equal(esc.correct, false); // over-escalating a clear case is not the playbook call
  const fp = scoreDecision(legit, 'decline');
  assert.equal(fp.fpCost, fpCostOf(500));
  assert.equal(fp.fpCost, COSTS.FP_FLAT + COSTS.FP_PCT * 500);
  assert.equal(scoreDecision(legit, 'approve').correct, true);
  assert.equal(scoreDecision(legit, 'escalate').outcome, 'legit-escalated');
});

test('scoreDecision: a lucky approve of an ambiguous legit case is still the wrong decision', () => {
  const c = fake({ truth: 'legit', ambiguous: true });
  const r = scoreDecision(c, 'approve');
  assert.equal(r.correct, false);
  assert.equal(r.fpCost + r.missed, 0); // no money lost, but not a correct call
});

test('scoreDecision rejects unknown actions', () => {
  assert.throws(() => scoreDecision(fake(), 'refund'), /Unknown action/);
});

// ----------------------------------------------------- session summary ----

test('summarizeSession: empty session counts every fraud dollar as missed', () => {
  const s = summarizeSession(CASES, {});
  assert.equal(s.reviewed, 0);
  assert.equal(s.unworked, CASES.length);
  assert.equal(s.accuracy, null);
  assert.equal(s.fpRate, null);
  assert.equal(s.medianSeconds, null);
  assert.equal(s.preventedUsd, 0);
  assert.equal(s.missedUsd, s.totalFraudUsd);
});

test('summarizeSession: a perfect run prevents all fraud with no friction', () => {
  const decisions = Object.fromEntries(CASES.map((c) => [c.id, { action: idealAction(c), ms: 20000 }]));
  const s = summarizeSession(CASES, decisions);
  assert.equal(s.accuracy, 1);
  assert.equal(s.missedUsd, 0);
  assert.equal(s.preventedUsd, s.totalFraudUsd);
  assert.equal(s.preventedPct, 1);
  assert.equal(s.fpRate, 0);
  assert.equal(s.medianSeconds, 20);
  assert.equal(s.casesPerHour, 180);
  assert.equal(s.overEscalations, 0);
});

test('summarizeSession: approve-everything and decline-everything fail in opposite ways', () => {
  const all = (action) => Object.fromEntries(CASES.map((c) => [c.id, { action, ms: 5000 }]));
  const approve = summarizeSession(CASES, all('approve'));
  assert.equal(approve.preventedUsd, 0);
  assert.equal(approve.fpRate, 0);
  assert.equal(approve.missedUsd, approve.totalFraudUsd);
  const decline = summarizeSession(CASES, all('decline'));
  assert.equal(decline.fpRate, 1);
  assert.equal(decline.fraudRecall, 1);
  assert.ok(decline.declinePrecision < 0.5);
  assert.ok(decline.fpCostUsd > 0);
});

test('summarizeSession: precision, recall and net value on a hand-built set', () => {
  const cases = [
    fake({ id: 'F1', truth: 'fraud', amount: 400 }),
    fake({ id: 'F2', truth: 'fraud', amount: 100 }),
    fake({ id: 'L1', truth: 'legit', amount: 50 }),
    fake({ id: 'L2', truth: 'legit', amount: 50 }),
  ];
  const s = summarizeSession(cases, {
    F1: { action: 'decline', ms: 10000 },
    F2: { action: 'approve', ms: 30000 },
    L1: { action: 'decline', ms: 20000 },
  }); // L2 unworked, legit: costs nothing
  assert.equal(s.declinePrecision, 0.5); // 1 of 2 declines was fraud
  assert.equal(s.fraudRecall, 0.5); // 1 of 2 reviewed fraud cases caught
  assert.equal(s.preventedUsd, 400);
  assert.equal(s.missedUsd, 100);
  assert.equal(s.fpRate, 1); // only one legit case reviewed, and it was declined
  assert.equal(s.unworked, 1);
  assert.equal(s.medianSeconds, 20);
  assert.equal(s.netValueUsd, 400 - fpCostOf(50));
});

// ------------------------------------------------------------ capacity ----

test('simulateCapacity: rejects invalid parameters', () => {
  const ok = { casesPerHour: 10, hours: 2, accuracy: 0.9, mode: 'smart' };
  assert.throws(() => simulateCapacity(CASES, { ...ok, casesPerHour: 0 }), RangeError);
  assert.throws(() => simulateCapacity(CASES, { ...ok, hours: -1 }), RangeError);
  assert.throws(() => simulateCapacity(CASES, { ...ok, accuracy: 1.2 }), RangeError);
  assert.throws(() => simulateCapacity(CASES, { ...ok, mode: 'nope' }), RangeError);
  assert.throws(() => simulateCapacity(CASES, { ...ok, casesPerHour: NaN }), RangeError);
});

test('simulateCapacity: every case is either worked, expired, or not reached', () => {
  const r = simulateCapacity(CASES, { casesPerHour: 10, hours: 3, accuracy: 0.9, mode: 'smart' });
  assert.equal(r.worked.length + r.expired.length + r.notReached.length, CASES.length);
  assert.equal(r.worked.length, 30); // 10/h * 3 h; expired cases cost no worker time
  assert.ok(r.worked.every((w) => w.finishedAt <= r.shiftMin + 1e-9));
});

test('simulateCapacity: a perfect analyst with unlimited time prevents every fraud dollar', () => {
  const r = simulateCapacity(CASES, { casesPerHour: 1000, hours: 8, accuracy: 1, mode: 'fifo' });
  assert.equal(r.expired.length, 0);
  assert.equal(r.preventedUsd, r.totalFraudUsd);
  assert.equal(r.fpCostUsd, 0);
});

test('simulateCapacity: an analyst at 50% accuracy gets half the benefit of a perfect one on the same shift', () => {
  const base = { casesPerHour: 1000, hours: 8, mode: 'fifo' };
  const perfect = simulateCapacity(CASES, { ...base, accuracy: 1 });
  const coin = simulateCapacity(CASES, { ...base, accuracy: 0.5 });
  assert.ok(Math.abs(coin.preventedUsd - perfect.preventedUsd / 2) < 1e-6);
  assert.ok(coin.fpCostUsd > 0);
});

test('simulateCapacity: more capacity never reduces fraud prevented', () => {
  let last = -1;
  for (const hours of [1, 2, 3, 4, 6, 8]) {
    const r = simulateCapacity(CASES, { casesPerHour: 10, hours, accuracy: 0.9, mode: 'smart' });
    assert.ok(r.preventedUsd >= last - 1e-9, `hours=${hours}`);
    last = r.preventedUsd;
  }
});

test('simulateCapacity: a hold that expires before the analyst arrives auto-releases and the fraud is missed', () => {
  // 6 cases/hour = 10 minutes per case. FIFO works the older, harmless case first;
  // by the time the analyst reaches the fraud case its 5-minute hold has run out.
  const harmless = fake({ id: 'H', truth: 'legit', rules: ['NEW_DEVICE'], amount: 50, arrivedMinAgo: 30 });
  const fraud = fake({ id: 'F', truth: 'fraud', rules: ['CARD_TEST'], amount: 900, arrivedMinAgo: 5, expiresInMin: 5 });
  const params = { casesPerHour: 6, hours: 1, accuracy: 1 };
  const fifo = simulateCapacity([harmless, fraud], { ...params, mode: 'fifo' });
  assert.deepEqual(fifo.expired.map((c) => c.id), ['F']);
  assert.equal(fifo.preventedUsd, 0);
  assert.equal(fifo.missedUsd, 900);
  // Working by risk reaches the fraud case first, inside its hold window.
  const risk = simulateCapacity([harmless, fraud], { ...params, mode: 'risk' });
  assert.equal(risk.expired.length, 0);
  assert.equal(risk.preventedUsd, 900);
});

test('simulateCapacity: curve is non-decreasing and ends at the shift length', () => {
  const r = simulateCapacity(CASES, { casesPerHour: 12, hours: 3, accuracy: 0.9, mode: 'expectedLoss' });
  for (let i = 1; i < r.curve.length; i += 1) {
    assert.ok(r.curve[i].t >= r.curve[i - 1].t);
    assert.ok(r.curve[i].prevented >= r.curve[i - 1].prevented);
  }
  assert.equal(r.curve.at(-1).t, 180);
});

test('triage beats first-in-first-out when capacity is limited', () => {
  const results = compareModes(CASES, { casesPerHour: 10, hours: 3, accuracy: 0.9 });
  assert.deepEqual(results.map((r) => r.mode), Object.keys(MODES));
  const fifo = results.find((r) => r.mode === 'fifo').preventedUsd;
  for (const r of results.filter((x) => x.mode !== 'fifo')) {
    assert.ok(r.preventedUsd > fifo * 1.2, `${r.mode} (${r.preventedUsd}) should clearly beat FIFO (${fifo})`);
  }
});

// -------------------------------------------------------------- session ----

test('session: decisions are final and validated', () => {
  const s = createSession(CASES);
  const id = CASES[0].id;
  assert.equal(decide(s, id, 'approve', 4200.4), true);
  assert.equal(decide(s, id, 'decline', 100), false);
  assert.equal(s.decisions[id].action, 'approve');
  assert.equal(s.decisions[id].ms, 4200);
  assert.throws(() => decide(s, 'C-0', 'approve', 1), /Unknown case/);
  assert.throws(() => decide(s, CASES[1].id, 'hold', 1), /Unknown action/);
  assert.equal(decide(s, CASES[2].id, 'approve', NaN), true);
  assert.equal(s.decisions[CASES[2].id].ms, 0);
  assert.deepEqual(progress(s), { done: 2, total: 60 });
});

test('session: nextUndecided skips decided cases, wraps, and returns null when done', () => {
  const s = createSession(CASES.slice(0, 3));
  const order = s.cases;
  decide(s, order[1].id, 'approve', 1);
  assert.equal(nextUndecided(s, order, order[0].id), order[2].id);
  assert.equal(nextUndecided(s, order, order[2].id), order[0].id);
  decide(s, order[0].id, 'approve', 1);
  decide(s, order[2].id, 'approve', 1);
  assert.equal(nextUndecided(s, order, order[0].id), null);
});

// ------------------------------------------------------------ data set ----

test('data: 60 unique, well-formed cases with a realistic fraud share', () => {
  assert.equal(CASES.length, 60);
  assert.equal(new Set(CASES.map((c) => c.id)).size, 60);
  const fraud = CASES.filter((c) => c.truth === 'fraud').length;
  assert.ok(fraud >= 20 && fraud <= 30, `fraud count ${fraud}`);
  for (const c of CASES) {
    assert.ok(c.amount > 0 && Number.isFinite(c.amount), c.id);
    assert.ok(c.expiresInMin >= 20 && c.arrivedMinAgo >= 3, c.id);
    assert.ok(c.timeline.length >= 3 && c.context.length >= 2 && c.explain.length > 40, c.id);
    assert.ok(c.rules.every((id) => RULES[id]), c.id);
    assert.equal(c.risk, riskScore(c.rules), c.id);
    assert.ok(CITIES[c.geo.billing] && CITIES[c.geo.ip] && CITIES[c.geo.device], c.id);
  }
});

test('data: geo and proxy rules agree with the geo data on every case', () => {
  for (const c of CASES) {
    const km = (k) => haversineKm(CITIES[c.geo.billing], CITIES[k]);
    assert.equal(c.rules.includes('GEO_MISMATCH'), km(c.geo.ip) > GEO_THRESHOLD_KM, c.id);
    assert.equal(c.rules.includes('SHIP_BILL_MISMATCH'), Boolean(c.geo.shipping) && km(c.geo.shipping) > GEO_THRESHOLD_KM, c.id);
    assert.equal(c.rules.includes('PROXY_IP'), c.geo.ipType === 'datacenter', c.id);
  }
});

test('data: ambiguous cases include both fraud and legit ground truth', () => {
  const amb = CASES.filter((c) => c.ambiguous);
  assert.equal(amb.length, 6);
  assert.equal(amb.filter((c) => c.truth === 'fraud').length, 3);
});

test('data: generation is deterministic for a seed and differs across seeds', () => {
  assert.deepEqual(buildCases(), buildCases());
  assert.notDeepEqual(buildCases(1).map((c) => c.amount), buildCases(2).map((c) => c.amount));
});

test('data: the risk score alone does not separate fraud from legit (that is the point of review)', () => {
  const maxLegit = Math.max(...CASES.filter((c) => c.truth === 'legit').map((c) => c.risk));
  const minFraud = Math.min(...CASES.filter((c) => c.truth === 'fraud').map((c) => c.risk));
  assert.ok(maxLegit >= minFraud, `legit max ${maxLegit} should reach fraud min ${minFraud}`);
});

test('median helper', () => {
  assert.equal(median([]), null);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});
