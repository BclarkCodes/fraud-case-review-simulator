// Review-session state: which cases have been decided, and how long each took.
// Kept free of DOM code so the rules (decisions are final, navigation skips
// finished cases) are unit-testable.

import { ACTIONS } from './scoring.js';

export function createSession(cases) {
  return {
    cases,
    byId: Object.fromEntries(cases.map((c) => [c.id, c])),
    decisions: {}, // { [caseId]: { action, ms } }
  };
}

/** Record a decision. Decisions are final (like a production queue). Returns false if already decided. */
export function decide(session, id, action, ms) {
  if (!session.byId[id]) throw new Error(`Unknown case: ${id}`);
  if (!ACTIONS.includes(action)) throw new RangeError(`Unknown action: ${action}`);
  if (session.decisions[id]) return false;
  session.decisions[id] = { action, ms: Math.max(0, Math.round(Number.isFinite(ms) ? ms : 0)) };
  return true;
}

/** The next undecided case after `afterId` in `order`, wrapping around; null when all are decided. */
export function nextUndecided(session, order, afterId) {
  const start = order.findIndex((c) => c.id === afterId);
  for (let k = 1; k <= order.length; k += 1) {
    const c = order[(start + k + order.length) % order.length];
    if (!session.decisions[c.id]) return c.id;
  }
  return null;
}

export const progress = (session) => ({ done: Object.keys(session.decisions).length, total: session.cases.length });
