// Pure scoring / prioritization / simulation logic. No DOM access, so every
// function here is unit-tested under Node (see tests/scoring.test.js).

import { CITIES } from './cities.js';
import { clamp, median } from './util.js';

/** Billing-vs-other location distance (km) that counts as a geo mismatch. */
export const GEO_THRESHOLD_KM = 500;

/** A hold auto-releases (the order is approved) when its timer runs out. */
export const URGENCY_WINDOW_MIN = 120;

export const ACTIONS = ['approve', 'decline', 'escalate'];

/**
 * Rule catalogue. `points` is the standalone strength of the signal on a 0-100
 * scale; riskScore() combines the signals that fired. Weights are judgment
 * calls an analyst would tune from labeled history (see INTERVIEW_GUIDE.md).
 */
export const RULES = {
  CARD_TEST: { label: 'Card-testing pattern', points: 55, desc: 'Burst of micro-authorizations (often with CVV failures) in minutes.' },
  SHARED_DEVICE: { label: 'Device shared across accounts', points: 35, desc: 'Same device fingerprint seen on 3+ other accounts.' },
  VELOCITY: { label: 'Velocity spike', points: 35, desc: 'Transaction count far above the customer’s 30-day baseline.' },
  GEO_MISMATCH: { label: 'IP far from billing address', points: 30, desc: `IP geolocation is more than ${GEO_THRESHOLD_KM} km from the billing address.` },
  ACCT_CHANGE: { label: 'Recent account change', points: 30, desc: 'Email, phone, or password changed within the last 24 hours.' },
  AMOUNT_ANOMALY: { label: 'Amount far above normal', points: 30, desc: 'Amount is more than 5x this customer’s average ticket.' },
  NEW_ACCOUNT: { label: 'Brand-new account', points: 25, desc: 'Account is less than 14 days old.' },
  GIFT_CARD: { label: 'Cash-equivalent merchant', points: 25, desc: 'Gift cards / top-ups: easy for fraudsters to convert to cash.' },
  NEW_DEVICE: { label: 'Unrecognized device', points: 20, desc: 'Device fingerprint never seen on this account.' },
  SHIP_BILL_MISMATCH: { label: 'Shipping far from billing', points: 20, desc: `Ship-to address is more than ${GEO_THRESHOLD_KM} km from the billing address.` },
  PROXY_IP: { label: 'VPN / datacenter IP', points: 15, desc: 'Traffic comes from hosting infrastructure, not a home or mobile network.' },
  ODD_HOUR: { label: 'Unusual hour', points: 8, desc: 'Transaction between 1 and 5 AM in the customer’s local time.' },
};

/** Dollar assumptions behind "fraud loss prevented" and "friction". */
export const COSTS = {
  FP_FLAT: 12, // support contact + goodwill when a good customer is declined
  FP_PCT: 0.08, // margin lost on the declined sale
  ESCALATION: 20, // senior-analyst time to work an escalation
};

/** Ways to order the work queue. */
export const MODES = {
  fifo: { label: 'First-in, first-out', blurb: 'Oldest case first. Fair, but ignores risk and dollars.' },
  risk: { label: 'Highest risk score', blurb: 'Rule score only. Ignores how much money is at stake.' },
  expectedLoss: { label: 'Expected loss ($ × risk)', blurb: 'Risk score × amount: spends scarce time where the dollars are.' },
  smart: { label: 'Expected loss + deadline', blurb: 'Expected loss, boosted up to 2× as the auto-release deadline nears.' },
};

/**
 * Combine fired rules with a noisy-OR: score = 1 - Π(1 - pᵢ/100).
 * Each extra signal raises the score, but never past 100, and ordering of
 * rules does not matter. Unknown rule ids throw so typos cannot silently
 * score as zero.
 */
export function riskScore(ruleIds) {
  let survive = 1;
  for (const id of new Set(ruleIds)) {
    const rule = RULES[id];
    if (!rule) throw new Error(`Unknown rule id: ${id}`);
    survive *= 1 - rule.points / 100;
  }
  return Math.round(100 * (1 - survive));
}

export const riskBand = (score) => (score >= 70 ? 'High' : score >= 40 ? 'Medium' : 'Low');

export const riskOf = (c) => (typeof c.risk === 'number' ? c.risk : riskScore(c.rules));

/** Great-circle distance in km between two {lat, lon} points. */
export function haversineKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Rows for the geo summary card: each location and its distance from billing. */
export function geoSummary(geo) {
  const base = CITIES[geo.billing];
  if (!base) throw new Error(`Unknown billing city: ${geo.billing}`);
  const rows = [];
  const add = (role, key, note) => {
    if (!key) return;
    const city = CITIES[key];
    if (!city) throw new Error(`Unknown city: ${key}`);
    const km = Math.round(haversineKm(base, city));
    rows.push({ role, key, name: city.name, km, note, flagged: role !== 'Billing' && km > GEO_THRESHOLD_KM });
  };
  add('Billing', geo.billing, 'Address on the card');
  add('IP address', geo.ip, { residential: 'Residential ISP', mobile: 'Mobile carrier', datacenter: 'VPN / datacenter' }[geo.ipType] ?? 'Unknown network');
  add('Shipping', geo.shipping, 'Ship-to address');
  add('Device', geo.device, 'Device-reported location');
  return rows;
}

export const expectedLoss = (c) => (riskOf(c) / 100) * c.amount;

/** 1.0 with plenty of time left, rising linearly to 2.0 as the hold expires. */
export function urgencyMultiplier(c) {
  return 1 + clamp((URGENCY_WINDOW_MIN - c.expiresInMin) / URGENCY_WINDOW_MIN, 0, 1);
}

/** Numeric priority (higher = work sooner) for the score-based modes. */
export function priorityScore(c, mode) {
  switch (mode) {
    case 'risk': return riskOf(c);
    case 'expectedLoss': return expectedLoss(c);
    case 'smart': return expectedLoss(c) * urgencyMultiplier(c);
    default: throw new RangeError(`No numeric priority for mode: ${mode}`);
  }
}

/** Return a new array ordered for working. Stable: ties break by oldest case. */
export function sortQueue(cases, mode) {
  if (!MODES[mode]) throw new RangeError(`Unknown queue mode: ${mode}`);
  const copy = [...cases];
  const oldestFirst = (a, b) => b.arrivedMinAgo - a.arrivedMinAgo || a.id.localeCompare(b.id);
  if (mode === 'fifo') return copy.sort(oldestFirst);
  return copy.sort((a, b) => priorityScore(b, mode) - priorityScore(a, mode) || oldestFirst(a, b));
}

/** What the playbook says to do given what is knowable (not the lucky outcome). */
export const idealAction = (c) => (c.ambiguous ? 'escalate' : c.truth === 'fraud' ? 'decline' : 'approve');

export const fpCostOf = (amount) => COSTS.FP_FLAT + COSTS.FP_PCT * amount;

/**
 * Score one decision. `correct` follows the playbook (decision quality);
 * the dollar fields follow ground truth (outcome quality). Keeping the two
 * separate is deliberate: a lucky approve is still a bad decision.
 */
export function scoreDecision(c, action) {
  if (!ACTIONS.includes(action)) throw new RangeError(`Unknown action: ${action}`);
  const fraud = c.truth === 'fraud';
  const result = { ideal: idealAction(c), correct: action === idealAction(c), outcome: '', prevented: 0, missed: 0, fpCost: 0, escCost: 0 };
  if (action === 'approve') {
    result.outcome = fraud ? 'fraud-approved' : 'legit-approved';
    if (fraud) result.missed = c.amount;
  } else if (action === 'decline') {
    result.outcome = fraud ? 'fraud-declined' : 'legit-declined';
    if (fraud) result.prevented = c.amount;
    else result.fpCost = fpCostOf(c.amount);
  } else {
    result.outcome = fraud ? 'fraud-escalated' : 'legit-escalated';
    result.escCost = COSTS.ESCALATION;
    if (fraud) result.prevented = c.amount; // the senior team resolves it correctly
  }
  return result;
}

const ratio = (num, den) => (den > 0 ? num / den : null);

/**
 * Roll a session up into the metrics shown on the results screen.
 * `decisions` is { [caseId]: { action, ms } }. Cases with no decision were
 * never worked: their hold auto-releases, so unworked fraud counts as missed.
 */
export function summarizeSession(cases, decisions) {
  const s = {
    total: cases.length, reviewed: 0, unworked: 0, correct: 0,
    totalFraudUsd: 0, preventedUsd: 0, missedUsd: 0, missedUnworkedUsd: 0,
    fpCostUsd: 0, escCostUsd: 0,
    declines: 0, declinedFraud: 0, legitReviewed: 0, legitDeclined: 0,
    fraudReviewed: 0, fraudCaught: 0, escalations: 0, overEscalations: 0,
    rows: [],
  };
  const seconds = [];
  for (const c of cases) {
    const fraud = c.truth === 'fraud';
    if (fraud) s.totalFraudUsd += c.amount;
    const d = decisions[c.id];
    if (!d) {
      s.unworked += 1;
      if (fraud) { s.missedUsd += c.amount; s.missedUnworkedUsd += c.amount; }
      s.rows.push({ case: c, decision: null, result: null });
      continue;
    }
    const r = scoreDecision(c, d.action);
    s.reviewed += 1;
    if (r.correct) s.correct += 1;
    s.preventedUsd += r.prevented;
    s.missedUsd += r.missed;
    s.fpCostUsd += r.fpCost;
    s.escCostUsd += r.escCost;
    if (d.action === 'decline') { s.declines += 1; if (fraud) s.declinedFraud += 1; }
    if (d.action === 'escalate') { s.escalations += 1; if (!c.ambiguous) s.overEscalations += 1; }
    if (fraud) { s.fraudReviewed += 1; if (d.action !== 'approve') s.fraudCaught += 1; }
    else { s.legitReviewed += 1; if (d.action === 'decline') s.legitDeclined += 1; }
    seconds.push(d.ms / 1000);
    s.rows.push({ case: c, decision: d, result: r });
  }
  s.accuracy = ratio(s.correct, s.reviewed);
  s.preventedPct = ratio(s.preventedUsd, s.totalFraudUsd);
  s.fpRate = ratio(s.legitDeclined, s.legitReviewed);
  s.declinePrecision = ratio(s.declinedFraud, s.declines);
  s.fraudRecall = ratio(s.fraudCaught, s.fraudReviewed);
  s.medianSeconds = median(seconds);
  s.casesPerHour = s.medianSeconds == null ? null : 3600 / Math.max(s.medianSeconds, 1); // floor: no human reviews a case in under a second
  s.netValueUsd = s.preventedUsd - s.fpCostUsd - s.escCostUsd; // vs. doing nothing
  return s;
}

/**
 * Expected outcome of one analyst working the queue in `mode`.
 * Cases are worked one at a time, 60/casesPerHour minutes each. A case whose
 * hold expires before the analyst reaches it auto-releases (approved), and so
 * does anything left when the shift ends. `accuracy` is the analyst's chance
 * of making the right call on a worked case. Everything is an expectation,
 * so results are deterministic.
 */
export function simulateCapacity(cases, { casesPerHour, hours, accuracy, mode }) {
  if (!(casesPerHour > 0) || !Number.isFinite(casesPerHour)) throw new RangeError('casesPerHour must be a positive number');
  if (!(hours > 0) || !Number.isFinite(hours)) throw new RangeError('hours must be a positive number');
  if (!(accuracy >= 0 && accuracy <= 1)) throw new RangeError('accuracy must be between 0 and 1');
  const order = sortQueue(cases, mode);
  const shiftMin = hours * 60;
  const step = 60 / casesPerHour;
  const worked = [];
  const expired = [];
  const notReached = [];
  const curve = [{ t: 0, prevented: 0 }];
  let t = 0;
  let prevented = 0;
  let fpCost = 0;
  for (const c of order) {
    if (t >= shiftMin) { notReached.push(c); continue; }
    if (c.expiresInMin <= t) { expired.push(c); continue; }
    t += step;
    worked.push({ case: c, finishedAt: t });
    if (c.truth === 'fraud') prevented += accuracy * c.amount;
    else fpCost += (1 - accuracy) * fpCostOf(c.amount);
    curve.push({ t: Math.min(t, shiftMin), prevented });
  }
  const totalFraudUsd = cases.reduce((sum, c) => sum + (c.truth === 'fraud' ? c.amount : 0), 0);
  curve.push({ t: shiftMin, prevented });
  return {
    mode, shiftMin, stepMin: step, worked, expired, notReached, curve,
    totalFraudUsd, preventedUsd: prevented, missedUsd: totalFraudUsd - prevented,
    preventedPct: ratio(prevented, totalFraudUsd), fpCostUsd: fpCost,
  };
}

/** Run every queue mode with the same shift settings (for the comparison table). */
export function compareModes(cases, params) {
  return Object.keys(MODES).map((mode) => simulateCapacity(cases, { ...params, mode }));
}
