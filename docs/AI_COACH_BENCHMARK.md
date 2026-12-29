# ChessLens AI Coach Model Benchmark (`qwen3:8b` vs `qwen3.5:9b`)

> **Status:** Consolidated Phase 4 + Independent Holdout (`821b836`) Review Complete — **Awaiting Blind Human Grading**  
> **Default Model Status:** Retained at `qwen3:8b` (Pass Rule #1 is not consistently satisfied across both datasets, and blind human qualitative grading remains open).  
> **Thinking Mode Default:** Disabled (`"think": false`) in both backend ([ollama.py](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/apps/api/app/providers/ai/ollama.py)) and frontend ([OllamaProvider.ts](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/apps/web/src/services/ai/OllamaProvider.ts)).

---

## 1. Pass Rules (Frozen Prior to Model Execution)

Switch default model from `qwen3:8b` to `qwen3.5:9b` **only if** all three hold:
1. `qwen3.5:9b` produces clearly fewer factual errors than `qwen3:8b`.
2. `qwen3.5:9b` produces no more illegal or unsupported engine moves than `qwen3:8b`.
3. `qwen3.5:9b` achieves **warm P95 latency < 8.0 seconds** with Stockfish WASM simultaneously active.

---

## 2. Benchmark Accounting & Environment

### Exact Inference Call Accounting (`374` Scored + `16` Excluded Warmups = `390` Calls)

| Stage | Description | Scored Inferences | Excluded Warmups | Total Calls |
| :--- | :--- | :---: | :---: | :---: |
| **Stage 1: Cold Start** | `keep_alive: 0` unload -> 1 position/model (`think=false`) | `2` | `0` | `2` |
| **Stage 2: Warm `52×3`** | `4` alternating `13`-pos blocks × `2` models (`1` warmup + `13×3` scored) | `312` | `8` | `320` |
| **Stage 3: Thinking (`think=true`)** | `2` alternating `5`-pos halves × `2` models (`1` `think=false` warmup + `5` scored) | `20` | `4` | `24` |
| **Stage 4: Stockfish Active** | `2` alternating `10`-pos halves × `2` models w/ 8 Stockfish workers @ `d=18` | `40` | `4` | `44` |
| **Total** | | **`374`** | **`16`** | **`390`** |

Original saved run payloads, timings, token counts, and prior checker records (`summaries_raw_pre_checker_fix` and `summaries_v40_checker`) are preserved intact in [coach_benchmark_results.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_benchmark_results.json). Phase 4.1 adds additive rescoring and accounting without rerunning Ollama or modifying `coach_blind_review.md`.

### Ollama Metadata, Context Settings & Termination Records

- **Runtime:** `ollama version is 0.40.26` (`stream: true`, `keep_alive: "10m"` within blocks, `keep_alive: 0` between switches)
- **Shared Generation Options Passed:** `temperature: 0.15` (`COACH_TEMPERATURE` from [coachPrompts.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/packages/shared-config/src/coachPrompts.json)), `num_ctx: 4096`, `num_predict`: unset (`default -1`, bounded by EOS or `num_ctx`)
- **System Prompt Builder:** `app.prompts.coach_prompts.build_coach_system_prompt(skill_level, mode)`

| Model | Param Size | Quant | Family | Disk Size | Native Context | Modelfile Defaults | Digest |
| :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| `qwen3:8b` | `8.2B` | `Q4_K_M` | `qwen3` | `5,225,388,164` B | `40,960` | `temp 0.6`, `top_k 20`, `top_p 0.95`, `repeat_penalty 1` | `500a1f067a9f782620b40bee6f7b0c89e17ae61f686b92c24933e4ca4b2b8b41` |
| `qwen3.5:9b` | `9.0B` | `Q4_K_M` | `qwen35` | `6,550,825,550` B | `262,144` | `temp 1`, `top_k 20`, `top_p 0.95`, `presence_penalty 1.5` | `56671c2ab9385f9cfcb404638e32cd62d88e3501d44822208363c010179a3c90` |

> [!NOTE]
> **Termination Metadata Note (`done_reason`):** The original v1 run recorded `prompt_eval_count`, `eval_count`, `load_duration`, `prompt_eval_duration`, and `eval_duration`, while `done_reason` was not serialized (`"not_captured"` on the `374` stored records; updated in `benchmark-coach-models.py` for any future run). On stored `think=false` runs (`cold_start`, `warm_52x3`, `stockfish_active_20`), **0 of 354** runs reached `num_ctx = 4096`. On Stage 3 (`think=true`), **`7 / 10` `qwen3.5:9b` runs hit `prompt_eval_count + eval_count == 4096`**, including **all `6` empty user-facing responses** (`text_len == 0`, `eval_count` `3291–3334`), proving those runs exhausted `num_ctx` before emitting visible `content`.

- **Frozen Dataset ([coach_benchmark_dataset.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_benchmark_dataset.json)):** `52` unique positions built via [build-coach-dataset.ts](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/build-coach-dataset.ts) with real Stockfish 19 Lite WASM (`depth=18`, `MultiPV=3`, `91` unique FENs) + `analyzePly` + `buildCoachMoveContext`.

---

## 3. Latency, Throughput & Sampled Hardware Telemetry

Hardware target: Laptop PC with **NVIDIA GeForce RTX 5070 Laptop GPU** (`8151 MiB` VRAM reported by `nvidia-smi`), `16152.9 MiB` system RAM (`GlobalMemoryStatusEx`).

> [!IMPORTANT]
> **Sampled Snapshots vs True Peak Utilization:** `warm_52x3_telemetry` and `stockfish_active_telemetry` values for `nvidia-smi` (`vram_used_mb`, `gpu_util_pct`, `gpu_temp_c`), `ollama ps`, and `GlobalMemoryStatusEx` (`ram_used_mb`) are **post-block / post-half point snapshots** sampled right after block/half completion, and `baseline_with_stockfish` CPU (`28.0%`) is a **1.5s pre-inference sample**. Continuous high-frequency peak VRAM/RAM/CPU spikes during active generation were not continuously logged in the v1 run.

### Stage 1: Cold Start (`think: false`, position #1)

| Metric | `qwen3:8b` | `qwen3.5:9b` |
| :--- | :--- | :--- |
| Cold Total Latency | `8.326s` | `12.082s` |
| Cold TTFT | `6.386s` | `9.519s` |
| Ollama Load Duration | `5840.41 ms` | `8878.08 ms` |
| Prompt / Eval Tokens (`hit_num_ctx`) | `770` / `100` (`False`) | `774` / `83` (`False`) |
| `ollama ps` Processor Split | **`100% GPU`** (`5.6 GB`) | **`13%/87% CPU/GPU`** (`6.3 GB`) |
| GPU VRAM (`nvidia-smi` idle -> post-load snapshot) | `1457 -> 6820 MiB` | `1338 -> 7442 MiB` |

### Stage 2 & Stage 4: Warm Inference Performance (`think: false`)

| Suite | Metric | `qwen3:8b` | `qwen3.5:9b` |
| :--- | :--- | :--- | :--- |
| **Warm `52×3` (`156` runs)** | TTFT Median / P95 | `0.038s` / `0.346s` | `0.088s` / `0.523s` |
| | Total Duration Median / P95 | **`2.562s` / `3.458s`** | `3.078s` / `4.832s` |
| | Prompt / Eval Median Tokens (`hit_num_ctx`) | `800.0` / `127.5` (`0/156`) | `804.0` / `107.0` (`0/156`) |
| | Prompt / Gen Throughput Median | `34738.3` / **`50.0 tok/s`** | `11371.3` / `36.8 tok/s` |
| | Post-Block Sampled VRAM / GPU Temp | `6844–7357 MiB` / `70.4–74.3°C` | `7586–7700 MiB` / `70.2–74.3°C` |
| | Post-Block Sampled RAM Used | `13350–14907 MiB` | `13919–15029 MiB` |
| **Stockfish Active (`20` runs, 8 workers @ `d=18`)** | TTFT Median / P95 | `0.291s` / `0.403s` | `0.405s` / `0.515s` |
| | Total Duration Median / P95 | **`3.033s` / `4.683s`** | **`3.520s` / `5.114s`** |
| | Prompt / Eval Median Tokens (`hit_num_ctx`) | `800.0` / `130.5` (`0/20`) | `804.0` / `108.0` (`0/20`) |
| | Prompt / Gen Throughput Median | `3932.6` / `46.3 tok/s` | `2467.9` / `35.6 tok/s` |
| | Post-Half `ollama ps` Split | **`100% GPU`** (`5.6 GB`) | **`13%/87% CPU/GPU`** (`6.3 GB`) |
| | Post-Half Sampled VRAM / RAM | `6854–6983 MiB` / `13294–13502 MiB` | `7512–7590 MiB` / `14475–14658 MiB` |

### Stage 3: Thinking Mode Comparison (`think: true`, `10` positions)

| Metric | `qwen3:8b` (`think=true`) | `qwen3.5:9b` (`think=true`) |
| :--- | :--- | :--- |
| TTFT Median / P95 (visible `content`) | `8.897s` / `15.758s` | `95.057s` / `103.459s` |
| Total Duration Median / P95 | `12.028s` / `18.079s` | `95.546s` / `105.726s` |
| Prompt / Eval Median Tokens | `772.5` / `542.5` (`45.4 tok/s`) | `780.5` / `3296.0` (`34.0 tok/s`) |
| Runs Reaching `prompt + eval == 4096` (`hit_num_ctx`) | `0 / 10` | **`7 / 10`** |
| Empty Responses | `0 / 10` (`0.0%`) | **`6 / 10` (`60.0%`)** |
| Formatting Failures (non-empty) | `0 / 10` (`0.0%`) | `0 / 10` (`0.0%`) |
| Factual Checker Failures (Phase 4.1) | `2 / 10` (`20.0%`) | `0 / 10` (`0.0%` over `4` non-empty) |
| **Usable Pass Rate (Non-Empty + Clean Format + Clean Facts)** | **`8 / 10` (`80.0%`)** | **`4 / 10` (`40.0%`)** |

Because enabling thinking causes `qwen3:8b` to slow to `12.0s` median latency and causes `qwen3.5:9b` to stall for `~95.5s` while failing to emit visible text on `6 / 10` positions at `num_ctx = 4096`, keeping thinking disabled by default is strongly supported.

---

## 4. Phase 4.1 Separated Failure Rates (Run-Level vs Position-Level)

### Checker Evolution Preserved for Transparency

Three historical/updated checker stages were evaluated on the exact same frozen `374` responses:
1. **Raw Pre-Fix Checker (`v1`):** Flagged `59 / 156` (`37.82%`) for `qwen3:8b` and `61 / 156` (`39.10%`) for `qwen3.5:9b` due to square mentions (`"on f7"`, `"g2 or h1"`) and prose-split Stockfish PV quotes (`"followed by 7. dxc6"`).
2. **Phase 4.0 Checker (`v40`):** Fixed square mentions & Stockfish PV continuation lines -> `26 / 156` (`16.67%`) vs `9 / 156` (`5.77%`), still conflating unprompted legal alternative moves (`"moves like b4"`) with unsupported Stockfish recommendations and lacking color checks on `wrong_square`.
3. **Phase 4.1 Checker (Current):**
   - Separates **Factual Errors**, **Empty Responses**, **Formatting Failures**, and non-error **Legal Alternative Moves** (`legal_alternative_move:<san>` vs factual `unsupported_engine_move:<san>` via clause-level engine attribution).
   - Adds color-specific piece-square validation (`wrong_square:white_bishop_on_d1` caught in Case #33 for `qwen3:8b`), strict advancing-variation parsing (`3. Bb5 a6 4. Bb5` caught; equal/earlier move numbers restart cleanly), and `"<sq> pawn"` suffix handling (preventing false flagging on `"the isolated e5 pawn"`).

### Phase 4.1 Results Table — Separated Failure Categories

| Suite & Metric | `qwen3:8b` | `qwen3.5:9b` |
| :--- | :--- | :--- |
| **Warm `52×3` (`156` runs / `52` unique positions)** | | |
| Empty Responses | `0 / 156` (`0.0%`) | `0 / 156` (`0.0%`) |
| Formatting Failures (non-empty) | `0 / 156` (`0.0%`) | `0 / 156` (`0.0%`) |
| **Run-Level Factual Checker Failures** | **`20 / 156` (`12.82%`)** | **`8 / 156` (`5.13%`)** |
| Usable Pass Rate (Non-Empty + Clean Format + Clean Facts) | `136 / 156` (`87.18%`) | `148 / 156` (`94.87%`) |
| **Position-Level Factual Errors (`>= 1` of `3` repeats failed)** | **`10 / 52` (`19.23%`)** | **`6 / 52` (`11.54%`)** |
| **Position-Level Persistent Errors (`3 / 3` repeats failed)** | **`3 / 52` (`5.77%`)** (`#15, #35, #52`) | **`1 / 52` (`1.92%`)** (`#52`) |
| Factual Error Types (`runs` with >=1 occurrence): | `wrong_square: 9`, `illegal_move: 7`, `false_forced_mate: 4`, `unsupported_engine_move: 0`, `wrong_side: 0`, `classification_mismatch: 0` | `illegal_move: 6`, `wrong_square: 2`, `false_forced_mate: 0`, `unsupported_engine_move: 0`, `wrong_side: 0`, `classification_mismatch: 0` |
| Legal Alternative Moves (Non-Error Instruction Note) | `5 / 156` (`#5, #10, #12×3`) | `3 / 156` (`#5, #21×2`) |
| **Stockfish Active (`20` runs / `20` unique positions)** | | |
| Empty Responses / Formatting Failures | `0 / 20` / `0 / 20` | `0 / 20` / `0 / 20` |
| **Run-Level (= Position-Level) Factual Checker Failures** | **`1 / 20` (`5.0%`)** (`#15 illegal_move`) | **`0 / 20` (`0.0%`)** |
| Usable Pass Rate | `19 / 20` (`95.0%`) | `20 / 20` (`100.0%`) |
| Legal Alternative Moves (Non-Error) | `1 / 20` (`#12 Bd3`) | `0 / 20` |

### Warm `52×3` Category Breakdown (`factual error runs / total runs (affected unique positions)`)

| Category | `qwen3:8b` | `qwen3.5:9b` |
| :--- | :--- | :--- |
| `opening_mistake` (`18` runs / `6` pos) | `0 / 18` (`0` pos) | `1 / 18` (`1` pos) |
| `middlegame_tactic` (`18` runs / `6` pos) | `3 / 18` (`2` pos) | `1 / 18` (`1` pos) |
| `quiet_positional` (`15` runs / `5` pos) | `3 / 15` (`1` pos) | `1 / 15` (`1` pos) |
| `defensive` (`12` runs / `4` pos) | `0 / 12` (`0` pos) | `1 / 12` (`1` pos) |
| `endgame` (`15` runs / `5` pos) | `1 / 15` (`1` pos) | `1 / 15` (`1` pos) |
| `missed_or_delayed_mate` (`15` runs / `5` pos) | `0 / 15` (`0` pos) | `0 / 15` (`0` pos) |
| `sacrifice_brilliant` (`12` runs / `4` pos) | `6 / 12` (`3` pos) | `0 / 12` (`0` pos) |
| `equal_moves` (`12` runs / `4` pos) | `0 / 12` (`0` pos) | `0 / 12` (`0` pos) |
| `hint_level4` (`12` runs / `4` pos) | `2 / 12` (`1` pos) | `0 / 12` (`0` pos) |
| `what_if` (`15` runs / `5` pos) | `2 / 15` (`1` pos) | `0 / 15` (`0` pos) |
| `chat_followup` (`12` runs / `4` pos) | `3 / 12` (`1` pos) | `3 / 12` (`1` pos) |

---

## 5. Legal Alternative Moves vs Unsupported Engine Recommendations

Separating non-context legal moves clarifies instruction-following drift vs factual Stockfish misrepresentation:
- **Legal Alternative Mention (non-error diagnostic):** On `qwen3:8b` Case #12 (`"prepares for potential development, such as Re1 or Bd3"`) and `qwen3.5:9b` Case #21 (`"solidifies the queenside and prevents White's Nb5"`), the mentioned moves (`Bd3`, `Nb5`) are legal on the position and are **not** attributed to Stockfish/engine recommendations.
- **Unsupported Engine Recommendation (factual error):** Any move absent from Stockfish's `bestMoveSan`, `bestLineNumbered`, and `principalVariations` that is framed inside an engine-attribution clause (e.g., `"Stockfish recommends Bc4"`, `"the best line shows ..."`). In `think=false` warm & Stockfish-active suites, `0` unsupported engine claims occurred under clause-level attribution (`1` occurred for `qwen3:8b` under `think=true`).

---

## 6. Qualitative Metrics Status & Known Limitations

1. **Qualitative Dimensions Are Explicitly Ungraded:** Insight depth, pedagogical clarity, skill-level tailoring, and subtle semantic flaws using valid tokens (e.g., `qwen3:8b` Case #40 writing *"the queen takes the black king"* on `Qxf7#`) remain **ungraded** pending human blind grading in [coach_blind_review.md](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_blind_review.md).
2. **VRAM / Memory Trade-off:** `qwen3:8b` runs `100% GPU` (`5.6 GB`), whereas `qwen3.5:9b` (`6.3 GB`) spills `13%` onto CPU/RAM at `num_ctx = 4096` and raises post-half sampled RAM to `89–90%` (`14.66 GiB / 16.15 GiB`) when 8 Stockfish workers run simultaneously.
3. **Sampled Telemetry:** Hardware utilization values from the v1 benchmark run reflect block/half boundary snapshots and per-inference mean CPU%, not continuous burst peaks.
4. **Sealed Default & Blind Key:** `apps/api/app/core/config.py` keeps `qwen3:8b` unchanged and [coach_blind_key.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_blind_key.json) remains sealed pending user grading.

---

## 7. Benchmark Artifacts & Verification

- Benchmark harness: [benchmark-coach-models.py](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/benchmark-coach-models.py) & [stockfish-bg-load.mjs](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/stockfish-bg-load.mjs)
- Automated checker & reliability tests: [coach_checker.py](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/apps/api/app/services/ai/coach_checker.py) & [test_coach_reliability.py](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/apps/api/tests/test_coach_reliability.py)
- Frozen dataset & results: [coach_benchmark_dataset.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_benchmark_dataset.json) & [coach_benchmark_results.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_benchmark_results.json)
- Blind 20-position review: [coach_blind_review.md](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_blind_review.md) (key in [coach_blind_key.json](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_blind_key.json))

---

## 8. Consolidated Cross-Evaluation: Phase 4 vs Independent Holdout (`821b836`)

Codex completed an independent paired holdout benchmark on `codex/phase4-holdout-audit` (`821b836`, `holdout-20261229T073358Z`): `30` distinct positions × `3` repetitions × `2` models = **`180` inferences** (`think: false`, `temperature: 0.15`, `num_ctx: 4096`, `keep_alive: "10m"`), scored with the corrected `89f4002` checker and analyzed with **20,000-sample position-cluster bootstraps**.

### 8.1 Side-by-Side Comparison

| Dimension | Original Phase 4 (`52×3` Warm + SF20) | Codex Holdout (`30×3`, `821b836`) | Interpretation |
| :--- | :--- | :--- | :--- |
| **Dataset Scope & SHA** | `52` curated multi-mode cases (`312` warm + `40` SF-active) | `30` independent positions (`SHA-256: 99082d8e...`, `explain_move` only) | Holdout avoids overfit to Phase 4 cases; covers openings (6), middlegames (6), endgames (5), tactics (6), defense (4), positional (3) |
| **`qwen3:8b` Checker Flags** | `20 / 156` (`12.82%` run, `10/52 = 19.23%` pos) | `9 / 90` (`10.0%` run, `8/30 = 26.7%` pos) | Similar overall rate (~10–13% run-level) |
| **`qwen3.5:9b` Checker Flags** | `8 / 156` (`5.13%` run, `6/52 = 11.54%` pos) | `11 / 90` (`12.2%` run, `9/30 = 30.0%` pos) | **Phase 4 gap did not replicate on holdout** (`+2.2%`, 95% CI `[-7.8%, +12.2%]`) |
| **Flagged Breakdown (Holdout)** | See Section 4 (`wrong_square: 9 vs 2`, `illegal: 7 vs 6`, `false_forced_mate: 4 vs 0`) | `qwen3:8b`: `false_forced_mate: 6`, `wrong_square: 2`, `illegal: 1`<br>`qwen3.5:9b`: `false_forced_mate: 10`, `illegal: 1`, `wrong_square: 0` | Outside `false_forced_mate`, `qwen3.5:9b` had `1/90` (`illegal_move:bxc6`) vs `qwen3:8b` `3/90` (`illegal_move:Qb4`, `wrong_square` × 2) |
| **Why `false_forced_mate` Spiked** | `buildCoachMoveContext` provided plain-word evals + `continuationType: "one possible continuation, not forced"` | `run-holdout.py` used custom raw-cp `evalBeforeText` (`"Stockfish depth 18 score X cp..."`) without `continuationType` | Context formatting difference, not model deterioration; explains `16/20` holdout flags |
| **Median Latency (`8b` vs `9b`)** | Warm: `2.56s` vs `3.08s` (`+0.52s`)<br>SF Active: `3.03s` vs `3.52s` | Overall: `8.19s` vs `10.72s`<br>Warm-resident subset: `2.73s` (`n=43`) vs `3.49s` (`n=44`) | Paired mean delta **`+1.61s`** (95% CI `[+0.76s, +2.45s]`) — `9b` is consistently slower |
| **Mean Gen Speed (`8b` vs `9b`)** | Warm median: `50.0` vs `36.8 tok/s` | Overall mean: `58.6` vs `40.3 tok/s` | Compute throughput matches across both runs |
| **VRAM / CPU-GPU Split** | `8b`: `5.6 GB`, **`100% GPU`**<br>`9b`: `6.3 GB`, **`13%/87% CPU/GPU`** | `211` samples: VRAM `1476.6–7928.9 MB` (avg `6011 MB`), RAM peak `83.9%`, GPU peak `86°C` / `101 W` | `9b` leaves almost zero VRAM margin on 8 GB GPUs |

### 8.2 Root-Cause Verification: Why Holdout Median Latency Appeared Much Higher

Even though `run-holdout.py` specified `keep_alive: "10m"`, aggregate holdout medians (`8.19s` / `10.72s`) and TTFT medians (`5.93s` / `8.17s`) appear ~3× slower than the Phase 4 warm benchmark (`2.56s` / `3.08s`)—and unusually sit **above** the holdout means (`6.08s` / `7.69s`)—because of **model-switching eviction inside 8 GB VRAM**:

1. `run-holdout.py` alternated models on every single position (`for i, c in enumerate(ds): for model in ...`), causing **`92` model switches across `180` inferences**.
2. `qwen3:8b` (`5.6 GB`) + `qwen3.5:9b` (`6.3 GB`) = **`11.9 GB` > `8.15 GB` VRAM**, so Ollama evicted the previous model and executed a cold load on every switch:
   - **`qwen3:8b` (`90` runs):** `43` warm-resident runs (`ttft < 1s`, median **`2.728s`**, P95 **`3.652s`**, TTFT `0.310s`) vs `47` switch-reloaded runs (`ttft >= 1s`, median **`8.943s`**, P95 **`10.005s`**, TTFT `6.468s`).
   - **`qwen3.5:9b` (`90` runs):** `44` warm-resident runs (`ttft < 1s`, median **`3.487s`**, P95 **`4.452s`**, TTFT `0.510s`) vs `46` switch-reloaded runs (`ttft >= 1s`, median **`11.523s`**, P95 **`12.952s`**, TTFT `8.531s`).
3. Because slightly over 50% of runs hit reloads (`47/90` and `46/90`), the overall median landed in the cold-reload mode while warm inference P95 (`3.65s` and `4.45s`) remained tightly consistent with Phase 4 Stage 2 (`3.46s` and `4.83s`).

### 8.3 Statistical Verification & Limitations of Both Datasets

- **Statistical Validity:** Codex's position-cluster bootstrap (`20,000` resamples over the `30` positions) properly treats repeated inferences (`3` per position) as correlated within each position rather than `90` independent observations. The resulting CIs (`[-7.8%, +12.2%]` run-level, `[-23.3%, +30.0%]` position-level) show no statistically reliable automated factual advantage for `qwen3.5:9b`, while the latency penalty (`+1.61s`, 95% CI `[+0.76s, +2.45s]`) is statistically robust.
- **Original Phase 4 Dataset Limitations:** Non-independent trap/opening/endgame selection across `52` cases; multi-mode mixing (`explain_move`, `what_if`, `hint_level4`, `chat_followup`) increases prompt variance; hardware snapshots were end-of-block samples rather than continuous high-frequency polling.
- **Independent Holdout Limitations (`821b836`):** Small `30`-position sample (`wide CIs`); omitted dedicated forced-mate / delayed-mate strata; `run-holdout.py` omitted ChessLens's production `buildCoachMoveContext` word labels (`continuationType`, `winChanceSummary`, `classification`); per-position model alternation inflated median latency with reload overhead; telemetry lacked per-process GPU VRAM breakdown and CPU temperatures.

### 8.4 Consolidated Phase 4 Decision (Retain `qwen3:8b` Pending Blind Grading)

1. **Retain `qwen3:8b` as the default model** (`apps/api/app/core/config.py`) with **`think: false`**.
2. **Evidence against switching right now:**
   - **Pass Rule #1 fails replication:** `qwen3.5:9b` showed fewer automated flags in Phase 4 (`5.13%` vs `12.82%`) but slightly more on the independent holdout (`12.2%` vs `10.0%`; difference `+2.2%`, 95% CI `[-7.8%, +12.2%]`).
   - **Latency & Hardware Cost:** `qwen3.5:9b` is consistently slower (`+0.5s` to `+0.8s` warm, `+1.61s` paired mean overall), loads `~2–3s` slower on cold starts, spills `13%` onto CPU/RAM at `num_ctx=4096` (vs `100% GPU` for `qwen3:8b`), and leaves minimal RAM/VRAM margin during simultaneous Stockfish analysis (`89–90%` RAM).
3. **Required next step before finalizing any change:** Complete blinded human qualitative grading on both [coach_blind_review.md](file:///c:/CS/CS%20Projects/Web-Projects/chess%20analyzer/tests/benchmarks/coach_blind_review.md) and Codex's `holdout-blind-review.json` (`holdout-rubric.md`) without opening either unblinding key early.
