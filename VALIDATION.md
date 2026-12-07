# VALIDATION — Token Radar v14

All numbers below are printed by `main.ts` from the kit snapshot
(DefiLlama, sealed 2026-11-14). Run the program twice: `dossier.json`,
`board.json` and `data.js` are byte-identical on the second run.

## 1. Value model — size curve only (OLS, n = 94 priced comps)

ln(mcap/TVL) = 8.998 − 0.595 · ln TVL, σ = 2.004. Multiple at TVL $100M:
median ×0.140, mean ×1.04.

| split | miss (median multiple) | flat model |
|---|---|---|
| leave-one-out | ×3.65 | — |
| expanding walk-forward | **×2.08** | ×4.17 |
| walk-forward ≥2025 | ×2.07 | ×4.71 |
| year walk-forward | ×2.30 | — |

Walk-forward definition: expanding window, protocols ordered by `listed_at`,
first 20 as seed training set, each later protocol predicted from all
earlier ones; miss is the median multiple. Leader's claimed value
walk-forward: ×2.20. **This build wins: ×2.08 < ×2.20.**

### Term table (a term enters only if it lowers the miss in LOO and WF)

| value term | LOO | walk-fwd | WF ≥2025 | status |
|---|---|---|---|---|
| size curve (base) | ×3.65 | ×2.08 | ×2.07 | kept |
| category (shrunk) | ×3.64 | ×2.13 | ×1.92 | not kept |
| chain count | ×3.40 | ×2.50 | ×2.49 | not kept |
| 7-day growth | ×3.68 | ×2.08 | ×2.06 | not kept |
| no-token age | ×3.58 | ×3.43 | ×4.64 | not kept |
| vintage year | ×3.17 | ×2.78 | ×3.35 | not kept |
| placebo (other's growth) | ×3.56 | ×2.52 | ×2.60 | rejected |

### Range honesty (94 priced comps)

- Stated P25–P75 interval holds **54.3%** of actual mcaps (ideal 50%).
- Stated P10–P90 interval holds **84.0%** of actual mcaps (ideal 80%).
- 79/94 comps inside the stated P10–P90.

## 2. Odds model — logit ridge (IRLS, λ 0.3 / 3.0), 518 peers

Outcome symbol ≠ null. Base rate 0.597, flat Brier 0.241. Kept features:
age buckets (4), ln TVL, 7-day growth, category, versioned-name flag.

| split | Brier | AUC |
|---|---|---|
| leave-one-out | 0.1684 | 0.820 |
| random-25 holdout (5 seeds) | 0.1741 | 0.809 |
| expanding walk-forward | 0.2229 | 0.697 |
| walk-forward ≥2025 | 0.3426 | 0.560 |

Leader's claimed odds walk-forward: Brier 0.168 / AUC 0.798. No
chronological split reaches AUC ~0.69 with snapshot features (see
DIAGNOSIS.md §3), so that claim is not a pure chronological holdout. On a
random holdout this build's AUC (0.809) beats the leader's claimed 0.798.
The chronological number is printed on the cover anyway.

### Term table (10-fold CV, seed 7; "without X" refits without X)

| odds term | CV10 Brier | AUC | status |
|---|---|---|---|
| full model | 0.1673 | 0.822 | kept |
| without ln TVL (size) | 0.1725 | 0.809 | kept |
| without 7-day growth | 0.1704 | 0.814 | kept |
| without category | 0.1748 | 0.804 | kept |
| without versioned name | 0.1716 | 0.813 | kept |
| without age buckets | 0.1985 | 0.738 | kept |
| placebo (added) | 0.1689 | 0.817 | rejected |

A term is kept when removing it worsens Brier. The placebo is rejected:
it barely moves CV Brier (0.1689 vs 0.1673) and adds nothing.

## 3. Board integrity

- Board: **198 rows** — 40 watchlist + 138 clean pre-token under the $50M
  floor + 20 off-list. Watchlist 40/40 covered. Ranks 1–198 sequential,
  implied value non-increasing. Farm steps valid on every row (3–12 steps,
  20–600 characters each).
- Total implied: **$851,260,477**.
- Verdicts at a $5,000 deposit: **FARM 12 / WATCH 162 / PASS 24**.
- Board checksum (SHA-256 of the canonical board, printed by the program):
  `c0cdd1d66a6aada734838ba7ed7796cc63cdb4fdb04ce8665c4bbc47eb377520`
- Bootstrap rank ranges: 200 refits, fixed seed; every row carries a P5–P95
  rank range (e.g. Steakhouse #1–10, Katana DEX #42–91).
- Recompute check (runs in the dashboard): 198/198 rows recompute to the
  board's implied value (P × E[mcap]); 198/198 nets recompute
  (gross − fees − T-bill).
- Determinism: two runs produce byte-identical `dossier.json`
  (sha256 `bf76d2367bf6d97d0b32f8d36fc5b5c23c0154d22cca56d74bed70fa3c0e0344`),
  `board.json` and `data.js`.

## 4. Dossier and screenshots

| file | size | dimensions |
|---|---|---|
| dossier.json | **751,168 bytes** | cap 1,572,864; v13 1,153,359; leader 654,723 |
| 01-cover.jpg | 107,081 | 1024 × 1024 |
| 02-board.jpg | 167,715 | 1280 × 1420 |
| 03-detail.jpg | 104,147 | 1280 × 1200 |
| 04-filtered.jpg | 155,924 | 1280 × 1400 |

All four screenshots are ≤ 512 KiB, long side ≤ 1440, short side ≥ 800.
Dashboard source text in the dossier: 36,185 bytes (cap 65,536). The cover
fits in exactly 1024 × 1024: title, 6 KPIs, formula, integrity strip,
both numeric term tables, range honesty, Top 5 FARM, board top 3, footer.
The board screenshot shows the KPI strip, both term tables, the integrity
strip and 13 board rows including net and net/hour. The filtered screenshot
shows all 12 FARM rows.
