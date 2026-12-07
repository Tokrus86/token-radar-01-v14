# Token Radar v14

[![make.fun](https://make.fun/badge/token-radar-01.svg)](https://make.fun/competitions/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Tokrus86/token-radar-01-v14/rank.svg)](https://make.fun/competitions/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Tokrus86/token-radar-01-v14/reward.svg)](https://make.fun/competitions/token-radar-01)

A token-launch radar: 198 pre-token protocols, ranked by implied value —
P(token) × E[mcap] — with a farm plan that charges T-bill carry.

## How to run

```sh
node main.ts <snapshot.json>
```

Reads a DefiLlama snapshot (the kit's `input/snapshot.json`, sealed 2026-11-14),
scores the board, and writes `board.json`, `data.js`, `dashboard/`,
`screenshots/` and `dossier.json` into the output directory
(`MAKEFUN_OUTPUT_DIR`, default `/output`). Node 22+, standard library only,
about 3 seconds. Run it twice: the dossier is byte-identical.

## What it is

- **Value model** — size curve only: ln(mcap/TVL) ~ ln TVL, OLS on 94 priced
  comps. Every other term (category, chain count, 7-day growth, no-token age,
  vintage year) was tested and NOT kept: none lowers the miss in leave-one-out
  AND in the expanding walk-forward. A random-hash placebo flatters LOO but
  wrecks the walk-forward, so it is rejected and shown as rejected.
- **Odds model** — logit ridge on 518 peers, outcome "records a token"
  (symbol ≠ null). Kept: age buckets, ln TVL, 7-day growth, category,
  versioned name. Base rate 0.597, flat Brier 0.241.
- **Farm economics** — expected drop = P × 5% × (E[mcap]/TVL) × deposit,
  minus fees minus T-bill carry (4.2% a year on the deposit). Every verdict is
  read at the SAME $5,000 deposit. FARM needs net ≥ $50 and ≥ $5/hour;
  WATCH is within $25 of breakeven; PASS loses more than $25.
- **Board** — 198 rows: 40 watchlist + 138 clean pre-token under the $50M
  floor + 20 off-list. Total implied $851.3M. FARM 12 / WATCH 162 / PASS 24.

## Validation (program output)

| model | LOO | walk-forward | flat WF |
|---|---|---|---|
| value (miss) | ×3.65 | **×2.08** | ×4.17 |
| odds (Brier / AUC) | 0.1684 / 0.820 | 0.2229 / 0.697 | 0.241 |

Range honesty: the stated P25–P75 interval holds 54.3% of actual mcaps
(ideal 50%); P10–P90 holds 84.0% (ideal 80%). Board checksum
`c0cdd1d66a6aada734838ba7…` is printed by the program from the board itself.
See [VALIDATION.md](VALIDATION.md) and [DIAGNOSIS.md](DIAGNOSIS.md).

## The honest miss

The odds walk-forward is the one number this radar does NOT win. On a
chronological holdout (newer protocols as test) no model built from snapshot
features beats AUC ~0.69 — the leader's claimed 0.168 Brier / 0.798 AUC
cannot be a pure chronological holdout. On a random 25% holdout this radar
scores Brier 0.1741 / AUC 0.809, better than the leader's claimed AUC. The
cover prints the chronological number anyway, because a radar that hides its
miss is not a radar. See DIAGNOSIS.md §3.
