# Interview Guide: Fraud Case Review Simulator

For the Part-Time Fraud Analyst interview at Verb AI. Read this once, then open the live demo and click through it yourself twice.

> **Before you walk in:** I don't know what Verb AI's product or fraud exposure is. Spend 15 minutes on their site and job post, and adapt the "why this matters" lines to their business. Say what you built and what you learned. Do not claim fraud-analyst experience you don't have.

---

## 1. The metrics on screen, in plain English

| Metric | What it answers | How to say it |
|---|---|---|
| **Accuracy** | Did I make the call the playbook calls for? | "Decision quality, scored against the guidelines, not against luck." |
| **Fraud loss prevented** | How many fraud dollars did my decisions stop? | "The number the business cares about most. It's dollars, not case counts, because one $2,400 takeover outweighs ten $30 cases." |
| **Fraud missed** | Fraud I approved, plus fraud I never got to | "Includes unworked cases, because holds auto-release. Doing nothing is also a decision." |
| **False-positive rate** | Of the good customers I reviewed, how many did I decline? | "The friction side. Each one costs a sale, a support contact, and some trust." |
| **Decline precision** | Of everything I declined, how much was really fraud? | "How trustworthy my declines are." |
| **Fraud recall** | Of the fraud I reviewed, how much did I stop? | "How much fraud I catch." |
| **Median decision time / pace** | How fast do I work? | "Feeds the capacity tab: pace × shift length is how many cases a person can touch." |
| **Net value vs. no review** | Prevented − friction − escalation cost | "Whether the review step paid for itself." |

### Precision vs. recall: the one idea to own

- **Recall** goes up when you decline more aggressively. **Precision** goes down because you start declining good customers.
- Try it in the demo: decline *everything* → recall 100%, precision ~43%, false-positive rate 100%. Approve everything → zero friction, zero fraud stopped.
- There is no free setting. The right balance depends on the cost of each error: a $20 order and a $2,000 order shouldn't get the same bar.
- **Why not just maximize accuracy?** Fraud is rare in real traffic, so "approve everything" can look ~99% accurate while stopping nothing. That's why we track dollars, recall, and precision instead.

### False-positive friction vs. fraud loss

The app prices both sides: a wrongly declined customer costs `$12 + 8%` of the sale; missed fraud costs the **full amount**. Say: "Those are assumptions I picked to show the tradeoff. In a real job the finance team would give you the actual chargeback cost, margin, and support cost, and you'd plug those in."

---

## 2. Why each rule and weight

Weights are the standalone strength of each signal (0–100). They're **illustrative judgment calls**, not fitted values. Say that out loud.

| Rule | Points | Why it's there / why that weight |
|---|---|---|
| Card-testing pattern | 55 | Strongest single signal: bursts of tiny authorizations with CVV failures almost never happen to real customers. |
| Device shared across accounts | 35 | One device behind many fresh accounts is a ring. Strong, but shared family tablets exist. |
| Velocity spike | 35 | Common in fraud cash-outs, but also in sales and ticket drops, so it can't be higher. |
| IP far from billing | 30 | Useful but weak alone: travelers, VPNs, and mobile carriers all trigger it. 10 of the 60 cases are legit travelers. |
| Recent account change | 30 | Email/phone/password change hours before a purchase is the signature of takeover. |
| Amount far above normal | 30 | Needs the customer's own baseline. Not applicable to brand-new accounts. |
| Brand-new account | 25 | Little history to trust, which is why fraudsters like fresh accounts. |
| Cash-equivalent merchant | 25 | Gift cards convert to cash fast, so fraud lands here. Plenty of legit gifts too. |
| Unrecognized device | 20 | Very common for good customers (new phone), so low weight. |
| Shipping far from billing | 20 | Gifts exist. Meaningful in combination with account changes. |
| VPN / datacenter IP | 15 | Real customers use VPNs; mostly a modifier. |
| Unusual hour | 8 | Barely informative on its own. |

**Why combine with a noisy-OR instead of adding points?** Adding can exceed 100 and treats signals as independent *votes*. Noisy-OR keeps the score bounded, makes every extra signal count with diminishing returns, and ignores the order the rules are listed in. The limitation: it assumes signals are independent, and many aren't (new device and account change often arrive together). A real model would learn those interactions from labeled data.

**Why escalate exists:** six cases are built so the data genuinely can't settle them: SIM swap vs. a real phone upgrade, a scam victim buying gift cards on a trusted device, a reshipping scheme on an old device profile. In those, the right action is to contact the customer. Over-escalating clear cases is penalized, so escalate isn't a free "I don't know."

---

## 3. Two-minute demo script

> **0:00.** "I built a fraud case review simulator to practice the job I'm applying for. It's a static site, no backend, all synthetic data. I'll show you the review flow and then the capacity question."
>
> **0:15 · Queue.** "This is a queue of 60 flagged transactions, ordered by expected loss, which is risk score times amount, boosted when the auto-release deadline gets close. Take this top case: a score of 81, $2,400. On the right is the evidence: the geo summary shows IP, shipping and device all in a different state from billing; the rules show an account change plus a new device plus an amount many times normal; the timeline shows the reset-then-new-address sequence. That's the account-takeover story. I'll decline."  *(press **D**)*
>
> **0:50.** "Now a lower-scoring one: the IP is abroad, far from billing, but the timeline shows a flight booked weeks ago and the customer's own trusted phone. (Click a travel case in the queue; the cases scoring around 30–55 with a foreign IP are the travelers.) That's a traveler, so approve."  *(press **A**)*  "The point: the score tells me where to look first; the story tells me what to do."
>
> **1:10 · Ambiguous.** "Some cases the data can't settle: a new device, SMS code passed, home IP, but a new ship-to address. Could be a SIM swap, could be someone who bought a phone. I'll escalate, and contact the customer."  *(press **E**)*
>
> **1:25 · Score.** *(click Finish & score)* "I get accuracy, fraud prevented, false-positive rate, and speed. Note accuracy follows the playbook while dollars follow ground truth, so a lucky approve still counts as a wrong decision."
>
> **1:40 · Capacity.** *(open the Capacity tab)* "Last piece: a part-time analyst can't work all 60. Holds auto-release, so order matters. At ten cases an hour for three hours, working first-in-first-out stops about 28% of the fraud dollars; triaging by risk and dollars stops over 80%. That gap is why prioritization matters as much as decision quality."
>
> **1:55.** "I'd like to bring that same mindset to your queue. What do your analysts see on a case, and how long do holds last?"

**Tip:** open the live URL once before the call so it's cached, and have the Capacity tab's "work order" dropdown ready so you can flip between first-in-first-out and expected loss on screen.

---

## 4. Questions to expect, honest answers

- **"Is this real data?"** No: fully synthetic and hand-shaped, which is stated on the page. "I wanted to demonstrate the reasoning, not pretend to have production data."
- **"Why did the highest-risk order beat your expected-loss order?"** Both are real results. On this data the risk score already separates fraud well, so ordering by dollars adds little; the big win is triage vs. FIFO. "I left it as it came out instead of tuning the data to flatter my approach. With real data where small-dollar cases score high, dollar-weighting would matter more, which is worth testing."
- **"How would you set the weights for real?"** Fit a model (or tune rules) on labeled chargebacks and confirmed-fraud outcomes, validate on a later time window, and monitor drift. Chargebacks arrive weeks late, so recent labels are incomplete.
- **"What would you add next?"** Customer contact outcomes as feedback, a device/identity link graph for rings, and per-reviewer calibration (inter-rater agreement) so decisions stay consistent.
- **"What's the biggest limitation?"** Fraud share is far higher than real life, signals are cleaner than reality, and weights are not fitted.

## 5. Your real experience (use this, not made-up numbers)

Connect the project to what is true in your background and no more: reviewing records and billing data for discrepancies, applying written guidelines to high volumes of items at Google as a content evaluator, escalating when unsure, SQL and Python for spotting patterns, and building dashboards and automated tools. If asked for results or percentages, only give ones you can back up.
