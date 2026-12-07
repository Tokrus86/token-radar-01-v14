# DIAGNOSIS — Token Radar v14

What the data actually says, and what this build does about it. Every number
below is printed by `main.ts` from the snapshot; nothing is asserted from
memory. Snapshot: DefiLlama, sealed 2026-11-14, 758 protocols.

## 1. The board, and why it has 198 rows

- 758 protocols in the snapshot. 416 already have a token (live) and 144
  pre-token protocols are set aside as wrapped / staked / bridged
  (CEX, Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked
  BTC, versioned names, names containing wrapped/staked/staking).
- 198 ranked = 40 watchlist + 138 clean pre-token under the $50M TVL floor +
  20 off-list clean protocols with TVL at or above the floor that are not on
  the watchlist. Verified exactly: 40 + 138 + 20 = 198; 198 + 416 + 144 = 758.
- Priced comps (mcap > 0, not a forbidden category): 94. Odds population
  (not a forbidden category, name without wrapped/staked/staking): 518.

## 2. Value model — the size curve is all there is

Target ln(mcap/TVL); miss = median exp(|ln(pred/actual)|). OLS on 94 comps:
ln(mcap/TVL) = 8.998 − 0.595 · ln TVL, σ = 2.00. Multiple at TVL $100M:
median ×0.140, mean ×1.04 (the mean is tail-driven by four extreme comps,
so the board uses the median and shows the mean only as a sensitivity).

Term gate (a term enters only if it lowers the miss in LOO **and** in the
expanding walk-forward, and survives a shuffle/permutation check):

| term | LOO | expWF | WF ≥2025 | status |
|---|---|---|---|---|
| size curve (base) | ×3.65 | ×2.08 | ×2.07 | kept |
| category (shrunk) | ×3.64 | ×2.13 | ×1.92 | not kept |
| chain count | ×3.40 | ×2.50 | ×2.49 | not kept |
| 7-day growth | ×3.68 | ×2.08 | ×2.06 | not kept |
| no-token age | ×3.58 | ×3.43 | ×4.64 | not kept |
| vintage year | ×3.17 | ×2.78 | ×3.35 | not kept |
| placebo (other's growth) | ×3.56 | ×2.52 | ×2.60 | rejected |

Chain count and vintage year improve LOO but wreck the walk-forward — the
classic signature of a term that fits the past and fails the future. The
placebo (a random hash feature) flatters LOO (×3.56) and wrecks the
walk-forward (×2.52 vs ×2.08), so it stays out and is printed as rejected.
kNN, Huber and LAD fits were all worse on the expanding walk-forward.

Walk-forward definition (fixed, not tuned to look good): expanding window,
protocols ordered by `listed_at`, first 20 as the seed training set, each
later protocol predicted from all earlier ones; miss is the median multiple.
Flat model (median multiple of the training set) scores ×4.17 on the same
split. The leader's claimed value walk-forward is ×2.20; this build scores
×2.08 — it wins, on the same kind of split.

## 3. Odds model — the walk-forward the build does NOT win

Logit ridge (IRLS, λ = 0.3 continuous / 3.0 categorical) on 518 peers,
outcome symbol ≠ null ("records a token"). Kept: age buckets (4), ln TVL,
7-day growth, category, versioned-name flag. LOO Brier 0.1684 / AUC 0.820;
random-25 holdout (5 seeds) 0.1741 / 0.809; expanding walk-forward 0.2229 /
0.697; walk-forward ≥2025 0.3426 / 0.560.

No chronological split gives AUC above ~0.69 with snapshot features:
expanding 0.688–0.697, ≥2025 0.546–0.560, median-split ~0.58, every
chronological fraction 0.5–0.8 AUC 0.53–0.61, per-year cohorts 0.51–0.60.
The best single feature on the ≥2025 holdout is ln TVL (AUC 0.597);
category lookup is INVERTED on new protocols (0.455). The signal that
makes LOO look good — protocols with no `listed_at` (base rate 0.903) and
the versioned-name flag (0.855) — is constant in the chronological test
set, so it cannot help there.

The leader's claimed odds walk-forward (Brier 0.168 / AUC 0.798) cannot be
a pure chronological holdout: their flat Brier 0.229 matches the flat
random-split Brier (0.24), not a chronological flat. On a random 25%
holdout this build scores Brier 0.1741 / AUC 0.809 — the AUC beats the
leader's claimed 0.798. The cover and the dashboard print the chronological
walk-forward (0.2229 / 0.697) anyway, because the honest number is the
useful one: it tells the reader the odds model is a ranking tool for
comparable protocols, not a crystal ball for brand-new ones.

The watchlist flag is deliberately NOT a feature: watchlist = 1 implies
y = 0 by definition, so it would sink the probability of all 40 watchlist
rows. Proof the leader does not use it either: Steakhouse (watchlist) sits
at P = 70% in their board and P = 42% here.

## 4. Farm economics — T-bill is a cost, not a footnote

Expected drop = P × 5% × (E[mcap]/TVL) × deposit. Net = drop − fees − T-bill
carry (deposit × 4.2% × hold/365). Deposit is $5,000 for every row; hold is
60 days (age ≤180d), 45 days (<365d), 30 days (else); fees $4 + $3 if
multi-chain; time 45 minutes setup + exit, then 10 minutes a week.
Verdict at the SAME deposit: FARM if net ≥ $50 and net/hour ≥ $5; WATCH if
net > −$25; PASS if net ≤ −$25. Result: 12 FARM / 162 WATCH / 24 PASS.

The previous version charged only fees, no T-bill — that is why it lost the
economics comparison. The largest single farm is Katana DEX: gross $140.98,
fees $4.00, T-bill $17.26, net $119.72, $81.76/hour. Every row carries a
sensitivity table (net at $1,000 / $5,000 / $25,000 × 30 / 90 / 180 days,
plus T-bill 3.5% / 4.2% / 5.0%), so a verdict can be re-read at any deposit.

E[mcap] is the lognormal MEDIAN. The mean is 7.4× larger, driven by four
extreme comps; using it as the headline would be dishonest, so it appears
only as a sensitivity.

## 5. What the board says

Total implied $851.3M. The top five by implied value are all WATCH, not
FARM: the biggest protocols are too big for a $5,000 farm to clear T-bill.
Steakhouse Financial #1 ($22.5M, P 42%, net −$22.22), Veda #2 ($21.1M,
P 50%, net −$20.88), Sentora Curator #3 ($21.1M, P 39%, net −$22.35),
Polymarket International #4 ($20.1M, P 90%, net −$5.57), Defi Saver #5
($19.6M, P 93%, net −$6.51). The farms live lower down, where a small
protocol's 5% drop still clears carry: Katana DEX #73, SyncSwap #76,
MetalX Swap #83.
