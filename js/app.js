// Entry point: owns UI state, wires events, and calls the render modules.

import { CASES } from './data.js';
import { MODES, simulateCapacity, sortQueue, summarizeSession } from './scoring.js';
import { createSession, decide, nextUndecided, progress } from './session.js';
import { renderCapacity } from './ui-capacity.js';
import { renderAllDone, renderDetail, renderQueueList } from './ui-queue.js';
import { PLAYBOOK_HTML, renderResults } from './ui-results.js';
import { clamp, esc } from './util.js';

const $ = (id) => document.getElementById(id);
const MAX_THINK_MS = 5 * 60 * 1000; // idle time on one case is capped so a coffee break does not skew pace

const state = {
  view: 'queue',
  order: 'smart',
  instant: false,
  selectedId: null,
  shownAt: performance.now(),
  spent: {}, // accumulated ms per case
  session: createSession(CASES),
  cap: { casesPerHour: 10, hours: 3, accuracy: 90, mode: 'smart' },
};
let queue = sortQueue(CASES, state.order);

// ------------------------------------------------------------------ timing

function flushTimer() {
  const now = performance.now();
  const id = state.selectedId;
  if (id && state.view === 'queue' && !state.session.decisions[id]) {
    state.spent[id] = (state.spent[id] ?? 0) + Math.min(now - state.shownAt, MAX_THINK_MS);
  }
  state.shownAt = now;
}

// ------------------------------------------------------------------- views

const VIEWS = ['queue', 'capacity', 'playbook', 'results'];

function setView(view) {
  flushTimer();
  state.view = view;
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== view;
  for (const tab of document.querySelectorAll('.tabs [role=tab]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === view));
  }
  if (view === 'results') renderResultsView();
  if (view === 'capacity') renderCapacityView();
  if (view === 'queue') render();
  window.scrollTo({ top: 0 });
}

// ------------------------------------------------------------------- queue

function render() {
  const { done, total } = progress(state.session);
  $('progress').textContent = `${done} / ${total} decided`;
  $('queue-list').innerHTML = renderQueueList(queue, state.session, state.selectedId);
  const c = state.selectedId && state.session.byId[state.selectedId];
  if (!c) {
    $('detail').innerHTML = renderAllDone();
    return;
  }
  const hasNext = nextUndecided(state.session, queue, c.id) !== null;
  $('detail').innerHTML = renderDetail(c, state.session.decisions[c.id], { instant: state.instant, hasNext });
  $('queue-list').querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
}

function selectCase(id) {
  flushTimer();
  state.selectedId = id;
  render();
}

function onDecide(action) {
  const id = state.selectedId;
  if (!id || state.session.decisions[id]) return;
  flushTimer();
  decide(state.session, id, action, state.spent[id] ?? 0);
  if (state.instant) {
    render();
    $('next-btn')?.focus({ preventScroll: true });
    return;
  }
  goNext(id);
}

function goNext(fromId) {
  const next = nextUndecided(state.session, queue, fromId ?? state.selectedId);
  state.selectedId = next;
  state.shownAt = performance.now();
  render();
}

function moveSelection(delta) {
  const i = queue.findIndex((c) => c.id === state.selectedId);
  const target = queue[clamp((i < 0 ? 0 : i) + delta, 0, queue.length - 1)];
  if (target) selectCase(target.id);
}

function changeOrder(mode) {
  state.order = mode;
  queue = sortQueue(CASES, mode);
  $('order-hint').textContent = MODES[mode].blurb;
  render();
}

// ----------------------------------------------------------------- results

function currentSummary() {
  return summarizeSession(CASES, state.session.decisions);
}

function renderResultsView() {
  $('results').innerHTML = renderResults(currentSummary());
  $('results-title')?.focus?.();
}

function restart() {
  state.session = createSession(CASES);
  state.spent = {};
  state.selectedId = queue[0].id;
  state.shownAt = performance.now();
  setView('queue');
}

// ---------------------------------------------------------------- capacity

function readCapacityParams() {
  const c = state.cap;
  return { casesPerHour: c.casesPerHour, hours: c.hours, accuracy: c.accuracy / 100, mode: c.mode };
}

function renderCapacityView() {
  const c = state.cap;
  $('cap-cph-out').textContent = c.casesPerHour;
  $('cap-hours-out').textContent = c.hours;
  $('cap-acc-out').textContent = c.accuracy;
  const decided = progress(state.session).done;
  const pace = currentSummary().casesPerHour;
  $('cap-mypace').disabled = !(decided >= 3 && pace);
  $('cap-mypace-hint').textContent = decided >= 3 && pace
    ? `Your median pace so far: ${pace.toFixed(0)} cases / hour (${decided} decisions).`
    : 'Make 3 or more decisions in the Queue to unlock.';
  try {
    simulateCapacity(CASES, readCapacityParams()); // validates before rendering
    $('cap-output').innerHTML = renderCapacity(CASES, readCapacityParams());
  } catch (err) {
    $('cap-output').innerHTML = `<div class="banner error">${esc(err.message)}</div>`;
  }
}

function bindCapacity() {
  const bind = (id, key, parse) =>
    $(id).addEventListener('input', (e) => {
      state.cap[key] = parse(e.target.value);
      renderCapacityView();
    });
  bind('cap-cph', 'casesPerHour', Number);
  bind('cap-hours', 'hours', Number);
  bind('cap-acc', 'accuracy', Number);
  bind('cap-mode', 'mode', String);
  $('cap-mypace').addEventListener('click', () => {
    const pace = currentSummary().casesPerHour;
    if (!pace) return;
    state.cap.casesPerHour = clamp(Math.round(pace), 4, 30);
    $('cap-cph').value = state.cap.casesPerHour;
    renderCapacityView();
  });
}

// ------------------------------------------------------------------- setup

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const btn = $('theme');
  btn.textContent = theme === 'dark' ? '☀' : '☾';
  btn.setAttribute('aria-label', theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
}

function showFatal(message) {
  const el = $('fatal');
  el.hidden = false;
  el.textContent = message;
}

function init() {
  const modeOptions = Object.entries(MODES).map(([k, m]) => `<option value="${k}">${esc(m.label)}</option>`).join('');
  $('order').innerHTML = modeOptions;
  $('cap-mode').innerHTML = modeOptions;
  $('order').value = state.order;
  $('cap-mode').value = state.cap.mode;
  $('order-hint').textContent = MODES[state.order].blurb;
  $('playbook').innerHTML = PLAYBOOK_HTML;
  applyTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  state.selectedId = queue[0].id;

  $('order').addEventListener('change', (e) => changeOrder(e.target.value));
  $('instant').addEventListener('change', (e) => { state.instant = e.target.checked; render(); });
  $('finish').addEventListener('click', () => setView('results'));
  $('theme').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try { localStorage.setItem('theme', next); } catch { /* storage blocked: theme just won't persist */ }
  });
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const tab = e.target.closest('[data-view]');
    if (tab) setView(tab.dataset.view);
  });
  $('queue-list').addEventListener('click', (e) => {
    const item = e.target.closest('[data-case]');
    if (item) selectCase(item.dataset.case);
  });
  $('detail').addEventListener('click', (e) => {
    const act = e.target.closest('[data-action]');
    if (act) return onDecide(act.dataset.action);
    if (e.target.closest('[data-next]')) goNext();
  });
  $('results').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]')?.dataset.go;
    if (go === 'restart') restart();
    else if (go) setView(go);
  });
  document.addEventListener('keydown', (e) => {
    if (state.view !== 'queue' || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target;
    if (t instanceof HTMLElement && t.matches('input, select, textarea')) return;
    const key = e.key.toLowerCase();
    const map = { a: 'approve', d: 'decline', e: 'escalate' };
    if (map[key]) { e.preventDefault(); onDecide(map[key]); }
    else if (key === 'n' || (key === 'enter' && !(t instanceof HTMLElement && t.closest('button, a')))) { e.preventDefault(); goNext(); }
    else if (key === 'j') { e.preventDefault(); moveSelection(1); }
    else if (key === 'k') { e.preventDefault(); moveSelection(-1); }
  });
  bindCapacity();
  render();
}

window.addEventListener('error', (e) => showFatal(`Something went wrong: ${e.message}. Reload the page to start over.`));
window.addEventListener('unhandledrejection', () => showFatal('Something went wrong. Reload the page to start over.'));

init();
