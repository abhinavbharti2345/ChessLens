---
type: audit
project: ChessLens
domain: Algorithms & Accuracy
status: complete
updated: 2026-12-29
baseline_commit: 280d370
branch: agy/phase5-analysis-accuracy
---

# ChessLens — Phase 5A Analysis Accuracy, Classification & EPR Audit

> [!important] Audit Scope & Provenance
> **Baseline Audited:** `integration/phase4-baseline` (`280d370`)  
> **Corpus Benchmark:** 8 diverse PGNs (280 plies) evaluated with Stockfish 19 WASM (`lite` and `full`) + shared AGY telemetry (`tools/benchmark-monitor/runs/`).  
> **Fair Comparison Disclaimer:** Higher-budget Stockfish 19 Full (`depth=20`, fresh `ucinewgame` per position) is used as a stronger reference point, not infallible ground truth. ChessLens establishes its own transparent classification methodology and does not attempt to reverse-engineer proprietary third-party ratings/CAPS formulas.

---

## 1. Documented Formulas & Thresholds

All thresholds are centralized in `packages/shared-config/src/index.ts` (`ANALYSIS_THRESHOLDS`), and core math lives in `packages/analysis-core/src/index.ts` and `packages/engine-core/src/index.ts`.

### 1.1 Score Normalization & Win Probability
- **Centipawn clamp:** `CP_CLAMP = 1500` (`[-1500, +1500]`).
- **White Win Probability (`scoreToWhiteWinProbability`):**
  $$\text{Win\%}_{\text{White}}(cp) = \frac{100}{1 + e^{-0.00368208 \cdot \text{clamp}(cp, -1500, 1500)}}$$
  - `mate > 0` (mate for White) $\rightarrow 100.0$; `mate < 0` $\rightarrow 0.0$; `mate === 0` $\rightarrow 50.0$.
  - Side-normalized Win%: $\text{Win\%}_{\text{b}} = 100 - \text{Win\%}_{\text{White}}$.
- **Centipawn Equivalence (`scoreToCentipawnEquiv`):**
  - `cp`: $\text{clamp}(cp, -1500, 1500)$.
  - `mate`: $\text{clamp}(\text{sign}(M) \cdot (10000 - 10 \cdot \min(|M|, 99)), -1500, 1500)$ — collapses all mates to $\pm 1500$.
- **Per-Move Loss:**
  - $\text{WPL} = \max(0, \text{Win\%}_{\text{before}} - \text{Win\%}_{\text{after}})$
  - $\text{CPL} = \max(0, cp_{\text{before}} - cp_{\text{after}})$ (mover perspective)

### 1.2 Per-Move & Aggregate Game Accuracy
- **Per-Move Accuracy (`computeMoveAccuracy`):**
  $$\text{Acc}_i = \text{clamp}\left(103.1668 \cdot e^{-0.04354 \cdot \text{WPL}_i} - 3.1668,\ 0,\ 100\right)$$
  - `book` and `forced` (`legalMoveCount === 1`) plies receive `accuracy = 100` in `analyzePly`.
- **Game Accuracy (`computeGameAccuracy`):**
  $$\text{GameAccuracy}_S = \text{round}_1\left(\frac{A_S + H_S}{2}\right), \quad H_S = \frac{n}{\sum_{i=1}^n \frac{1}{\max(1.0, \text{Acc}_i)}}$$
  - *Audit Finding:* Despite the prior JSDoc comment calling it "volatility-weighted", `computeGameAccuracy` uses an unweighted arithmetic/harmonic blend `(A + H) / 2`.
  - *Book/Forced Filtering Bug Found & Fixed:* `docs/ANALYSIS_ALGORITHMS.md §3.1` specifies computing accuracy over non-Book, non-Forced moves, whereas `useGameReviewStore.ts` passed all plies (inflating accuracy by $+1.2$ to $+4.8$ percentage points in book-heavy or forced-heavy games). Fixed in Phase 5A to filter out `book` and `forced` plies unless all moves for that side are book/forced.

### 1.3 Move Classification Priority & Thresholds

| Priority | Classification | Trigger Condition (`packages/analysis-core/src/index.ts`) |
|---:|---|---|
| 1 | `book` | `isBook === true` (`ply <= detectedOpening.bookPlies`) |
| 2 | `forced` | `legalMoveCount === 1` |
| — | *(mate overrides)* | Walking into forced mate when `winBefore >= 20` $\rightarrow$ `blunder`; losing forced mate $\rightarrow$ `inaccuracy` (`winAfter >= 93`), `mistake` (`>= 85`), else `blunder`; delaying forced mate (`!isBestMove`) handled explicitly without returning `best`. |
| 3 | `brilliant` | `isSacrifice && WPL <= 1.5 && winBefore < 92.0 && winAfter >= 25.0` |
| 4 | `great` | `isBestMove && WPL <= 1.0 && pvGapWpl >= 10.0` (from `MultiPV 1` vs `MultiPV 2`) |
| 5 | `best` | `isBestMove \|\| (WPL <= 0.5 && CPL <= 10)` |
| 6 | `excellent` | `WPL <= 2.0` |
| 7 | `good` | `WPL <= 5.0` |
| 8 | `inaccuracy` | `WPL <= 10.0` |
| 9 | `mistake` | `WPL <= 20.0` |
| 10 | `blunder` | `WPL > 20.0` |

### 1.4 Estimated Performance Rating (EPR)
$$\text{EPR}_S = \text{round}\left(\text{clamp}\left(R_{\text{opp}} + 400 \cdot (W_S - 0.5) \cdot 0.5 + (\text{GameAccuracy}_S - 75) \cdot 12,\ 400,\ 3000\right)\right)$$
where $R_{\text{opp}}$ defaults to `1500` if omitted and $W_S \in \{1, 0.5, 0\}$.

---

## 2. Audit Findings: Confirmed Bugs vs Algorithm Limitations

### A. Confirmed Correctness Bugs (Fixed in Phase 5A)

| ID | Component | Confirmed Bug | Root Cause & Verification | Fix Applied in Phase 5A |
|---|---|---|---|---|
| **B1** | `StockfishWasmAdapter.ts` | Terminal checkmate & stalemate positions (`bestmove (none)`) hung forever | `parseBestMoveLine('bestmove (none)')` returned `null`, so `if (bestMoveUci)` never settled on terminal boards (`6/8` corpus games hit `bestmove (none)` on the final ply). | Settle `line.startsWith('bestmove ')` when `(none)`, inferring `isCheckmate` (`±M1`) or draw (`0 cp`) via `chess.js`. Regression test added. |
| **B2** | `analysis-core` (`analyzePly`) | `'brilliant'` was mathematically unreachable (`0/280` across entire corpus) | `sideMatDelta` compared `fenBefore` vs `fenAfter` in 1 half-move; a player's own legal move can only add or preserve material (`>= 0`), never lose `<= -100`. | Added `detectMaterialSacrifice` in `chess-core` + `isMaterialSacrifice` in `analysis-core` checking PV capture chains and offered/newly-exposed pieces. Regression test added. |
| **B3** | `analysis-core` (`classifyMove`) | Delayed forced mates & forced mate defenses had off-by-one tolerance | Defending mate (`-M2 -> -M1`) checked `afterDist >= beforeDist - 1` (calling faster mate `'good'`); attacking mate (`M2 -> M3`) checked `afterDist > beforeDist + 1` (calling total M4 `'excellent'`). | Updated defense check to `afterDist >= beforeDist` and attacking check to `afterDist > beforeDist` (retaining 1-move horizon slack `M3 -> M3` per existing test). Regression tests added. |
| **B4** | `useGameReviewStore.ts`, `EvaluationGraph.tsx` | Forced-move boundary positions injected fake `0.0` eval spikes; `Area` fill ignored zero axis | `computeRequiredEvalPlies` skipped forced moves, leaving consecutive/terminal forced plies missing from `evalsByPly` and falling back to `neutralEval(0.0)`; `<Area>` lacked `baseValue={0}`. | `resolveFallbackEvalAfter` carries forward `evalBefore` for skipped forced moves (unless checkmate/draw); `<Area baseValue={0} />` added. Regression test added. |
| **B5** | `useGameReviewStore.ts` | Book and forced moves (`100%`) inflated `GameAccuracy` | `computeSummaryStats` averaged all plies despite `ANALYSIS_ALGORITHMS.md §3.1` specifying non-Book, non-Forced moves. | `computeReviewSummaryStats` filters out `book` and `forced` plies when evaluated moves exist. Regression test added. |
| **B6** | `AccuracySummaryCards.tsx`, `GameReview/index.tsx` | Uncalibrated EPR presented as `"Est. EPR"` even on unrated games or `< 5`-move samples | `computeEstimatedPerformanceRating` defaulted missing `opponentElo` to `1500` (e.g., Play vs Bot leaves user Elo `undefined`, giving bot `1500`-anchored EPR) and computed ratings on 1–4 moves. | Relabeled as `"Exp. EPR"` with explanatory tooltip and displays `"Exp. EPR: N/A"` when opponent Elo is missing or `< 5` non-book/non-forced moves exist. UI test added. |

### B. Documented Design & Calibration Limitations (Deferred to Phase 5B Proposals)

1. **Why Example Low-Elo Games Display EPR `400` for Both Players:**
   - The EPR offset `(GameAccuracy - 75) * 12` assumes `75%` accuracy is the rating-neutral baseline at *every* Elo tier.
   - Example from a real game (`M3STAA (320) vs Zer1x_04 (265)`, `1-0`, White `52.0%`, Black `49.7%`):
     - White: $265 + 100 + (52.0 - 75)\times 12 = 89 \xrightarrow{\text{clamp}} 400$
     - Black: $320 - 100 + (49.7 - 75)\times 12 = -83.6 \xrightarrow{\text{clamp}} 400$
   - Even at `600` Elo with `55%` accuracy, a losing player evaluates to `400 - 240 + 200 -> 400` after clamping. Conversely, a quiet `98%` GM draw (`2710 vs 2695` in `master_qgd_draw`) inflates both players to `2969 / 2987` (`+275` Elo).
   - **Recommendation:** Treat current EPR strictly as an experimental heuristic (`Exp. EPR`). Replace the flat `75%` pivot in Phase 5B only if empirically calibrated against a multi-bracket player-rating corpus, or remove numeric EPR for uncalibrated brackets.
2. **Score Saturation & Mate Equivalence (`CP_CLAMP = 1500`):**
   - `scoreToCentipawnEquiv` clamps both `+M1` and `+1500 cp` to `1500`, so losing a rook/queen from `+2500` down to `+1600` yields `WPL = 0`, `CPL = 0`, and `'best'`. `EvaluationGraph.tsx` clamps further to `[-1000, +1000]`.
3. **`'great'` Move Over-Triggering (`25 / 280 = 8.9%` in Reference):**
   - Any best move with `pvGapWpl >= 10` qualifies as `'great'`, including trivial recaptures (e.g., `19...fxe6` in QGD, `9.cxb4`, `20.Kxa2`), trivial `mate-in-1` finishes (`7.Nd5#`, `17.Rd8#`), and already-crushing positions (`Win% >= 92%`). Excluding trivial recaptures and mate-in-1 finishes is a strong Phase 5B refinement.
4. **Opening Book Coverage (`packages/chess-core/src/openings.ts`):**
   - Only 16 hardcoded SAN sequences exist (`e4 e5 Nf3 Nc6 Bc4/Bb5` etc.). Common openings like `1. e4 e5 2. f4` (King's Gambit), `1. e4 e5 2. Nf3 d6` (Philidor), or transpositions receive `bookPlies = 0`.
   - For skipped book plies `1..bookPlies-1`, `evalBefore`/`evalAfter` remain `0.0` in stored `AnalyzedPly` arrays (whereas real engine evals on Najdorf plies 1–10 ranged `+21` to `+34 cp`).
5. **Position Cache Keys & Horizon Semantics (`positionCacheRepository.ts`):**
   - Keys use `${normalizedFen}::${engineVariant}::mpv${multipv}` (`normalizeFen` uses fields 1–4 only), omitting 50-move halfmove clock proximity and threefold-repetition history.
   - Live analysis (`multipv = 3` or `5`) and Game Review (`reviewMultipv = min(multipv, 2)`) write separate cache entries (`::mpv3` vs `::mpv2`), preventing cache sharing across tabs unless unified or sliced.
6. **Symmetry & Move Alignment Check:**
   - Mathematical Win% and Accuracy curves are strictly White/Black symmetric (`pos(-cp) === 100 - pos(+cp)`).
   - `EvaluationGraph.tsx` plots 1 point per played ply (`1..N`) from White's perspective; summary tier counts sum cleanly per player to total PGN moves. Note: `<ReferenceLine x={currentPly - 1}>` assumes contiguous `ply = 1..N` indexing without explicit `<XAxis dataKey="ply">`.

---

## 3. Independent Reference Benchmark (8 Games, 280 Plies)

Corpus (`tests/fixtures/accuracy-audit-corpus.json`):
1. `low_elo_checkmate` (65 plies, 320 vs 265, ends `#`)
2. `club_kings_gambit_tactical` (61 plies, 1240 vs 1210, Muzio sac + delayed mate `#`)
3. `morphy_opera_brilliancy` (33 plies, 2450 vs 2050, `10. Nxb5` / `13. Rxd7` / `16. Qb8+`, `#`)
4. `legal_trap_queen_sac` (13 plies, 1620 vs 1580, `5. Nxe5`, forced `6...Ke7`, `#`)
5. `najdorf_sharp_middlegame` (49 plies, 2320 vs 2300, 10 book plies + sharp tactics)
6. `master_qgd_draw` (41 plies, 2710 vs 2695, quiet draw)
7. `endgame_promotion_checkmate` (13 plies, 1850 vs 1820, `e8=Q` + forced defense + `#`)
8. `unrated_short_stalemate` (5 plies, unrated, ends in true stalemate)

### 3.1 Agreement vs `ref_full_d20` (`SF19-full d=20`, Fresh Hash, All Plies)

| Stage | Variant & Config | Wall Time | Classification Agreement vs Ref | Exact / Total | Mean \|Acc% Diff\| |
|---|---|---:|---:|---:|---:|
| `ref_full_d20` | Full `d=20`, Fresh TT, 8w | 402.1s | 100.00% | 280 / 280 | 0.00 |
| `std_full_d18` | Full `d=18`, Chunks, 8w | 151.4s | 83.57% | 234 / 280 | 0.39 |
| `std_lite_d18_run1` | Lite `d=18`, Chunks, 8w | 123.4s | 78.57% | 220 / 280 | 0.68 |
| `std_lite_d18_run2` | Lite `d=18`, Chunks, 8w (Repeat) | 117.3s | 78.57% | 220 / 280 | 0.68 |
| `quick_lite_d12` | Lite `d=12`, Chunks, 8w | 9.2s | 69.29% | 194 / 280 | 1.87 |

- **Run-to-Run Consistency (`std_lite_d18_run1` vs `run2`):** **100.00% (280 / 280 identical classifications)** under deterministic 1-thread-per-worker fixed depth.
- **Terminal Positions (`bestmove (none)`):** All 5 stages encountered `6` terminal positions (`5` checkmates + `1` stalemate).

### 3.2 Pre-Fix Confusion Matrix (`ref_full_d20` rows vs `std_lite_d18_run1` columns)

| Reference \ `std_lite_d18` | Best | Great | Excellent | Good | Inacc. | Mistake | Blunder | Book | Forced |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Best (135)** | **112** | 5 | 14 | 4 | 0 | 0 | 0 | 0 | 0 |
| **Great (25)** | 1 | **24** | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| **Excellent (36)** | 8 | 0 | **18** | 10 | 0 | 0 | 0 | 0 | 0 |
| **Good (21)** | 2 | 0 | 5 | **12** | 2 | 0 | 0 | 0 | 0 |
| **Inaccuracy (13)** | 1 | 0 | 2 | 2 | **8** | 0 | 0 | 0 | 0 |
| **Mistake (10)** | 0 | 0 | 0 | 0 | 3 | **7** | 0 | 0 | 0 |
| **Blunder (17)** | 0 | 0 | 0 | 0 | 0 | 1 | **16** | 0 | 0 |
| **Book (14)** | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **14** | 0 |
| **Forced (9)** | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | **9** |

- **Blunder Recall:** `16/17` (1 edge case moved between `Blunder` and `Mistake`); severe tactical errors remain highly stable at `d=18`, whereas fine `Best / Excellent / Good` boundaries (`0.5 / 2.0 / 5.0 WPL`) account for most shifts (`Lite` vs `Full` + `d=18` vs `d=20`).
- **Pre-Fix vs Post-Fix Brilliant Detection (`std_lite_d18`, `101.6s` post-fix):**
  - **Pre-Fix:** `0` Brilliant moves across all `280` plies (`Morphy 10. Nxb5` $\rightarrow$ `Great`, `Legal 5. Nxe5` $\rightarrow$ `Best`, `Muzio 5. O-O` $\rightarrow$ `Best`).
  - **Post-Fix:** `6` Brilliant moves detected with `0` false positives in `low_elo_checkmate`, `endgame_promotion_checkmate`, or `unrated_short_stalemate`:
    - `club_kings_gambit_tactical`: `5. O-O` (Muzio knight sac, `WPL = 0.00`), `25. Rxf4` (rook-defender exchange sac, `WPL = 0.00`)
    - `morphy_opera_brilliancy`: `10. Nxb5` (classic knight sac, `WPL = 0.00`)
    - `legal_trap_queen_sac`: `5. Nxe5` (Queen sac exposing `Qd1`, `WPL = 0.00`)
    - `najdorf_sharp_middlegame`: `16. Nbd4` (thematic Najdorf knight sac, `WPL = 0.00`)
    - `master_qgd_draw`: `18. Nd4` (tactical pin sac allowing `cxd4 -> Nxe6/Bg4`, `WPL = 1.01`)

---

## 4. Test Count Investigation: 57 vs 58 Web Tests

Why `integration/phase4-baseline` (`280d370`) reported **57 web tests** instead of the **58 web tests** previously reported on the main working tree:
- On `280d370`, `apps/web/tests/puzzleRepository.test.ts` contains **1 test** (`extracts easy, medium, and hard puzzles matching userSide`).
- The **58th test** (`deletes a single created puzzle or all puzzles for a game` in `puzzleRepository delete helpers`) belongs to the uncommitted "Delete Created Puzzle" changes preserved in the root working tree outside `integration/phase4-baseline`.
- After adding Phase 5A regression tests (`StockfishWasmAdapter.test.ts` +1, `AccuracySummaryCards.test.tsx` +1, and expanded `useGameReviewStore.test.ts` +2), this Phase 5A branch (`agy/phase5-analysis-accuracy`) runs **61 web tests** (`29` files) and **29 package tests** (`5` files: `engine-core` 7, `chess-core` 4, `analysis-core` 18).

---

## 5. Proposed Phase 5B Scope (Pending Review)

1. Exclude trivial equal recaptures and mate-in-1 finishes from `'great'` classification, and check whether `'brilliant'` should exclude moves where an equal recapture was already obvious without compensation.
2. Add optional **volatility weighting** (sliding-window Win% standard deviation) to `computeGameAccuracy` if desired after validating against human/master game distributions.
3. Unify cache lookup/slicing when `mpv3`/`mpv5` entries satisfy `mpv2` requests, and include halfmove clock threshold protection (`halfmove >= 90`) against stale draw transpositions.
4. Decide whether to recalibrate EPR empirically across rating bands (`300–2700+`) or replace numeric single-game EPR with accuracy-band feedback.
5. Proceed to Phase 5B adaptive two-pass analysis only after approval of this audit.
