# Fraud Case Review Simulator

**[▶ Live demo: https://bclarkcodes.github.io/fraud-case-review-simulator/](https://bclarkcodes.github.io/fraud-case-review-simulator/)**

Work a queue of 60 synthetic flagged transactions the way a fraud analyst does: read the evidence, then **approve, decline, or escalate**. Get scored on accuracy, speed, false positives, and fraud loss prevented. Then see how reviewer capacity changes how much fraud a team can actually stop.

Static site: HTML, CSS and vanilla JavaScript modules. No backend, no build step, no API keys, no external requests. All data is synthetic.

## The business problem

Fraud rules and models flag far more activity than a team can review. Two things decide the outcome:

1. **Decision quality.** Decline a good customer and you lose the sale and the relationship (a *false positive*). Approve a fraudster and you eat the loss (a *miss*). Escalate everything and you burn senior-analyst time.
2. **Triage under a clock.** Held transactions auto-release when their timer expires. A part-time analyst who works cases in arrival order lets high-dollar fraud age out while they handle harmless ones.

The simulator makes both tradeoffs tangible instead of abstract.

## What's in it

| Tab | What it does |
|---|---|
| **Queue** | 60 prioritized cases. Each shows a risk score, the rules that fired (and the math), a geo summary (billing vs. IP vs. shipping vs. device), context, and a customer timeline. Keyboard: `A` approve · `D` decline · `E` escalate · `N`/`Enter` next · `J`/`K` move. Optional instant feedback after each decision. |
| **Capacity** | Set cases/hour, shift length, and analyst accuracy. See cases worked, fraud prevented vs. missed, holds that expired, and a four-way comparison of work orders (FIFO, risk score, expected loss, expected loss + deadline). |
| **Playbook** | The written approve / decline / escalate guidelines the cases are scored against. |
| **Finish & score** | Accuracy, fraud loss prevented, fraud missed, false-positive rate, decline precision, fraud recall, median decision time, net value, and a case-by-case review with explanations. |

The 60 cases cover card testing, account takeover, synthetic identities, device-sharing rings, **six genuinely ambiguous cases** (SIM swap vs. phone upgrade, scam victim, reshipping), and benign look-alikes (travel, big-ticket purchases, sale-day bursts, new phones).

## How the scoring works

**Risk score.** Each rule has a standalone strength (0–100). Fired rules combine with a noisy-OR:

```
score = 100 × (1 − Π(1 − pᵢ/100))
```

Each extra signal raises the score, none can push it past 100, and order doesn't matter. Example: new device (20) + geo mismatch (30) → 100 × (1 − 0.8 × 0.7) = **44**. The score is for *triage*; it is not a calibrated probability.

**Queue order.** `expected loss = risk/100 × amount`. The "deadline" mode multiplies that by up to 2× as a hold's auto-release time nears.

**Decision scoring.** `Accuracy` follows the playbook (decline clear fraud, approve clear legit, escalate ambiguous). Dollars follow ground truth: declined fraud is *prevented*, approved fraud is *missed*, a declined good customer costs `$12 + 8% of the sale`, and an escalation costs `$20` of senior time. A lucky approve of an ambiguous case is still scored as the wrong decision.

**Capacity model.** One analyst works the queue in the chosen order, `60 / cases-per-hour` minutes per case. A case whose hold expires before the analyst reaches it auto-releases, as does anything left at shift end. Results are expectations (no randomness), so they are deterministic.

## Architecture

```
index.html              page shell, tabs, controls
css/styles.css          light/dark themes, responsive layout
js/
  scoring.js            pure logic: risk score, ordering, decision scoring, capacity simulation
  data.js               seeded generator for the 60 synthetic cases
  cities.js             coordinates for geo distance
  session.js            decisions + navigation state (decisions are final)
  ui-queue.js           queue list + case detail rendering
  ui-capacity.js        capacity view + SVG chart
  ui-results.js         scorecard + playbook
  app.js                state, events, keyboard shortcuts, theme
  util.js               formatting helpers, HTML escaping
tests/scoring.test.js   33 tests (Node's built-in runner)
```

`scoring.js`, `data.js` and `session.js` never touch the DOM, so the business logic is tested in Node and the UI is a thin layer over it.

## Run locally

ES modules don't load from `file://`, so serve the folder:

```bash
python3 -m http.server 8000     # then open http://localhost:8000
```

## Tests

```bash
npm test        # node --test tests/  (needs Node 18+, no dependencies)
```

Covers the noisy-OR math, each queue ordering, all decision outcomes and their dollars, precision/recall on a hand-built set, capacity edge cases (invalid inputs, expiring holds, more capacity never hurting), session rules, and invariants of the data set (geo rules agree with geo data, fraud share, determinism).

## Enable GitHub Pages (3 steps)

1. In the repo, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to *Deploy from a branch*.
3. Choose branch **main**, folder **/ (root)**, and click **Save**. The site goes live at `https://<username>.github.io/<repo-name>/` within a minute or two.

## Limitations (deliberate and honest)

- **Synthetic, hand-shaped data.** Real fraud labels are late, noisy and imbalanced; here fraud is ~43% of the *flagged* queue (flagged queues are far richer in fraud than overall traffic, but not this rich), and the rule score separates fraud from legitimate cases more cleanly than it would in production.
- **Rule weights are illustrative**, not fitted. In practice they are tuned against labeled history and monitored for drift.
- **No device or network graph**, no model features, no customer contact: the simulator covers the review-and-triage step only.
- On this data set the three score-based work orders land close together; the large, robust gap is between *any* triage and first-in-first-out.

## License

MIT
