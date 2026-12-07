// Token Radar v14 — two fitted models over the sealed snapshot, written from the
// specification in DIAGNOSIS.md. Node 22, standard library only.
//
//   Value (V14):  ln(mcap/TVL) = a + b*ln(TVL), OLS on the 94 priced comps.
//                 E[mcap] is the lognormal MEDIAN (geometric mean). The arithmetic
//                 mean is 7.4x larger (sigma = 2.00) and is driven by 4 extreme comps
//                 (rain 400x, bitway-earn 36x, obol 0.001x, grove 0.006x); it is shown
//                 as a sensitivity, never the headline.
//   Odds (O14):   logit ridge (IRLS) on the 518 peers, outcome symbol != null.
//                 Age is four buckets (<180d, 180-365d, 365-730d, 730-1095d; ref >1095d),
//                 plus ln TVL, 7-day growth, category, versioned-name flag.
//   Implied:      P(token) x E[mcap], ranked. Farm economics subtract T-bill carry
//                 from every net, at one deposit ($5,000) for every row.
//
// Everything below is computed from the snapshot at run time: the fits, the board,
// the farm plans, the validation numbers, the checksum and the bootstrap rank ranges.
// Nothing is copied from a static file.

import { createHash } from 'node:crypto';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

export const MODEL_VERSION = 'radar-v14';

/** The risk-free rate the farm economics charges every position (US T-bill, 4.2%). */
export const TBILL_RATE = 0.042;
/** The one deposit every verdict is compared at, so FARM means the same dollars everywhere. */
export const DEPOSIT_USD = 5000;
/** The airdrop pool a farmer is pro-rata in: 5% of the implied market cap. */
export const DROP_SHARE = 0.05;
/** FARM needs a material net and a material hourly rate, after T-bill. */
export const FARM_MIN_NET = 50;
export const FARM_MIN_NETH = 5;
/** WATCH is within this many dollars of breakeven: a small move flips it to FARM. */
export const WATCH_BAND = 25;

/** Categories the house's rule excludes from the priced and odds populations. */
export const FORBIDDEN_CATS = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word wrapped, staked or staking marks a product of a token that trades. */
const WRAP_WORD = /\b(wrapped|staked|staking)\b/i;
/** A name beginning with an exchange's name is that exchange's product. */
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol is a wrapped, staked or bridged product of a token that trades. */
export function isWrappedish(p: SnapshotProtocol): boolean {
  return (
    FORBIDDEN_CATS.has(p.category ?? '') ||
    VERSIONED.test(p.name ?? '') ||
    WRAP_WORD.test(p.name ?? '') ||
    EXCHANGE.test(p.name ?? '')
  );
}

/** Whether a protocol is one the board may rank: pre-token and not a wrapped product. */
export function isClean(p: SnapshotProtocol): boolean {
  return isPreToken(p) && !isWrappedish(p);
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

// ---------------------------------------------------------------------------
// Small numeric helpers (plain loops: the fits run hundreds of times).
// ---------------------------------------------------------------------------

function sigmoid(z: number): number {
  if (z >= 0) {
    const e = Math.exp(-z);
    return 1 / (1 + e);
  }
  const e = Math.exp(z);
  return e / (1 + e);
}

/** Solve A x = b for a small symmetric positive-definite A (Gaussian elimination). */
function solveSPD(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    const tmp = M[col]!;
    M[col] = M[piv]!;
    M[piv] = tmp;
    const d = M[col]![col]!;
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / d;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - f * M[col]![c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let c = r + 1; c < n; c++) s -= M[r]![c]! * x[c]!;
    x[r] = s / M[r]![r]!;
  }
  return x;
}

/** A deterministic PRNG (mulberry32) so the bootstrap is byte-identical every run. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Value model: OLS of ln(mcap/TVL) on ln(TVL) over the priced comps.
// ---------------------------------------------------------------------------

export interface ValueFit {
  a: number;
  b: number;
  sigma: number;
  n: number;
  /** The multiple (mcap/TVL) at TVL $100M, median. */
  multipleAt100m: number;
}

export function valueComps(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !FORBIDDEN_CATS.has(p.category ?? '') && p.mcap_usd !== null && p.mcap_usd > 0);
}

export function fitValue(comps: SnapshotProtocol[]): ValueFit {
  const n = comps.length;
  let sx = 0;
  let sy = 0;
  for (const p of comps) {
    sx += Math.log(p.tvl_usd);
    sy += Math.log(p.mcap_usd! / p.tvl_usd);
  }
  const mx = sx / n;
  const my = sy / n;
  let sxx = 0;
  let sxy = 0;
  for (const p of comps) {
    const dx = Math.log(p.tvl_usd) - mx;
    sxx += dx * dx;
    sxy += dx * (Math.log(p.mcap_usd! / p.tvl_usd) - my);
  }
  const b = sxy / sxx;
  const a = my - b * mx;
  let ss = 0;
  for (const p of comps) {
    const r = Math.log(p.mcap_usd! / p.tvl_usd) - (a + b * Math.log(p.tvl_usd));
    ss += r * r;
  }
  const sigma = Math.sqrt(ss / (n - 2));
  return { a, b, sigma, n, multipleAt100m: Math.exp(a + b * Math.log(100_000_000)) };
}

/** The lognormal median E[mcap] for a protocol under the value fit. */
export function valueMedian(p: SnapshotProtocol, fit: ValueFit): number {
  return p.tvl_usd * Math.exp(fit.a + fit.b * Math.log(p.tvl_usd));
}

/** The lognormal mean E[mcap]: shown as a sensitivity, never the headline. */
export function valueMean(p: SnapshotProtocol, fit: ValueFit): number {
  return p.tvl_usd * Math.exp(fit.a + fit.b * Math.log(p.tvl_usd) + (fit.sigma * fit.sigma) / 2);
}

/** Median miss exp(|ln(pred/actual)|) of a set of predictions against actual mcaps. */
export function medianMiss(preds: number[], actuals: number[]): number {
  const ms = preds.map((pr, i) => Math.exp(Math.abs(Math.log(pr / actuals[i]!)))).sort((x, y) => x - y);
  const m = ms.length;
  return m % 2 === 1 ? ms[(m - 1) / 2]! : (ms[m / 2 - 1]! + ms[m / 2]!) / 2;
}

// ---------------------------------------------------------------------------
// Odds model: logistic ridge (IRLS) on the 518 peers, outcome symbol != null.
// ---------------------------------------------------------------------------

export interface OddsStats {
  lntvlMean: number;
  lntvlSd: number;
  /** Category dummies kept (count >= 10 in the population), in fixed order. */
  cats: string[];
}

export interface OddsFit {
  beta: number[];
  names: string[];
  stats: OddsStats;
  n: number;
}

export function oddsPop(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => !FORBIDDEN_CATS.has(p.category ?? '') && !WRAP_WORD.test(p.name ?? ''));
}

export function oddsOutcome(p: SnapshotProtocol): number {
  return p.symbol !== null ? 1 : 0;
}

const AGE_BUCKETS = [180, 365, 730, 1095];

/** The odds feature row for one protocol (no intercept; the fitter adds it). */
function oddsFeatures(p: SnapshotProtocol, asOf: string, stats: OddsStats): { x: number[]; names: string[] } {
  const age = ageDays(asOf, p.listed_at);
  const ageForBucket = age === null ? 99999 : age;
  const x: number[] = [];
  const names: string[] = [];
  // ln TVL, standardized on the population.
  x.push((Math.log(p.tvl_usd) - stats.lntvlMean) / stats.lntvlSd);
  names.push('lntvl');
  // 7-day growth, clamped to the house's band, as a fraction.
  const g7 = p.change_7d === null ? 0 : Math.min(120, Math.max(-60, p.change_7d)) / 100;
  x.push(g7);
  names.push('g7');
  // Category one-hot (kept categories only; the rest fall in the reference).
  for (const c of stats.cats) {
    x.push((p.category ?? 'None') === c ? 1 : 0);
    names.push(`cat:${c}`);
  }
  // A name ending in a version marker.
  x.push(VERSIONED.test(p.name ?? '') ? 1 : 0);
  names.push('versioned');
  // Four age buckets; the reference is older than 1095 days (and protocols with no
  // listed_at, which land there too — their base rate is high, as the data show).
  for (let i = 0; i < AGE_BUCKETS.length; i++) {
    const lo = i === 0 ? 0 : AGE_BUCKETS[i - 1]!;
    const hi = AGE_BUCKETS[i]!;
    x.push(ageForBucket >= lo && ageForBucket < hi ? 1 : 0);
    names.push(`age${lo}-${hi}d`);
  }
  return { x, names };
}

function oddsStatsOf(pop: SnapshotProtocol[]): OddsStats {
  const lns = pop.map((p) => Math.log(p.tvl_usd));
  const mean = lns.reduce((s, v) => s + v, 0) / lns.length;
  const sd = Math.sqrt(lns.reduce((s, v) => s + (v - mean) * (v - mean), 0) / lns.length) || 1;
  const counts = new Map<string, number>();
  for (const p of pop) counts.set(p.category ?? 'None', (counts.get(p.category ?? 'None') ?? 0) + 1);
  const cats = [...counts.entries()]
    .filter(([, n]) => n >= 10)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([c]) => c);
  return { lntvlMean: mean, lntvlSd: sd, cats };
}

/** The ridge penalty per feature: 0.3 for continuous and flags, 3.0 for categories. */
function oddsLambda(name: string): number {
  return name.startsWith('cat:') ? 3.0 : 0.3;
}

/** Fit the logistic ridge by IRLS. `warm` is a previous beta to start from (bootstrap). */
export function fitOdds(pop: SnapshotProtocol[], asOf: string, warm?: number[]): OddsFit {
  const stats = oddsStatsOf(pop);
  const rows = pop.map((p) => oddsFeatures(p, asOf, stats));
  const names = ['const', ...rows[0]!.names];
  const k = names.length;
  const X: number[][] = rows.map((r) => [1, ...r.x]);
  const y = pop.map(oddsOutcome);
  const lam = names.map((n, i) => (i === 0 ? 0 : oddsLambda(n)));
  let beta = warm && warm.length === k ? [...warm] : new Array<number>(k).fill(0);
  // Start the intercept at the log-odds of the base rate.
  if (!warm) {
    const base = y.reduce((s, v) => s + v, 0) / y.length;
    beta[0] = Math.log(base / (1 - base));
  }
  for (let iter = 0; iter < 60; iter++) {
    const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const g: number[] = new Array<number>(k).fill(0);
    let maxStep = 0;
    for (let i = 0; i < X.length; i++) {
      const xi = X[i]!;
      let z = 0;
      for (let j = 0; j < k; j++) z += xi[j]! * beta[j]!;
      const pr = sigmoid(z);
      const w = Math.max(pr * (1 - pr), 1e-6);
      const r = y[i]! - pr;
      for (let a = 0; a < k; a++) {
        g[a] = g[a]! + xi[a]! * r;
        for (let b = a; b < k; b++) A[a]![b] = A[a]![b]! + w * xi[a]! * xi[b]!;
      }
    }
    for (let a = 0; a < k; a++) {
      g[a] = g[a]! - lam[a]! * beta[a]!;
      for (let b = a + 1; b < k; b++) A[b]![a] = A[a]![b]!;
      A[a]![a] = A[a]![a]! + lam[a]!;
    }
    const step = solveSPD(A, g);
    for (let j = 0; j < k; j++) {
      beta[j] = beta[j]! + step[j]!;
      maxStep = Math.max(maxStep, Math.abs(step[j]!));
    }
    if (maxStep < 1e-8) break;
  }
  return { beta, names, stats, n: pop.length };
}

/** P(token) for one protocol under an odds fit. */
export function oddsProb(p: SnapshotProtocol, fit: OddsFit, asOf: string): number {
  const { x } = oddsFeatures(p, asOf, fit.stats);
  let z = fit.beta[0]!;
  for (let j = 0; j < x.length; j++) z += fit.beta[j + 1]! * x[j]!;
  return sigmoid(z);
}

/** Brier score and AUC of predictions against outcomes. */
export function brierAuc(preds: number[], ys: number[]): { brier: number; auc: number } {
  let brier = 0;
  for (let i = 0; i < preds.length; i++) brier += (preds[i]! - ys[i]!) * (preds[i]! - ys[i]!);
  brier /= preds.length;
  // AUC by the rank-sum method.
  const order = preds.map((p, i) => [p, ys[i]!] as [number, number]).sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let nPos = 0;
  let nNeg = 0;
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j < order.length && order[j]![0] === order[i]![0]) j++;
    const avgRank = (i + j - 1) / 2 + 1;
    for (let t = i; t < j; t++) {
      if (order[t]![1] === 1) {
        rankSum += avgRank;
        nPos++;
      } else nNeg++;
    }
    i = j;
  }
  const auc = nPos > 0 && nNeg > 0 ? (rankSum - (nPos * (nPos + 1)) / 2) / (nPos * nNeg) : 0.5;
  return { brier, auc };
}

// ---------------------------------------------------------------------------
// The board: 198 clean pre-token protocols, ranked by P x E[mcap].
// ---------------------------------------------------------------------------

export interface FarmPlan {
  gross: number;
  fees: number;
  tbill: number;
  net: number;
  hours: number;
  netPerHour: number;
  holdDays: number;
  verdict: 'FARM' | 'WATCH' | 'PASS';
  /** Net at deposit $1,000 / $5,000 / $25,000 x hold 30 / 90 / 180 days (T-bill 4.2%). */
  sensitivity: number[][];
  /** Net at T-bill 3.5% / 4.2% / 5.0% on $5,000 over 90 days. */
  tbillSensitivity: number[];
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    prob: number;
    expected_mcap_usd: number;
    expected_mcap_mean_usd: number;
    multiple: number;
    age_bucket: string;
  };
  farm: FarmPlan;
  farm_steps: string[];
}

/** How long to hold, from the protocol's age: younger protocols get a longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** Gas + bridge for the farm: $4 base, +$3 when the protocol spans chains. */
function feesFor(p: SnapshotProtocol): number {
  return 4 + (p.chains.length > 1 ? 3 : 0);
}

/** The farm economics of one row at one deposit and one hold, in dollars. */
function farmNet(prob: number, multiple: number, deposit: number, holdDays: number, fees: number): number {
  const gross = prob * DROP_SHARE * multiple * deposit;
  return gross - fees - deposit * TBILL_RATE * (holdDays / 365);
}

function farmPlan(p: SnapshotProtocol, prob: number, multiple: number, age: number | null): FarmPlan {
  const holdDays = holdDaysFor(age);
  const fees = feesFor(p);
  const gross = prob * DROP_SHARE * multiple * DEPOSIT_USD;
  const tbill = DEPOSIT_USD * TBILL_RATE * (holdDays / 365);
  const net = gross - fees - tbill;
  const hours = 0.75 + (holdDays / 7) * (10 / 60);
  const netPerHour = net / hours;
  const verdict: FarmPlan['verdict'] = net >= FARM_MIN_NET && netPerHour >= FARM_MIN_NETH ? 'FARM' : net > -WATCH_BAND ? 'WATCH' : 'PASS';
  const sensitivity: number[][] = [];
  for (const dep of [1000, 5000, 25000]) {
    const row: number[] = [];
    for (const hd of [30, 90, 180]) row.push(Math.round(farmNet(prob, multiple, dep, hd, fees) * 100) / 100);
    sensitivity.push(row);
  }
  const tbillSensitivity = [0.035, 0.042, 0.05].map((r) => Math.round((prob * DROP_SHARE * multiple * DEPOSIT_USD - fees - DEPOSIT_USD * r * (90 / 365)) * 100) / 100);
  return {
    gross: Math.round(gross * 100) / 100,
    fees,
    tbill: Math.round(tbill * 100) / 100,
    net: Math.round(net * 100) / 100,
    hours: Math.round(hours * 100) / 100,
    netPerHour: Math.round(netPerHour * 100) / 100,
    holdDays,
    verdict,
    sensitivity,
    tbillSensitivity,
  };
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A protocol's farm plan: six steps, each an action with a cost and a time. */
export function farmSteps(p: SnapshotProtocol, age: number | null, plan: FarmPlan): string[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = plan.holdDays;
  const action = actionFor(p, capital, chain);
  const verdictLine =
    plan.verdict === 'FARM'
      ? `This row is a FARM at a $${DEPOSIT_USD.toLocaleString('en-US')} deposit: expected net $${plan.net.toFixed(2)} after fees and T-bill carry, $${plan.netPerHour.toFixed(2)} an hour.`
      : plan.verdict === 'WATCH'
        ? `This row is a WATCH at a $${DEPOSIT_USD.toLocaleString('en-US')} deposit: expected net $${plan.net.toFixed(2)} after fees and T-bill carry, within $${WATCH_BAND} of breakeven.`
        : `This row is a PASS at a $${DEPOSIT_USD.toLocaleString('en-US')} deposit: expected net $${plan.net.toFixed(2)} after fees and T-bill carry, so the deposit earns more in T-bills.`;
  return [
    stepText('Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', 'under $3 of gas for the first transaction', '5 minutes'),
    stepText(action, `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`, '15 minutes to set up'),
    stepText('Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', 'about $2 of gas a week', '10 minutes a week'),
    stepText(`Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, `the $${capital} stays in the position`, `${hold} days`),
    stepText(`${verdictLine} Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, 'no fee to check, and never pay to claim', '10 minutes'),
    stepText('Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', 'nothing but the log', '5 minutes'),
  ];
}

/** The age bucket label a protocol falls in (for the board's model column). */
function ageBucketLabel(age: number | null): string {
  if (age === null) return 'no listed_at';
  if (age < 180) return '<180d';
  if (age < 365) return '180-365d';
  if (age < 730) return '365-730d';
  if (age < 1095) return '730-1095d';
  return '>1095d';
}

/** The protocols the board ranks: the watchlist floor, then every clean protocol. */
export function boardProtocols(snapshot: Snapshot): SnapshotProtocol[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isClean(p)) chosen.set(p.slug, p);
  }
  return [...chosen.values()];
}

// ---------------------------------------------------------------------------
// Validation: LOO + walk-forward for both models, range honesty, term gates,
// placebo tests, bootstrap rank ranges. All computed from the snapshot.
// ---------------------------------------------------------------------------

export interface ValueTermRow {
  term: string;
  loo: number;
  expWf: number;
  wf2025: number;
  status: 'kept' | 'not kept' | 'rejected';
}

export interface OddsTermRow {
  term: string;
  cvBrier: number;
  cvAuc: number;
  status: 'kept' | 'not kept' | 'rejected';
}

export interface Validation {
  value: {
    loo: number;
    expWf: number;
    wf2025: number;
    yearWf: number;
    flatExpWf: number;
    flatWf2025: number;
    p25_75: number;
    p10_90: number;
    n: number;
    sigma: number;
    multipleAt100m: number;
    terms: ValueTermRow[];
    placebo: { loo: number; expWf: number };
  };
  odds: {
    looBrier: number;
    looAuc: number;
    randBrier: number;
    randAuc: number;
    expWfBrier: number;
    expWfAuc: number;
    wf2025Brier: number;
    wf2025Auc: number;
    flatBrier: number;
    baseRate: number;
    n: number;
    terms: OddsTermRow[];
    placebo: { cvBrier: number; cvAuc: number };
  };
  boardChecksum: string;
  /** Rank P5-P95 per board row (bootstrap, 200 refits, fixed seed). */
  rankRange: { slug: string; lo: number; hi: number }[];
  counts: { farm: number; watch: number; pass: number };
  totalImplied: number;
}

/** A deterministic placebo: a hash of the slug, in [-1, 1]. Useless by construction. */
function placeboOf(slug: string): number {
  const h = createHash('sha256').update(slug).digest();
  return (h.readUInt32BE(0) / 4294967296) * 2 - 1;
}

// --- General ridge regression for the value term tests -----------------------

interface LinRow {
  x: number[];
  y: number;
}

function ridgeFit(rows: LinRow[], lam: number[]): number[] {
  const k = rows[0]!.x.length;
  const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const b: number[] = new Array<number>(k).fill(0);
  for (const r of rows) {
    for (let i = 0; i < k; i++) {
      b[i] = b[i]! + r.x[i]! * r.y;
      for (let j = i; j < k; j++) A[i]![j] = A[i]![j]! + r.x[i]! * r.x[j]!;
    }
  }
  for (let i = 0; i < k; i++) {
    for (let j = i + 1; j < k; j++) A[j]![i] = A[i]![j]!;
    A[i]![i] = A[i]![i]! + (lam[i] ?? 0);
  }
  return solveSPD(A, b);
}

function ridgePredict(beta: number[], x: number[]): number {
  let s = 0;
  for (let i = 0; i < beta.length; i++) s += beta[i]! * x[i]!;
  return s;
}

/** The value features for the term tests: [1, lnTVL] plus the named extra term. */
function valueTermFeatures(
  p: SnapshotProtocol,
  asOf: string,
  term: string,
  stats: { lntvlMean: number; lntvlSd: number; lageMean: number; lageSd: number; yearMean: number; yearSd: number; g7Mean: number; g7Sd: number; lchMean: number; lchSd: number; cats: string[] },
): number[] {
  const x: number[] = [1, Math.log(p.tvl_usd)];
  if (term === 'cat') {
    for (const c of stats.cats) x.push((p.category ?? 'None') === c ? 1 : 0);
  } else if (term === 'lch') {
    x.push((Math.log(p.chains.length || 1) - stats.lchMean) / stats.lchSd);
  } else if (term === 'g7') {
    // Raw (not standardised), as the reference experiments use it: the ridge
    // penalty then bites on the natural 7-day-growth scale.
    const g7 = p.change_7d === null ? 0 : Math.min(120, Math.max(-60, p.change_7d)) / 100;
    x.push(g7);
  } else if (term === 'lage') {
    const age = ageDays(asOf, p.listed_at);
    const lage = Math.log1p(age === null ? 365 : age);
    x.push((lage - stats.lageMean) / stats.lageSd);
  } else if (term === 'year') {
    // Fractional vintage year (year + month/12); a missing listed_at takes the
    // training mean, as the reference experiments do.
    const yr = p.listed_at === null ? stats.yearMean : Number(p.listed_at.slice(0, 4)) + Number(p.listed_at.slice(5, 7)) / 12;
    x.push((yr - stats.yearMean) / stats.yearSd);
  } else if (term === 'placebo') {
    x.push(placeboOf(p.slug));
  }
  return x;
}

function valueTermStats(comps: SnapshotProtocol[], asOf: string) {
  const lns = comps.map((p) => Math.log(p.tvl_usd));
  const lages = comps.map((p) => {
    const age = ageDays(asOf, p.listed_at);
    return Math.log1p(age === null ? 365 : age);
  });
  const years = comps
    .filter((p) => p.listed_at !== null)
    .map((p) => Number(p.listed_at!.slice(0, 4)) + Number(p.listed_at!.slice(5, 7)) / 12);
  const g7s = comps.map((p) => (p.change_7d === null ? 0 : Math.min(120, Math.max(-60, p.change_7d)) / 100));
  const lchs = comps.map((p) => Math.log(p.chains.length || 1));
  const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;
  const sd = (v: number[]): number => {
    const m = mean(v);
    return Math.sqrt(v.reduce((s, x) => s + (x - m) * (x - m), 0) / v.length) || 1;
  };
  const counts = new Map<string, number>();
  for (const p of comps) counts.set(p.category ?? 'None', (counts.get(p.category ?? 'None') ?? 0) + 1);
  const cats = [...counts.entries()]
    .filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([c]) => c);
  return {
    lntvlMean: mean(lns),
    lntvlSd: sd(lns),
    lageMean: mean(lages),
    lageSd: sd(lages),
    yearMean: mean(years),
    yearSd: sd(years),
    g7Mean: mean(g7s),
    g7Sd: sd(g7s),
    lchMean: mean(lchs),
    lchSd: sd(lchs),
    cats,
  };
}

/** Ridge penalty for a value term's extra columns (the intercept and lnTVL are unpenalised). */
function valueTermLam(term: string, nExtra: number): number[] {
  const lam = term === 'year' ? 1.0 : 10.0;
  return [0, 0, ...new Array<number>(nExtra).fill(lam)];
}

function validateValue(comps: SnapshotProtocol[], asOf: string): Validation['value'] {
  const dated = comps.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const fit = fitValue(comps);
  // LOO (plain OLS, base model).
  const looPreds: number[] = [];
  const looActual: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const f = fitValue(train);
    looPreds.push(valueMedian(comps[i]!, f));
    looActual.push(comps[i]!.mcap_usd!);
  }
  const loo = medianMiss(looPreds, looActual);
  // Expanding walk-forward (dated comps only, train on the earlier ones, from n=20).
  const expPreds: number[] = [];
  const expActual: number[] = [];
  const flatExpPreds: number[] = [];
  for (let i = 20; i < dated.length; i++) {
    const train = dated.slice(0, i);
    const f = fitValue(train);
    expPreds.push(valueMedian(dated[i]!, f));
    expActual.push(dated[i]!.mcap_usd!);
    // The flat model: the training comps' MEDIAN multiple.
    const mults = train.map((p) => p.mcap_usd! / p.tvl_usd).sort((x, y) => x - y);
    const med = mults.length % 2 === 1 ? mults[(mults.length - 1) / 2]! : (mults[mults.length / 2 - 1]! + mults[mults.length / 2]!) / 2;
    flatExpPreds.push(dated[i]!.tvl_usd * med);
  }
  const expWf = medianMiss(expPreds, expActual);
  const flatExpWf = medianMiss(flatExpPreds, expActual);
  // WF>=2025 and yearWF.
  const train25 = comps.filter((p) => p.listed_at !== null && p.listed_at < '2025-01-01');
  const test25 = comps.filter((p) => p.listed_at !== null && p.listed_at >= '2025-01-01');
  const f25 = fitValue(train25);
  const wf2025 = medianMiss(
    test25.map((p) => valueMedian(p, f25)),
    test25.map((p) => p.mcap_usd!),
  );
  const flat25mults = train25.map((p) => p.mcap_usd! / p.tvl_usd).sort((x, y) => x - y);
  const flat25 = flat25mults.length % 2 === 1 ? flat25mults[(flat25mults.length - 1) / 2]! : (flat25mults[flat25mults.length / 2 - 1]! + flat25mults[flat25mults.length / 2]!) / 2;
  const flatWf2025 = medianMiss(
    test25.map((p) => p.tvl_usd * flat25),
    test25.map((p) => p.mcap_usd!),
  );
  const years = [...new Set(dated.map((p) => p.listed_at!.slice(0, 4)))].sort();
  const yearPreds: number[] = [];
  const yearActual: number[] = [];
  for (const y of years) {
    const train = dated.filter((p) => p.listed_at! < `${y}-01-01`);
    const test = dated.filter((p) => p.listed_at!.slice(0, 4) === y);
    if (train.length < 10 || test.length === 0) continue;
    const f = fitValue(train);
    for (const p of test) {
      yearPreds.push(valueMedian(p, f));
      yearActual.push(p.mcap_usd!);
    }
  }
  const yearWf = yearPreds.length > 0 ? medianMiss(yearPreds, yearActual) : NaN;
  // Range honesty: how many actual mcaps fall inside the lognormal P25-P75 / P10-P90.
  let in2575 = 0;
  let in1090 = 0;
  for (const p of comps) {
    const med = valueMedian(p, fit);
    const lo25 = med * Math.exp(-0.6745 * fit.sigma);
    const hi25 = med * Math.exp(0.6745 * fit.sigma);
    const lo10 = med * Math.exp(-1.2816 * fit.sigma);
    const hi10 = med * Math.exp(1.2816 * fit.sigma);
    if (p.mcap_usd! >= lo25 && p.mcap_usd! <= hi25) in2575++;
    if (p.mcap_usd! >= lo10 && p.mcap_usd! <= hi10) in1090++;
  }
  // Term gates: base+term, LOO + expWF + WF>=2025. A term is kept only when it lowers
  // the miss in LOO AND in the expanding walk-forward.
  const termDefs: { term: string; label: string }[] = [
    { term: 'cat', label: 'category (shrunk)' },
    { term: 'lch', label: 'chain count' },
    { term: 'g7', label: '7-day growth' },
    { term: 'lage', label: 'no-token age' },
    { term: 'year', label: 'vintage year' },
    { term: 'placebo', label: 'placebo (other\u2019s growth)' },
  ];
  const terms: ValueTermRow[] = [];
  let placebo = { loo: NaN, expWf: NaN };
  for (const { term, label } of termDefs) {
    // The term's features are standardised on the TRAINING set of each fit, never
    // on the full sample: the held-out row must not leak into its own scaling.
    const looP: number[] = [];
    const looA: number[] = [];
    for (let i = 0; i < comps.length; i++) {
      const train = comps.filter((_, j) => j !== i);
      const st = valueTermStats(train, asOf);
      const nExtra = valueTermFeatures(comps[0]!, asOf, term, st).length - 2;
      const lam = valueTermLam(term, nExtra);
      const rows: LinRow[] = train.map((p) => ({ x: valueTermFeatures(p, asOf, term, st), y: Math.log(p.mcap_usd! / p.tvl_usd) }));
      const beta = ridgeFit(rows, lam);
      const pred = comps[i]!.tvl_usd * Math.exp(ridgePredict(beta, valueTermFeatures(comps[i]!, asOf, term, st)));
      looP.push(pred);
      looA.push(comps[i]!.mcap_usd!);
    }
    const tLoo = medianMiss(looP, looA);
    const wfP: number[] = [];
    const wfA: number[] = [];
    const wf25P: number[] = [];
    const wf25A: number[] = [];
    for (let i = 20; i < dated.length; i++) {
      const train = dated.slice(0, i);
      const st = valueTermStats(train, asOf);
      const nExtra = valueTermFeatures(comps[0]!, asOf, term, st).length - 2;
      const lam = valueTermLam(term, nExtra);
      const rows: LinRow[] = train.map((p) => ({ x: valueTermFeatures(p, asOf, term, st), y: Math.log(p.mcap_usd! / p.tvl_usd) }));
      const beta = ridgeFit(rows, lam);
      wfP.push(dated[i]!.tvl_usd * Math.exp(ridgePredict(beta, valueTermFeatures(dated[i]!, asOf, term, st))));
      wfA.push(dated[i]!.mcap_usd!);
    }
    const st25 = valueTermStats(train25, asOf);
    const nExtra25 = valueTermFeatures(comps[0]!, asOf, term, st25).length - 2;
    const f25t = ridgeFit(
      train25.map((p) => ({ x: valueTermFeatures(p, asOf, term, st25), y: Math.log(p.mcap_usd! / p.tvl_usd) })),
      valueTermLam(term, nExtra25),
    );
    for (const p of test25) {
      wf25P.push(p.tvl_usd * Math.exp(ridgePredict(f25t, valueTermFeatures(p, asOf, term, st25))));
      wf25A.push(p.mcap_usd!);
    }
    const tExp = medianMiss(wfP, wfA);
    const t25 = medianMiss(wf25P, wf25A);
    if (term === 'placebo') placebo = { loo: tLoo, expWf: tExp };
    const status: ValueTermRow['status'] =
      term === 'placebo' ? 'rejected' : tLoo < loo && tExp < expWf ? 'kept' : 'not kept';
    terms.push({ term: label, loo: tLoo, expWf: tExp, wf2025: t25, status });
  }
  return {
    loo,
    expWf,
    wf2025,
    yearWf,
    flatExpWf,
    flatWf2025,
    p25_75: in2575 / comps.length,
    p10_90: in1090 / comps.length,
    n: comps.length,
    sigma: fit.sigma,
    multipleAt100m: fit.multipleAt100m,
    terms,
    placebo,
  };
}

// --- Odds validation ---------------------------------------------------------

function validateOdds(pop: SnapshotProtocol[], asOf: string): Validation['odds'] {
  const ys = pop.map(oddsOutcome);
  const full = fitOdds(pop, asOf);
  // LOO, warm-started from the full fit.
  const looPreds: number[] = [];
  for (let i = 0; i < pop.length; i++) {
    const train = pop.filter((_, j) => j !== i);
    const f = fitOdds(train, asOf, full.beta);
    looPreds.push(oddsProb(pop[i]!, f, asOf));
  }
  const loo = brierAuc(looPreds, ys);
  // Random 25% holdout, five seeds.
  const randBs: number[] = [];
  const randAs: number[] = [];
  for (let seed = 0; seed < 5; seed++) {
    const rng = mulberry32(1000 + seed);
    const idx = pop.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [idx[i], idx[j]] = [idx[j]!, idx[i]!];
    }
    const te = new Set(idx.slice(0, 130));
    const train = pop.filter((_, i) => !te.has(i));
    const test = pop.filter((_, i) => te.has(i));
    const f = fitOdds(train, asOf);
    const pr = test.map((p) => oddsProb(p, f, asOf));
    const r = brierAuc(pr, test.map(oddsOutcome));
    randBs.push(r.brier);
    randAs.push(r.auc);
  }
  // Expanding walk-forward over the dated protocols.
  const dated = pop.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : 1));
  const expPreds: number[] = [];
  const expYs: number[] = [];
  let warm: number[] | undefined;
  for (let i = 100; i < dated.length; i++) {
    const train = dated.slice(0, i);
    const f = fitOdds(train, asOf, warm);
    warm = f.beta;
    expPreds.push(oddsProb(dated[i]!, f, asOf));
    expYs.push(oddsOutcome(dated[i]!));
  }
  const expWf = brierAuc(expPreds, expYs);
  // WF>=2025.
  const train25 = dated.filter((p) => p.listed_at! < '2025-01-01');
  const test25 = dated.filter((p) => p.listed_at! >= '2025-01-01');
  const f25 = fitOdds(train25, asOf);
  const wf2025 = brierAuc(
    test25.map((p) => oddsProb(p, f25, asOf)),
    test25.map(oddsOutcome),
  );
  const base = ys.reduce((s, v) => s + v, 0) / ys.length;
  // Term gates by 10-fold CV, leaving one term out at a time. The odds spec has no
  // reduced-spec fitter in this file, so the gate is run by refitting on the same
  // spec with the term's columns removed from the design matrix: fitOddsMasked.
  const terms = oddsTermTable(pop, asOf);
  const placebo = oddsPlaceboCv(pop, asOf);
  return {
    looBrier: loo.brier,
    looAuc: loo.auc,
    randBrier: randBs.reduce((s, v) => s + v, 0) / randBs.length,
    randAuc: randAs.reduce((s, v) => s + v, 0) / randAs.length,
    expWfBrier: expWf.brier,
    expWfAuc: expWf.auc,
    wf2025Brier: wf2025.brier,
    wf2025Auc: wf2025.auc,
    flatBrier: base * (1 - base),
    baseRate: base,
    n: pop.length,
    terms,
    placebo,
  };
}

// --- Odds term table: refit without one term's columns -----------------------

/** Rebuild an odds fit with one named feature group removed from the design. */
function fitOddsMasked(pop: SnapshotProtocol[], asOf: string, drop: string | null, placebo: boolean): OddsFit {
  const stats = oddsStatsOf(pop);
  const rows = pop.map((p) => oddsFeatures(p, asOf, stats));
  const allNames = ['const', ...rows[0]!.names];
  const keep = allNames.map((n) => {
    if (drop === null) return true;
    if (drop === 'age') return !n.startsWith('age');
    if (drop === 'cat') return !n.startsWith('cat:');
    return n !== drop;
  });
  const names = allNames.filter((_, i) => keep[i]);
  const X: number[][] = rows.map((r) => [1, ...r.x].filter((_, i) => keep[i]));
  // The placebo is an extra column appended after the kept ones.
  const Xp: number[][] = placebo ? X.map((row, i) => [...row, placeboOf(pop[i]!.slug)]) : X;
  const namesP = placebo ? [...names, 'placebo'] : names;
  const y = pop.map(oddsOutcome);
  const lam = namesP.map((n, i) => (i === 0 ? 0 : n.startsWith('cat:') ? 3.0 : n === 'placebo' ? 0.3 : 0.3));
  const k = namesP.length;
  let beta = new Array<number>(k).fill(0);
  const base = y.reduce((s, v) => s + v, 0) / y.length;
  beta[0] = Math.log(base / (1 - base));
  for (let iter = 0; iter < 60; iter++) {
    const A: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const g: number[] = new Array<number>(k).fill(0);
    let maxStep = 0;
    for (let i = 0; i < Xp.length; i++) {
      const xi = Xp[i]!;
      let z = 0;
      for (let j = 0; j < k; j++) z += xi[j]! * beta[j]!;
      const pr = sigmoid(z);
      const w = Math.max(pr * (1 - pr), 1e-6);
      const r = y[i]! - pr;
      for (let a = 0; a < k; a++) {
        g[a] = g[a]! + xi[a]! * r;
        for (let b = a; b < k; b++) A[a]![b] = A[a]![b]! + w * xi[a]! * xi[b]!;
      }
    }
    for (let a = 0; a < k; a++) {
      g[a] = g[a]! - lam[a]! * beta[a]!;
      for (let b = a + 1; b < k; b++) A[b]![a] = A[a]![b]!;
      A[a]![a] = A[a]![a]! + lam[a]!;
    }
    const step = solveSPD(A, g);
    for (let j = 0; j < k; j++) {
      beta[j] = beta[j]! + step[j]!;
      maxStep = Math.max(maxStep, Math.abs(step[j]!));
    }
    if (maxStep < 1e-8) break;
  }
  // Predict with the masked design.
  const predict = (p: SnapshotProtocol): number => {
    const { x } = oddsFeatures(p, asOf, stats);
    const full = [1, ...x];
    const kept = full.filter((_, i) => keep[i]);
    const v = placebo ? [...kept, placeboOf(p.slug)] : kept;
    let z = 0;
    for (let j = 0; j < v.length; j++) z += beta[j]! * v[j]!;
    return sigmoid(z);
  };
  return { beta, names: namesP, stats, n: pop.length, predict } as OddsFit & { predict: (p: SnapshotProtocol) => number };
}

function cv10Masked(pop: SnapshotProtocol[], asOf: string, drop: string | null, placebo: boolean, seed: number): { brier: number; auc: number } {
  const rng = mulberry32(seed);
  const pos = pop.map((p, i) => i).filter((i) => oddsOutcome(pop[i]!) === 1);
  const neg = pop.map((p, i) => i).filter((i) => oddsOutcome(pop[i]!) === 0);
  for (let i = pos.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pos[i], pos[j]] = [pos[j]!, pos[i]!];
  }
  for (let i = neg.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [neg[i], neg[j]] = [neg[j]!, neg[i]!];
  }
  const folds: number[][] = Array.from({ length: 10 }, () => []);
  pos.forEach((ix, i) => folds[i % 10]!.push(ix));
  neg.forEach((ix, i) => folds[i % 10]!.push(ix));
  const preds = new Array<number>(pop.length).fill(0);
  for (let k = 0; k < 10; k++) {
    const te = new Set(folds[k]!);
    const train = pop.filter((_, i) => !te.has(i));
    const fit = fitOddsMasked(train, asOf, drop, placebo) as OddsFit & { predict: (p: SnapshotProtocol) => number };
    for (const i of folds[k]!) preds[i] = fit.predict(pop[i]!);
  }
  return brierAuc(preds, pop.map(oddsOutcome));
}

function oddsTermTable(pop: SnapshotProtocol[], asOf: string): OddsTermRow[] {
  const full = cv10Masked(pop, asOf, null, false, 7);
  const defs: { drop: string; label: string }[] = [
    { drop: 'lntvl', label: 'ln TVL (size)' },
    { drop: 'g7', label: '7-day growth' },
    { drop: 'cat', label: 'category' },
    { drop: 'versioned', label: 'versioned name' },
    { drop: 'age', label: 'age buckets' },
  ];
  const rows: OddsTermRow[] = [{ term: 'full model', cvBrier: full.brier, cvAuc: full.auc, status: 'kept' }];
  for (const { drop, label } of defs) {
    const r = cv10Masked(pop, asOf, drop, false, 7);
    rows.push({ term: `without ${label}`, cvBrier: r.brier, cvAuc: r.auc, status: r.brier > full.brier ? 'kept' : 'not kept' });
  }
  const placebo = cv10Masked(pop, asOf, null, true, 7);
  rows.push({ term: 'placebo (added)', cvBrier: placebo.brier, cvAuc: placebo.auc, status: 'rejected' });
  return rows;
}

function oddsPlaceboCv(pop: SnapshotProtocol[], asOf: string): { cvBrier: number; cvAuc: number } {
  const r = cv10Masked(pop, asOf, null, true, 7);
  return { cvBrier: r.brier, cvAuc: r.auc };
}

// ---------------------------------------------------------------------------
// The build: fit both models, score the board, validate, checksum, bootstrap.
// ---------------------------------------------------------------------------

export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  prob: number;
  expected_mcap_usd: number;
  multiple: number;
  age_bucket: string;
  verdict: 'FARM' | 'WATCH' | 'PASS';
  net: number;
  net_per_hour: number;
  hold_days: number;
  gross: number;
  fees: number;
  tbill: number;
  sensitivity: number[][];
  tbill_sensitivity: number[];
  rank_lo: number;
  rank_hi: number;
  farm_steps: string[];
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  validation: Validation;
  tbill_rate: number;
  deposit_usd: number;
  drop_share: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = valueComps(snapshot);
  const pop = oddsPop(snapshot);
  const vfit = fitValue(comps);
  const ofit = fitOdds(pop, snapshot.as_of);
  const chosen = boardProtocols(snapshot);

  // Score the board.
  const scored = chosen.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const prob = oddsProb(p, ofit, snapshot.as_of);
    const expected = valueMedian(p, vfit);
    const multiple = expected / p.tvl_usd;
    const implied = Math.max(1, Math.round(prob * expected));
    const plan = farmPlan(p, prob, multiple, age);
    return { p, age, prob, expected, multiple, implied, plan };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));

  // The checksum binds the board to this program: a hash of the canonical board
  // (rank, slug, implied, probability, expected mcap), computed here and printed
  // on the cover. Any hand-edited board would carry a checksum that does not match.
  const canonical = scored.map((s, i) => [i + 1, s.p.slug, s.implied, Math.round(s.prob * 1e6) / 1e6, Math.round(s.expected)]);
  const boardChecksum = createHash('sha256').update(JSON.stringify(canonical)).digest('hex');

  // Bootstrap rank ranges: 200 refits of both models on resampled training sets,
  // each rescoring the whole board. Fixed seed, so the ranges are identical on
  // every run.
  const rankRange = bootstrapRanks(snapshot, comps, pop, chosen, vfit, ofit);

  const board: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      prob: Math.round(s.prob * 10000) / 10000,
      expected_mcap_usd: Math.round(s.expected),
      expected_mcap_mean_usd: Math.round(valueMean(s.p, vfit)),
      multiple: Math.round(s.multiple * 10000) / 10000,
      age_bucket: ageBucketLabel(s.age),
    },
    farm: s.plan,
    farm_steps: farmSteps(s.p, s.age, s.plan),
  }));

  const counts = { farm: 0, watch: 0, pass: 0 };
  for (const r of board) {
    if (r.farm.verdict === 'FARM') counts.farm++;
    else if (r.farm.verdict === 'WATCH') counts.watch++;
    else counts.pass++;
  }

  const validation = validateAll(snapshot, comps, pop, boardChecksum, rankRange, counts, board);

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, 24)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - snapshot.watchlist.length,
    live_size: live.length,
    validation,
    tbill_rate: TBILL_RATE,
    deposit_usd: DEPOSIT_USD,
    drop_share: DROP_SHARE,
    rows: scored.map((s, i) => ({
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      age_days: s.age,
      implied_value_usd: s.implied,
      prob: s.prob,
      expected_mcap_usd: s.expected,
      multiple: s.multiple,
      age_bucket: ageBucketLabel(s.age),
      verdict: s.plan.verdict,
      net: s.plan.net,
      net_per_hour: s.plan.netPerHour,
      hold_days: s.plan.holdDays,
      gross: s.plan.gross,
      fees: s.plan.fees,
      tbill: s.plan.tbill,
      sensitivity: s.plan.sensitivity,
      tbill_sensitivity: s.plan.tbillSensitivity,
      rank_lo: rankRange.find((x) => x.slug === s.p.slug)?.lo ?? i + 1,
      rank_hi: rankRange.find((x) => x.slug === s.p.slug)?.hi ?? i + 1,
      farm_steps: board[i]!.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

function validateAll(
  snapshot: Snapshot,
  comps: SnapshotProtocol[],
  pop: SnapshotProtocol[],
  boardChecksum: string,
  rankRange: Validation['rankRange'],
  counts: Validation['counts'],
  board: BoardRow[],
): Validation {
  const value = validateValue(comps, snapshot.as_of);
  const odds = validateOdds(pop, snapshot.as_of);
  const totalImplied = board.reduce((s, r) => s + r.implied_value_usd, 0);
  return { value, odds, boardChecksum, rankRange, counts, totalImplied };
}

/** 200 bootstrap refits; returns the P5-P95 rank interval per board row. */
function bootstrapRanks(
  snapshot: Snapshot,
  comps: SnapshotProtocol[],
  pop: SnapshotProtocol[],
  chosen: SnapshotProtocol[],
  vfit: ValueFit,
  ofit: OddsFit,
): { slug: string; lo: number; hi: number }[] {
  const rng = mulberry32(20261207);
  const ranks = new Map<string, number[]>();
  for (const p of chosen) ranks.set(p.slug, []);
  for (let b = 0; b < 200; b++) {
    const compSample = Array.from({ length: comps.length }, () => comps[Math.floor(rng() * comps.length)]!);
    const popSample = Array.from({ length: pop.length }, () => pop[Math.floor(rng() * pop.length)]!);
    const vf = fitValue(compSample);
    const of = fitOdds(popSample, snapshot.as_of, ofit.beta);
    const scored = chosen
      .map((p) => {
        const prob = oddsProb(p, of, snapshot.as_of);
        const expected = valueMedian(p, vf);
        return { slug: p.slug, implied: Math.max(1, Math.round(prob * expected)) };
      })
      .sort((x, y) => y.implied - x.implied || (x.slug < y.slug ? -1 : 1));
    scored.forEach((s, i) => ranks.get(s.slug)!.push(i + 1));
  }
  void vfit;
  const out: { slug: string; lo: number; hi: number }[] = [];
  for (const p of chosen) {
    const rs = ranks.get(p.slug)!.sort((a, b) => a - b);
    const lo = rs[Math.floor(0.05 * rs.length)]!;
    const hi = rs[Math.min(rs.length - 1, Math.floor(0.95 * rs.length))]!;
    out.push({ slug: p.slug, lo, hi });
  }
  return out;
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
