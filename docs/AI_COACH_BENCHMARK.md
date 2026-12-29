# ChessLens AI Coach Model Benchmark (`qwen3:8b` vs `qwen3.5:9b`)

> **Status:** Phase 4.1 Audit Corrections Complete — **Awaiting Blind Human Grading**  
> **Default Model Status:** Retained at `qwen3:8b` (no automatic switch performed; final recommendation withheld until blind review grades are returned for `tests/benchmarks/coach_blind_review.md`).  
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
