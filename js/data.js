// Deterministic synthetic case generator. Every customer, merchant and device
// here is fictional. A fixed seed means the interviewer sees the same 60 cases
// every time, and the tests can assert exact properties of the data set.

import { CITIES } from './cities.js';
import { GEO_THRESHOLD_KM, RULES, haversineKm, riskScore } from './scoring.js';

export const SEED = 20261205;

function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
const T = (when, text, flag = false) => ({ when, text, flag });
const usd = (n) => `$${n.toLocaleString('en-US')}`;

const FIRST = ['Maya', 'Andre', 'Priya', 'Luis', 'Hannah', 'Marcus', 'Elena', 'Tyrone', 'Sofia', 'Daniel', 'Aisha', 'Kevin', 'Grace', 'Omar', 'Rachel', 'Victor', 'Naomi', 'Ethan', 'Imani', 'Carlos', 'Julia', 'Darnell', 'Mei', 'Tomas', 'Layla', 'Brandon', 'Nadia', 'Greg', 'Amara', 'Felix'];
const HOMES = ['MEM', 'JAN', 'ATL', 'CHI', 'DAL', 'AUS', 'MIA', 'DEN', 'SEA', 'NYC', 'LAX'];
const ELECTRONICS = ['TechHub Direct', 'VoltCart Electronics', 'PixelPort'];
const GIFTCARDS = ['CardVault Gift Cards', 'InstaGift Exchange', 'TopUp Express'];
const RETAIL = ['CityMart', 'StyleLane', 'BookNook', 'ToyBarn', 'GadgetGrid', 'Home & Hearth'];

const farFrom = (r, home, minKm = 800) =>
  pick(r, Object.keys(CITIES).filter((k) => haversineKm(CITIES[home], CITIES[k]) > minKm));

function customer(r, { tenureDays, avgTicket, home }) {
  return {
    name: `${pick(r, FIRST)} ${String.fromCharCode(65 + int(r, 0, 25))}.`,
    acct: `••${int(r, 1000, 9999)}`,
    homeCity: home,
    tenureDays,
    avgTicket,
  };
}

// ---------------------------------------------------------------- fraud ----

function cardTesting(r) {
  const home = pick(r, HOMES);
  const cust = customer(r, { tenureDays: int(r, 90, 1400), avgTicket: int(r, 30, 110), home });
  const attempts = int(r, 9, 22);
  const mins = int(r, 6, 14);
  const amount = int(r, 15, 150);
  const rules = ['CARD_TEST', 'VELOCITY'];
  if (r() < 0.5) rules.push('NEW_DEVICE');
  if (r() < 0.3) rules.push('ODD_HOUR');
  const ipCity = r() < 0.6 ? farFrom(r, home) : home;
  return {
    archetype: 'card-testing', truth: 'fraud', ambiguous: false, customer: cust, amount,
    merchant: { name: 'GiveNow Donations', category: 'Charity / donations' },
    geo: { billing: home, ip: ipCity, shipping: null, device: ipCity, ipType: r() < 0.65 ? 'datacenter' : 'residential' },
    rules,
    context: ['Card has never been used at this merchant', 'Cardholder has not contacted support'],
    timeline: [
      T('−41 d', `Last normal purchase: ${usd(cust.avgTicket)} at ${pick(r, RETAIL)}`),
      T(`−${mins} min`, `${attempts} authorizations of $1–$5 from ${int(r, 3, 6)} different IP addresses`, true),
      T('−2 min', 'Several declines for a wrong CVV, then a run of approvals', true),
      T('now', `Pending: ${usd(amount)} at GiveNow Donations`),
    ],
    explain: 'Many micro-authorizations in minutes, rotating IPs, and CVV failures followed by approvals is textbook card testing. The pending charge is the cash-out attempt once the card is confirmed live.',
  };
}

function accountTakeover(r) {
  const home = pick(r, HOMES);
  const avg = int(r, 40, 150);
  const cust = customer(r, { tenureDays: int(r, 720, 2900), avgTicket: avg, home });
  const giftCards = r() < 0.5;
  const amount = giftCards ? int(r, 500, 1500) : int(r, 800, 2600);
  const far = farFrom(r, home);
  const hrs = int(r, 1, 5);
  const rules = ['ACCT_CHANGE', 'NEW_DEVICE', 'AMOUNT_ANOMALY'];
  if (giftCards) rules.push('GIFT_CARD');
  if (r() < 0.3) rules.push('ODD_HOUR');
  return {
    archetype: 'account-takeover', truth: 'fraud', ambiguous: false, customer: cust, amount,
    merchant: giftCards ? { name: pick(r, GIFTCARDS), category: 'Gift cards' } : { name: pick(r, ELECTRONICS), category: 'Electronics' },
    geo: { billing: home, ip: r() < 0.8 ? far : home, shipping: far, device: far, ipType: r() < 0.4 ? 'datacenter' : 'residential' },
    rules,
    context: ['No travel notice on file', `Customer's last 12 orders all shipped to the home address`],
    timeline: [
      T('−14 mo', `Account opened; average order ${usd(avg)}`),
      T(`−${hrs + 1} h`, 'Three failed logins, then a password reset requested', true),
      T(`−${hrs} h`, 'Login from a never-seen device; email address changed', true),
      T(`−${Math.max(1, hrs - 1)} h`, 'New shipping address added in another state', true),
      T('now', `Pending: ${usd(amount)} at ${giftCards ? 'a gift-card merchant' : 'an electronics merchant'}`),
    ],
    explain: 'Credential reset, new device, new email, and a new ship-to address all within hours, then an order many times this customer’s norm. That sequence is a classic account takeover.',
  };
}

function syntheticIdentity(r) {
  const home = pick(r, HOMES);
  const days = int(r, 2, 9);
  const cust = customer(r, { tenureDays: days, avgTicket: null, home });
  const amount = int(r, 300, 900);
  const rules = ['NEW_ACCOUNT', 'GIFT_CARD', 'NEW_DEVICE'];
  if (r() < 0.5) rules.push('VELOCITY');
  if (r() < 0.4) rules.push('SHARED_DEVICE');
  return {
    archetype: 'synthetic-identity', truth: 'fraud', ambiguous: false, customer: cust, amount,
    merchant: { name: pick(r, GIFTCARDS), category: 'Gift cards' },
    geo: { billing: home, ip: home, shipping: null, device: home, ipType: 'residential' },
    rules,
    context: ['Identity details pass basic checks', 'Email domain was registered 6 days ago'],
    timeline: [
      T(`−${days} d`, 'Account opened with an email domain created the same week', true),
      T(`−${Math.max(1, days - 1)} d`, 'Two small purchases ($8 and $14) all approved', true),
      T('−1 d', 'Credit limit increase requested and auto-approved'),
      T('now', `Pending: ${usd(amount)} in gift cards`),
    ],
    explain: 'A days-old account builds trust with small purchases, then cashes out in gift cards. There is no history to compare against, which is exactly why new-account rules matter.',
  };
}

function accountFarm(r) {
  const home = pick(r, HOMES);
  const days = int(r, 1, 5);
  const cust = customer(r, { tenureDays: days, avgTicket: null, home });
  const amount = int(r, 200, 700);
  const linked = int(r, 5, 12);
  const gift = r() < 0.5;
  return {
    archetype: 'account-farm', truth: 'fraud', ambiguous: false, customer: cust, amount,
    merchant: gift ? { name: pick(r, GIFTCARDS), category: 'Gift cards' } : { name: pick(r, ELECTRONICS), category: 'Electronics' },
    geo: { billing: home, ip: home, shipping: null, device: home, ipType: 'datacenter' },
    rules: ['NEW_ACCOUNT', 'SHARED_DEVICE', ...(gift ? ['GIFT_CARD'] : [])],
    context: [`Device fingerprint linked to ${linked} other accounts`, 'All linked accounts were opened in the last 48 hours'],
    timeline: [
      T('−48 h', `Device first seen; ${linked} accounts created from it`, true),
      T(`−${days} d`, 'This account opened with a promo code', true),
      T('now', `Pending: ${usd(amount)} at ${gift ? 'a gift-card merchant' : 'an electronics merchant'}`),
    ],
    explain: 'One device fingerprint behind many fresh accounts is a fraud ring farming promo codes and stolen cards. Declining one account is not enough: link and block the cluster.',
  };
}

// ------------------------------------------------------------ ambiguous ----
// Escalate is the right call: the data cannot settle it, only contacting the
// customer can. The ground truth is revealed afterwards.

const AMBIGUOUS = [
  {
    truth: 'fraud', home: 'DAL', ship: 'SEA', amount: 780, avg: 62, merchant: ['TechHub Direct', 'Electronics'], rules: ['NEW_DEVICE', 'AMOUNT_ANOMALY'],
    context: ['SMS one-time code passed', 'IP is a residential line in the customer’s home city', 'No travel notice on file'],
    timeline: [T('−3 h', 'Login from a new device in the home city; SMS code passed', true), T('−2 h', 'New ship-to address added in another state', true), T('now', 'Pending: $780 electronics order')],
    explain: 'A SIM-swap: the attacker intercepted the SMS code, so the device looked fine and the IP was local. A call to the number on file from before the change would have caught it.',
  },
  {
    truth: 'legit', home: 'ATL', ship: 'DEN', amount: 640, avg: 70, merchant: ['Home & Hearth', 'Home goods'], rules: ['NEW_DEVICE', 'AMOUNT_ANOMALY'],
    context: ['SMS one-time code passed', 'IP is the customer’s usual home ISP', 'Customer’s phone model changed this week'],
    timeline: [T('−5 d', 'Customer opened a support chat about a phone upgrade'), T('−3 h', 'Login from a new device in the home city; SMS code passed'), T('now', 'Pending: $640 order shipped to another state')],
    explain: 'Same surface signals as the SIM-swap case, but this customer had just upgraded their phone and was sending a gift to a family member. On callback they confirmed it. The signals alone cannot separate the two.',
  },
  {
    truth: 'legit', home: 'MEM', ship: 'CUN', amount: 1150, avg: 95, merchant: ['PixelPort', 'Electronics'], rules: ['AMOUNT_ANOMALY', 'ODD_HOUR'], ipOverride: 'DAL', ipType: 'datacenter',
    context: ['Travel notice on file: Cancún, next 7 days', 'IP is a VPN exit node in Dallas', 'Ship-to is a hotel front desk'],
    timeline: [T('−9 d', 'Travel notice filed for Cancún'), T('−12 h', 'Hotel booking charge approved'), T('now', 'Pending: $1,150 electronics shipped to the hotel')],
    explain: 'A traveller who uses a VPN. The travel notice and the hotel booking support the story, but a $1,150 order to a hotel is also a known fraud pattern. Quick customer contact resolves it.',
  },
  {
    truth: 'fraud', home: 'CHI', ship: null, amount: 750, avg: 120, merchant: ['CardVault Gift Cards', 'Gift cards'], rules: ['VELOCITY', 'GIFT_CARD', 'AMOUNT_ANOMALY'],
    context: ['Trusted device, usual location, SMS code passed', 'Five gift-card purchases of $150 in two hours', 'Customer has never bought gift cards before'],
    timeline: [T('−2 h', '$150 gift card purchased from the home device', true), T('−1 h', 'Three more $150 gift cards, all approved', true), T('now', 'Pending: fifth $150 gift card (running total $750)')],
    explain: 'This is a scam victim, not a hacked account: the real customer is being coached by a scammer to buy gift cards. Every technical signal looks genuine, so only the behavior and a phone call can catch it.',
  },
  {
    truth: 'legit', home: 'SEA', ship: null, amount: 520, avg: 55, merchant: ['StageTix', 'Tickets'], rules: ['VELOCITY', 'NEW_DEVICE', 'ODD_HOUR'],
    context: ['Cyber Week sale, many shoppers are buying at this hour', 'IP matches the home ISP seen in 60 prior sessions', 'Device is a tablet the customer registered last month'],
    timeline: [T('−3 h', 'Four purchases at different retailers from the home IP'), T('−1 h', 'Login from a tablet not previously seen'), T('now', 'Pending: $520 concert tickets at 2:10 AM')],
    explain: 'A late-night sale shopper. Velocity, new device, and odd hour all fire, but the IP history and the timing fit the holiday sale. Confirm with a quick contact before declining a good customer.',
  },
  {
    truth: 'fraud', home: 'NYC', ship: 'MIA', amount: 1380, avg: 90, merchant: ['VoltCart Electronics', 'Electronics'], rules: ['AMOUNT_ANOMALY', 'ODD_HOUR'],
    context: ['Account was dormant for 9 months', 'Ship-to address is a freight-forwarding warehouse', 'IP and device match the account’s old history'],
    timeline: [T('−9 mo', 'Last activity on the account'), T('−2 h', 'Account reactivated; login from a previously seen device', true), T('now', 'Pending: $1,380 order to a warehouse address at 3:40 AM')],
    explain: 'A reshipping scheme: the stolen credentials came with an old device profile, so the device looked familiar. The forwarder address and the dormant-then-large-order pattern give it away.',
  },
];

function ambiguous(r, spec) {
  const cust = customer(r, { tenureDays: int(r, 500, 2600), avgTicket: spec.avg, home: spec.home });
  return {
    archetype: 'ambiguous', truth: spec.truth, ambiguous: true, customer: cust, amount: spec.amount,
    merchant: { name: spec.merchant[0], category: spec.merchant[1] },
    geo: { billing: spec.home, ip: spec.ipOverride ?? spec.home, shipping: spec.ship, device: spec.ipOverride ?? spec.home, ipType: spec.ipType ?? 'residential' },
    rules: spec.rules, context: spec.context, timeline: spec.timeline, explain: spec.explain,
  };
}

// --------------------------------------------------------------- benign ----

function benignTravel(r, i) {
  const home = pick(r, HOMES);
  const dest = pick(r, ['LON', 'PAR', 'MAD', 'MEX', 'TOR', 'SIN', 'LAS', 'CUN']);
  const avg = int(r, 50, 160);
  const cust = customer(r, { tenureDays: int(r, 500, 3000), avgTicket: avg, home });
  const notice = i % 2 === 0;
  const hotel = r() < 0.5;
  const amount = hotel ? int(r, 180, 620) : int(r, 40, 240);
  const rules = [];
  if (amount > avg * 5) rules.push('AMOUNT_ANOMALY');
  if (r() < 0.25) rules.push('ODD_HOUR');
  const mobile = r() < 0.5;
  return {
    archetype: 'benign-travel', truth: 'legit', ambiguous: false, customer: cust, amount,
    merchant: hotel ? { name: pick(r, ['Harborview Hotel', 'Skyline Suites']), category: 'Hotel' } : { name: pick(r, ['Trattoria Verde', 'Café Lumière', 'Metro Rail Pass']), category: 'Restaurant / transit' },
    geo: { billing: home, ip: dest, shipping: null, device: dest, ipType: mobile ? 'mobile' : 'residential' },
    rules,
    context: [
      notice ? `Travel notice on file for ${CITIES[dest].name}` : 'No travel notice, but the trip is documented in the timeline',
      'Trusted phone, same device used for the last 20 months',
      mobile ? 'Roaming on the customer’s own mobile carrier' : 'Residential connection, not a VPN',
    ],
    timeline: [
      T('−24 d', `Round-trip flight to ${CITIES[dest].name} purchased`),
      T('−2 d', `Customer's trusted phone connects from ${CITIES[dest].name}`),
      T('−1 d', `Card used at a restaurant in ${CITIES[dest].name}`),
      T('now', `Pending: ${usd(amount)} at ${hotel ? 'a hotel' : 'a local merchant'}`),
    ],
    explain: `The IP is ${CITIES[dest].name}, far from billing, but everything else supports a real trip: a flight booked weeks ago, a trusted device, and ordinary spending. Geo-mismatch alone is a weak signal. Approve.`,
  };
}

function benignHighValue(r) {
  const home = pick(r, HOMES);
  const avg = int(r, 60, 130);
  const cust = customer(r, { tenureDays: int(r, 900, 3600), avgTicket: avg, home });
  const kinds = [
    { m: ['Aurelia Jewelers', 'Jewelry'], lo: 700, hi: 1900, note: 'Same jeweler used on this date in each of the last two years' },
    { m: ['Hearthside Furniture', 'Furniture'], lo: 900, hi: 2400, note: 'Customer browsed this furniture set 5 times last week' },
    { m: ['HomeWorks Appliances', 'Appliances'], lo: 700, hi: 1800, note: 'Customer asked support about a warranty on this appliance last month' },
    { m: ['Ridgemont College Bursar', 'Tuition'], lo: 1200, hi: 2800, note: 'Matches the semester tuition payment from the same month last year' },
    { m: ['Precision Auto Care', 'Auto repair'], lo: 650, hi: 1700, note: 'Customer’s car was booked into this shop two days ago' },
  ];
  const k = pick(r, kinds);
  const amount = int(r, k.lo, k.hi);
  const rules = ['AMOUNT_ANOMALY'];
  if (r() < 0.25) rules.push('ODD_HOUR');
  return {
    archetype: 'benign-high-value', truth: 'legit', ambiguous: false, customer: cust, amount,
    merchant: { name: k.m[0], category: k.m[1] },
    geo: { billing: home, ip: home, shipping: home, device: home, ipType: 'residential' },
    rules,
    context: [k.note, 'Trusted device in use for over 2 years', 'Ship-to matches billing and prior orders'],
    timeline: [
      T('−3 yr', `Account opened; average order ${usd(avg)}`),
      T('−6 mo', `Prior purchase from ${k.m[0]}`),
      T('−1 d', 'Normal login from the usual device and IP'),
      T('now', `Pending: ${usd(amount)} at ${k.m[0]}`),
    ],
    explain: `A big ticket is the only signal, and it is explained by history: ${k.note.toLowerCase()}. Trusted device, home IP, home shipping. Declining this customer would be pure friction. Approve.`,
  };
}

function benignVelocity(r, i) {
  const home = pick(r, HOMES);
  const cust = customer(r, { tenureDays: int(r, 400, 3000), avgTicket: int(r, 35, 90), home });
  const tickets = i % 2 === 0;
  const count = int(r, 6, 11);
  const amount = tickets ? int(r, 180, 480) : int(r, 60, 260);
  const rules = ['VELOCITY'];
  if (r() < 0.3) rules.push('ODD_HOUR');
  if (amount > cust.avgTicket * 5) rules.push('AMOUNT_ANOMALY');
  return {
    archetype: 'benign-velocity', truth: 'legit', ambiguous: false, customer: cust, amount,
    merchant: tickets ? { name: pick(r, ['StageTix', 'ArenaPass']), category: 'Tickets' } : { name: pick(r, RETAIL), category: 'Retail' },
    geo: { billing: home, ip: home, shipping: home, device: home, ipType: 'residential' },
    rules,
    context: [tickets ? 'A popular show went on sale 30 minutes ago' : 'Cyber Week: purchase counts are high across the portfolio', 'Trusted device and home IP for every purchase', 'All purchases are to the home address'],
    timeline: [
      T('−60 d', 'Normal pattern: 1–2 orders a week'),
      T('−3 h', `${count} purchases at different merchants, all from the usual device`),
      T('now', `Pending: ${usd(amount)} at ${tickets ? 'a ticketing site' : 'an online retailer'}`),
    ],
    explain: 'The burst is real, but it is a sale or on-sale event, from the usual device and IP, to the usual address. Compare the spike against the context, not just against the baseline. Approve.',
  };
}

function benignNewDevice(r, i) {
  const home = pick(r, HOMES);
  const cust = customer(r, { tenureDays: int(r, 300, 2800), avgTicket: int(r, 45, 120), home });
  const reset = i % 2 === 0;
  const amount = int(r, 55, 330);
  const rules = ['NEW_DEVICE'];
  if (reset) rules.push('ACCT_CHANGE');
  else if (r() < 0.5) rules.push('ODD_HOUR');
  if (amount > cust.avgTicket * 5) rules.push('AMOUNT_ANOMALY');
  return {
    archetype: 'benign-new-device', truth: 'legit', ambiguous: false, customer: cust, amount,
    merchant: { name: pick(r, RETAIL), category: 'Retail' },
    geo: { billing: home, ip: home, shipping: home, device: home, ipType: r() < 0.5 ? 'residential' : 'mobile' },
    rules,
    context: ['IP matches the customer’s home line used in 40+ prior sessions', reset ? 'Password reset completed through the customer’s verified email, with MFA' : 'Customer passed MFA on the phone number on file', 'Order is to the usual address for a normal amount'],
    timeline: [
      T('−4 d', 'Customer’s phone model changes in the app’s device info'),
      T('−20 min', reset ? 'Forgot-password flow completed with MFA' : 'Login from a new device in the home city'),
      T('now', `Pending: ${usd(amount)} to the home address`),
    ],
    explain: reset
      ? 'A new phone plus a password reset sounds like takeover, but the reset came from the home IP, with MFA through the verified email, and the order is ordinary. Approve.'
      : 'A new device alone is weak evidence. Home IP, MFA passed, ordinary order to the usual address. Approve.',
  };
}

// ---------------------------------------------------------------- build ----

/** Derive the geo / proxy rules from the data so they can never disagree with it. */
function finalize(c) {
  const rules = new Set(c.rules);
  const far = (key) => key && haversineKm(CITIES[c.geo.billing], CITIES[key]) > GEO_THRESHOLD_KM;
  const sync = (id, on) => (on ? rules.add(id) : rules.delete(id));
  sync('GEO_MISMATCH', far(c.geo.ip));
  sync('SHIP_BILL_MISMATCH', far(c.geo.shipping));
  sync('PROXY_IP', c.geo.ipType === 'datacenter');
  c.rules = [...rules].sort((a, b) => RULES[b].points - RULES[a].points);
  c.risk = riskScore(c.rules);
  return c;
}

export function buildCases(seed = SEED) {
  const r = mulberry32(seed);
  const list = [];
  const add = (n, make) => { for (let i = 0; i < n; i += 1) list.push(make(r, i)); };
  add(7, cardTesting);
  add(8, accountTakeover);
  add(5, syntheticIdentity);
  add(3, accountFarm);
  AMBIGUOUS.forEach((spec) => list.push(ambiguous(r, spec)));
  add(10, benignTravel);
  add(9, benignHighValue);
  add(6, benignVelocity);
  add(6, benignNewDevice);
  for (const c of list) {
    const window = pick(r, [180, 240, 360, 480]); // minutes the hold lasts before auto-release
    c.arrivedMinAgo = int(r, 3, Math.min(170, window - 25));
    c.expiresInMin = window - c.arrivedMinAgo;
    finalize(c);
  }
  list.sort((a, b) => b.arrivedMinAgo - a.arrivedMinAgo || a.archetype.localeCompare(b.archetype));
  list.forEach((c, i) => { c.id = `C-${2401 + i}`; });
  return list;
}

export const CASES = buildCases();
