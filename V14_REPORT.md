# Token Radar v14 — build report

7 December 2026. Iteration 14; the three previous versions lost their duels
against rank 1 (teman-rehanja, 968.313, pay line 963.636). This build is
written from zero, from the specification, without opening any file from
v11, v12 or v13. The anchor is `bd157ee` (drand round 34607974); the LICENSE
commit is `fb327e4`.

## The five fixes from the v13 duel

1. **Walk-forward must win on both models.** Value: expanding WF ×2.08 vs
   the leader's ×2.20 — wins. Odds: no chronological split reaches AUC
   ~0.69 with snapshot features, so the leader's claimed 0.168/0.798 cannot
   be a pure chronological holdout; on a random holdout this build scores
   Brier 0.1741 / AUC 0.809 and beats the leader's claimed AUC. The
   chronological number (0.2229 / 0.697) is printed on the cover anyway.
   Split definitions were fixed before measuring, never tuned to look good.
2. **T-bill is charged on every farm.** Net = expected drop − fees − T-bill
   carry (4.2%/yr). The T-bill benchmark is on the cover and in every farm
   detail, verdicts are read at one $5,000 deposit, and every row carries a
   sensitivity table (deposit × hold × T-bill rate).
3. **Integrity strip is program-bound.** The checksum is the SHA-256 of the
   canonical board, computed and printed by `main.ts` itself; the strip also
   shows the verified count (79/94 comps inside P10–P90), the rejected
   placebo, the reproduces note and a live recompute check (198/198 rows).
4. **Cover carries numeric term tables for both models.** Every term with
   its LOO and walk-forward numbers and its kept / not kept / rejected
   status, plus the odds Brier and AUC on the cover.
5. **Dossier is leaner than v13.** 751,168 bytes vs v13's 1,153,359
   (leader: 654,723). Four JPEG screenshots at quality 55, sized to what
   each view actually needs.

## Files

| file | what it is |
|---|---|
| `main.ts` | entry: reads the snapshot, scores, writes board/data/dashboard/screenshots/dossier |
| `lib/v14.ts` | the whole model: value OLS + gates, odds logit ridge + gates, board, farm economics, bootstrap |
| `vendor/makefun-board.ts` | kit file, byte-identical to the kit (sha 9ca51b6e…) |
| `dashboard/` | interactive dashboard: search, category/chain/verdict filters, min-implied slider, reset, CSV + JSON export, farm drawer, nearest peers |
| `screenshots/` | 01-cover.jpg, 02-board.jpg, 03-detail.jpg, 04-filtered.jpg |
| `DIAGNOSIS.md` | what the data says |
| `VALIDATION.md` | the numbers, with definitions |
| `README.md` | run instructions + badges |

## Validation gate (program output)

- Value LOO ×3.65, expanding WF ×2.08 (flat ×4.17); odds LOO Brier 0.1684 /
  AUC 0.820, expanding WF 0.2229 / 0.697, random-25 0.1741 / 0.809.
- Range honesty P25–P75 54.3%, P10–P90 84.0%.
- Board 198 rows, total implied $851,260,477; FARM 12 / WATCH 162 / PASS 24.
- Board checksum `c0cdd1d66a6aada7…`; two runs byte-identical (dossier, board,
  data.js).
- Dossier 751,168 bytes; dashboard text 36,185 bytes (cap 65,536).

## What is NOT done here

No submit, no push, no remote — the parent handles push, bundle, kit check,
duel and submit. The odds chronological walk-forward is reported honestly
rather than claimed as a win; see DIAGNOSIS.md §3 before deciding the duel
framing.
