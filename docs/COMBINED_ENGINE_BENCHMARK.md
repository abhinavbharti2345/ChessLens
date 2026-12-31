# Phase 6C combined Game Review benchmark

## Integration and verification

The unified branch fast-forwarded from `e8a7f51` to AGY's `4ae2ed9`. The verification report, fixtures and checklist remain in the history. The follow-up commit `32f5cae` corrected checkmate precedence, updated the cancel selector and added optional review observations. The original analysis defaults remain WASM and Fixed.

The position `7k/5K2/6Q1/8/8/8/8/8 w - - 149 75` reaches halfmove 150 after `Qg7#`. Python-chess returned a White win by checkmate. The ChessLens tests now require both draw predicates to return false there. The tests also exercise the 100- and 150-halfmove boundaries, an ongoing threefold repetition, a final drawn threefold and a fivefold repetition. Replaying the knight cycle counts the initial position. Loading its final FEN alone cannot establish repetition. The review supplies the actual move prefix to the engine.

The pre-benchmark suite passed all six workspace typechecks, 38 package tests, 78 web tests, 29 API tests with the real Stockfish binary, and the Vite production build. Pytest issued two upstream deprecation warnings. The seven-case Chrome smoke and AGY's six-scenario browser harness passed. They exercised all four combinations, real cancellation, subsequent recovery, restoration, variant switching and a transport fault after a native result. The fallback restarted on WASM. No injected failures are used for timing.

The API console contained one unhandled `EngineTerminatedError` future warning when collected at shutdown. It had no timestamp or request ID, so the cause could not be assigned to a particular case. All measured reviews passed provenance and saved-result checks, and no Stockfish processes remained after shutdown.

The [seven-case smoke trace](../tests/benchmarks/phase6c/smoke/review-20261230T173830Z-8ec093.jsonl) and [six-scenario browser trace](../tests/benchmarks/phase6c/smoke/review-20261230T173904Z-7dd35d.jsonl) record the completed checks at `4ae2ed9`. The copies use project-relative working directories. The [profile results](../tests/benchmarks/phase6c/results/) contain the separate performance runs.

## Workload and controls

The corpus contains all eight Phase 5A and all four Phase 5B games (491 plies), plus Lasker–Capablanca 1914 (83 plies, local Phase 6B fixture) and Fischer–Spassky 1972 game six (81 plies). The latter score came from [the published game record](https://chesseasy.com/world-chess-championship/1972-spassky-vs-fischer/game-6/). Python-chess replayed all 14 distinct games without errors. The analysis script checks the PGN hashes, UCI moves and FENs against each saved review.

The harness uses a new headless Chrome profile for each game and configuration, rotating the four configurations across consecutive games. It runs the actual Game Review store through the Vite app and localhost API. The timed interval includes PGN parsing, planning, cache checks, engine acquisition and search, classification, statistics, IndexedDB persistence, puzzle generation and cleanup. It excludes Chrome launch, navigation, fixture insertion, DOM rendering and the final check of the saved record. The separate smoke tests exercise the visible controls.

| Stage | Browser and cache conditions |
| --- | --- |
| Cold | First review in a fresh profile, both caches empty. The OS file cache can be warm. |
| Warm | Same browser, both review and position caches cleared. New engine pool, no cross-review transposition table. |
| Positions | Clear saved analysis, retain position cache and run the complete review again. |
| Restore | Reset store and hydrate the saved review with provenance checks. |

The Standard preset requests depth 18 and the review caps MultiPV at two. Both engines use one thread and 32 MiB hash per worker. Adaptive starts at depth 12 with one PV and requests selected deeper positions. The controlled comparison uses a two-worker ceiling, native Stockfish 19 and WASM Full. The native export SHA-256 is `1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2`. The entire 98,511,183-byte export was found at offset 35,536 in the initialized threaded WASM memory. The unthreaded module also matched at offset 35,488. Lite uses `nn-61e7af4bb97d.nnue`. Its practical comparison includes the network difference.

The laptop reported a Ryzen 9 9955HX, 32 logical processors and 16,153 MiB RAM. The benchmark API used a 1,024 MiB reserve in its isolated process. The shipped reserve is 2,048 MiB. Admission checks use current free memory after Chrome startup. The harness budgets 384 MiB per native or Full worker and 96 MiB per Lite worker. Performance requires the full profile to fit. The API applies its own limits again. No Ollama inference was initiated during the comparisons.

## Measurement definitions

Review durations use the browser monotonic clock. Position latency includes lookup, any lazy worker startup and the awaited engine result. The 95th percentile uses linear interpolation. Search metrics count the final MultiPV line once per nonterminal search because each line can repeat the same cumulative node count. Cached nodes are excluded. The escalation rate counts Pass 2 targets divided by Pass 1 positions. Cache hit rates exclude terminal positions and in-memory pass reuse. A forced position with fewer legal moves than requested PVs can miss the cache because the reader checks the requested line count.

The sampler records system CPU and RAM plus the dedicated Chrome process tree and native UCI PIDs acknowledged by the API. Summed RSS can count shared pages more than once. Chrome includes browser overhead and cannot isolate WASM allocations. Native worker RSS excludes Chrome and the API. Process CPU is expressed in logical cores from sampled CPU-time deltas. Brief stages may finish between samples. Pool setup and worker initialization overlap with other work and should not be summed as wall time.

Quality comparisons pair the same game and stage. Exact move-label agreement is reported both overall and excluding book and forced moves. Accuracy differences use each side's game accuracy in percentage points. The reference engine is a comparator only. Agreement cannot establish ground truth, and repeated trials on the same PGNs do not add independent games.

## Controlled comparison

All 224 stages completed, including 112 uncached reviews, 56 position replays and 56 restores. Every uncached review used two workers. The timing totals below sum the 14 games separately for each cache condition. The median and P95 pool the two uncached trials.

| Configuration | Cold s | Warm s | Combined s | Median review s | P95 review s | Position median / P95 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WASM Full Fixed | 514.37 | 511.89 | 1,026.26 | 36.23 | 79.87 | 1,123 / 3,625 |
| WASM Full Adaptive | 365.23 | 362.52 | 727.76 | 21.81 | 67.77 | 119 / 2,476 |
| Native Fixed | 238.13 | 236.87 | 475.00 | 16.14 | 35.69 | 495 / 1,572 |
| Native Adaptive | 178.86 | 174.59 | 353.46 | 10.60 | 33.06 | 58 / 1,048 |

Native reduced total fixed review time by 53.7% and adaptive time by 51.4%. The native-to-WASM time ratios were 0.463 (95% interval 0.452–0.479) and 0.486 (0.426–0.546). Intervals resample the 14 games 5,000 times with both trials held together. They describe variation across these games on this machine.

| Configuration | Searches | Nodes | Median NPS | Pool / worker init ms | System CPU | Chrome cores / peak MiB | Native cores / peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WASM Full Fixed | 1,258 | 909,997,766 | 500,353 | 0.07 / 871 | 14.0% | 1.88 / 2,383 | — |
| WASM Full Adaptive | 1,986 | 668,393,150 | 526,869 | 0.06 / 888 | 14.2% | 1.93 / 2,434 | — |
| Native Fixed | 1,258 | 909,997,766 | 1,183,140 | 865 / 288 | 16.4% | 0.29 / 826 | 1.71 / 519 |
| Native Adaptive | 1,986 | 668,393,150 | 1,248,840 | 874 / 289 | 15.9% | 0.30 / 847 | 1.66 / 506 |

Native worker initialization measures first UCI acquisition on the server. Pool setup includes native identity verification and network preparation. WASM worker initialization includes the worker handshake and new-game readiness. The lowest sampled available RAM was 840 MiB during WASM Full Fixed. Background load contributes to system CPU, so the owned-process measurements are more useful for comparison.

### Agreement and repeatability

Native and WASM Full agreed on **1,310 of 1,310 labels** and both sides' game accuracy within each matched mode. The two engines also returned the same aggregate search node counts within each mode. Cold and warm labels matched for all four configurations. Median absolute per-game cold-to-warm time changes were 1.72% for WASM Fixed, 2.52% for WASM Adaptive, 2.16% for Native Fixed and 2.07% for Native Adaptive.

Adaptive escalated 730 of 1,270 base positions (57.48%). It reduced node work by 26.6% despite issuing more searches. Elapsed time fell 29.1% for WASM and 25.6% for native. The first tactical game took slightly longer on WASM Adaptive, which escalated 55 of 66 positions. The Queen's Gambit draw escalated only 6 of 38.

Adaptive agreed with Fixed on 994 of 1,310 labels (75.88%, game-bootstrap interval 71.41–80.44%). Excluding book and forced plies, agreement was 906 of 1,222 (74.14%). The mean absolute accuracy change was 0.74 percentage points, the signed change was +0.53 and the largest absolute change was 3.50.

| Label | Fixed | Adaptive | Same moves |
| --- | ---: | ---: | ---: |
| Blunder | 22 | 22 | 21 |
| Brilliant | 5 | 6 | 4 |
| Great | 52 | 50 | 44 |

Counts use one copy of the games because the second trial repeated every label. The extra or missing labels require independent adjudication before treating either mode as more accurate.

### Cache behavior

| Configuration | Position replay total s | Hits / eligible | Saved restore total s | Median restore ms |
| --- | ---: | ---: | ---: | ---: |
| WASM Full Fixed | 10.72 | 619 / 629 | 0.124 | 8.69 |
| WASM Full Adaptive | 11.15 | 974 / 993 | 0.132 | 9.48 |
| Native Fixed | 19.31 | 619 / 629 | 11.95 | 833 |
| Native Adaptive | 19.76 | 974 / 993 | 11.93 | 848 |

All 56 saved restores matched the saved plies with zero searches. Native restoration still verifies the executable and NNUE identity through the API. That check explains the much larger saved-review latency. The uncached trials had zero position-cache hits.

## Practical Balanced comparison

All 224 stages passed. The browser used Lite with a ceiling of eight workers and the desktop used native Full with a ceiling of four. Forward chunking can create fewer workers than the ceiling. Available RAM can also reduce the native lease. These figures measure the complete configurations, including both differences.

| Configuration | Actual workers across 28 uncached reviews | Cold s | Warm s | Combined s | Median / P95 review s | Median / P95 position ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| WASM Lite Fixed | 6 × 2, 7 × 10, 8 × 16 | 124.38 | 121.83 | 246.21 | 7.98 / 17.65 | 763 / 2,285 |
| WASM Lite Adaptive | 6 × 2, 7 × 10, 8 × 16 | 97.26 | 91.19 | 188.45 | 5.69 / 17.14 | 98 / 1,507 |
| Native Fixed | 3 × 2, 4 × 26 | 144.17 | 146.92 | 291.09 | 8.38 / 29.10 | 423 / 1,359 |
| Native Adaptive | 2 × 1, 3 × 4, 4 × 23 | 103.72 | 105.56 | 209.28 | 6.59 / 17.55 | 53 / 947 |

The worker column gives workers × reviews. Native Fixed took 18.2% longer than Lite Fixed in aggregate, with a paired ratio interval of 0.956–1.518. Native Adaptive took 11.1% longer than Lite Adaptive (1.006–1.262). The native engine had lower individual position latency while Lite processed more positions concurrently.

| Configuration | Searches | Nodes | Median NPS | Pool / worker init ms | System CPU | Chrome cores / peak MiB | Native cores / peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WASM Lite Fixed | 1,258 | 1,106,046,948 | 1,014,146 | 0.07 / 299 | 26.7% | 4.85 / 2,092 | — |
| WASM Lite Adaptive | 1,970 | 732,204,126 | 1,006,695 | 0.06 / 356 | 24.7% | 4.71 / 2,127 | — |
| Native Fixed | 1,258 | 979,799,550 | 1,439,048 | 782 / 318 | 18.9% | 0.29 / 829 | 2.78 / 978 |
| Native Adaptive | 1,987 | 645,023,627 | 1,453,666 | 788 / 320 | 19.7% | 0.38 / 896 | 2.56 / 982 |

| Configuration | Pass 2 / base | Replay total s | Position hits / eligible | Restore total s | Median restore ms |
| --- | ---: | ---: | ---: | ---: | ---: |
| WASM Lite Fixed | 0 / 1,270 | 4.78 | 619 / 629 | 0.10 | 7.83 |
| WASM Lite Adaptive | 714 / 1,270 | 6.81 | 966 / 985 | 0.10 | 7.84 |
| Native Fixed | 0 / 1,270 | 24.06 | 571 / 629 | 11.23 | 781 |
| Native Adaptive | 731 / 1,270 | 21.68 | 914 / 992 | 10.99 | 781 |

All 56 restores matched the saved results. A smaller native lease can invalidate position-cache keys because worker count affects the forward chunks. That accounts for additional misses when the allocation changes. The lowest uncached available RAM was 1,240 MiB.

### Practical quality comparisons

Each label cell shows shared moves / reference total / candidate total across both trials. Accuracy changes are candidate minus reference, in percentage points.

| Reference → candidate | Labels | Excluding book/forced | Mean absolute / signed / max absolute accuracy change | Blunder | Brilliant | Great |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lite Fixed → Native Fixed | 74.96% | 73.16% | 0.86 / −0.50 / 3.30 | 40/40/46 | 12/14/12 | 98/108/118 |
| Lite Fixed → Lite Adaptive | 75.88% | 74.14% | 0.68 / −0.23 / 2.10 | 38/40/44 | 12/14/12 | 84/108/96 |
| Native Fixed → Native Adaptive | 77.10% | 75.45% | 0.49 / 0.00 / 2.20 | 46/46/46 | 10/12/12 | 96/118/108 |
| Lite Adaptive → Native Adaptive | 74.27% | 72.42% | 0.79 / −0.27 / 4.70 | 44/44/46 | 10/12/12 | 85/96/108 |

Adaptive shortened total review time by 23.5% on Lite and 28.1% on native. Median absolute cold-to-warm time changes were 2.53%, 3.86%, 2.32% and 1.42% in table order of the performance configurations. All three configurations with stable allocations reproduced every label. Native Adaptive matched 645 of 655 labels overall and 556 of 556 when the worker count stayed constant. The Ruy Lopez changed from three workers to two and accounted for all ten label changes. The Caro-Kann changed from four to three, keeping its labels but changing Black's accuracy by 0.1 points.

On the position replay, Native Fixed changed from four to three workers on the Ruy Lopez. It missed all 49 base positions and changed four labels. The Native Adaptive replay of the Caro-Kann changed from three to four and had no cache hits. These are new searches under different signatures. Whole-review restores preserved the original provenance and matched the immediately preceding saved plies.

## Practical Performance comparison

The browser ran 13 games in both modes, covering 650 plies per trial. Each mode used ten workers on seven games, nine on four and seven on two. The six-position stalemate could not request the full ten-worker profile and was gated. All 28 native attempts were gated. Free RAM after browser startup was 2,282–3,653 MiB, below the 4,096 MiB needed for eight native workers with this benchmark's reserve. No eight-worker result is inferred.

| WASM Lite | Cold s | Warm s | Combined s | Median / P95 review s | Median / P95 position ms | Pass 2 / base |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed | 114.15 | 110.56 | 224.72 | 8.00 / 14.49 | 871 / 2,217 | 0 / 1,258 |
| Adaptive | 96.60 | 94.18 | 190.78 | 5.84 / 16.28 | 155 / 1,680 | 736 / 1,258 |

| WASM Lite | Searches | Nodes | Median NPS | Pool / worker init ms | System CPU | Chrome cores / peak MiB | Replay s / hits | Restore s / median ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Fixed | 1,248 | 1,030,157,494 | 896,500 | 0.06 / 329 | 28.0% | 5.76 / 2,395 | 4.71 / 615 of 624 | 0.12 / 8.12 |
| Adaptive | 1,984 | 795,378,798 | 850,121 | 0.06 / 336 | 26.9% | 5.45 / 2,508 | 6.08 / 975 of 992 | 0.12 / 8.53 |

The same 13 games took 245.24 seconds Fixed and 187.47 seconds Adaptive in Balanced. Performance reduced Fixed time by 8.4% and increased Adaptive time by 1.8%. Both ratio intervals include parity (0.828–1.024 and 0.821–1.290). Across profiles, Fixed labels agreed 82.62% and Adaptive labels agreed 78.62%. The lowest sampled available RAM was 827 MiB.

Performance cold and warm labels matched exactly, with median absolute duration changes of 3.18% Fixed and 3.90% Adaptive. Adaptive matched 1,006 of 1,300 Fixed labels (77.38%), or 920 of 1,214 excluding book and forced moves. The mean absolute, signed and largest absolute changes in accuracy were 0.97, −0.04 and 2.70 percentage points. Shared / Fixed / Adaptive counts were 34/38/36 blunders, 10/12/12 brilliant moves and 88/114/92 great moves.

## Recommendation

Keep **WASM Lite + Fixed** as the general default. Balanced was faster than Native Fixed on the full corpus and used less memory than WASM Performance. Performance had a modest fixed-depth benefit on the shared games, a less consistent advantage across games and no aggregate adaptive benefit.

Offer **Native + Fixed** as the desktop opt-in for users who want the Full network. Use Balanced with up to four workers, one thread each and 32 MiB hash. The two-worker Full comparison showed a clear native speed advantage with identical labels. Choose the lower allocation when RAM is tight. Keep the normal API reserve and defer eight-worker Performance until it can be measured with sufficient headroom.

Keep **Adaptive opt-in** for speed-sensitive reviews. It reduced wall time, but changed roughly one in four labels in the controlled comparison. Changing the number of worker chunks can also change results. A default change needs an independent review of disagreements against a stronger reference.

No concurrent Ollama inference was run. The laptop had limited memory headroom and the native pool explicitly excludes simultaneous coach requests. The API tests exercised both directions of that exclusion. No measurements here establish simultaneous WASM and coach performance.

## Reproduction and raw data

The three v2 traces identify Codex on `codex/phase6c-unified-review` at `32f5cae`. The harness reports pool admissions, pass boundaries, per-slot dispatch and search events, native SSE PIDs, completed positions, classification and persistence. Completed plies during search count distinct evaluated ply indices excluding the initial board. Final classification reports the full game. The monitor reads a hard link to the live event stream in its runs directory.

The [results directory](../tests/benchmarks/phase6c/results/) contains lossless gzip JSONL files for reviews, events and process samples, a [summary](../tests/benchmarks/phase6c/results/summary.json) with paired game results and [SHA-256 checksums](../tests/benchmarks/phase6c/results/SHA256SUMS). The 672 scheduled stages yielded 552 passes, 120 admission skips and zero failures. The two full profiles include 14 games each. Performance includes 13 browser games and no native games.

From the repository root, use the API Python environment with python-chess and psutil, Node and the locked web dependencies. Run a localhost Vite server at port 5196 with `VITE_ENABLE_NATIVE_ENGINE=true` and `VITE_API_BASE_URL=http://127.0.0.1:8026/api/v1`. Run the isolated API at port 8026 with the verified native binary in `NATIVE_STOCKFISH_PATH`, the Vite origin in `ALLOWED_ORIGINS` and `NATIVE_REVIEW_RESERVE_MB=1024` to reproduce the benchmark reserve. The runs were sequential. Use fresh output directories for each new run.

```powershell
python tests/benchmarks/phase6b/verify_networks.py $env:NATIVE_STOCKFISH_PATH --threaded
python tests/benchmarks/phase6c/sample.py controlled test-results/phase6c/controlled "C:/Program Files/Google/Chrome/Application/chrome.exe" http://127.0.0.1:5196 --workers 2
python tests/benchmarks/phase6c/sample.py balanced test-results/phase6c/balanced "C:/Program Files/Google/Chrome/Application/chrome.exe" http://127.0.0.1:5196
python tests/benchmarks/phase6c/sample.py performance test-results/phase6c/performance "C:/Program Files/Google/Chrome/Application/chrome.exe" http://127.0.0.1:5196
python tests/benchmarks/phase6c/archive.py test-results/phase6c test-results/archive controlled balanced performance
```

To validate the committed data without running engines, use `python tests/benchmarks/phase6c/summarize.py tests/benchmarks/phase6c/results/controlled tests/benchmarks/phase6c/results/balanced tests/benchmarks/phase6c/results/performance --output test-results/summary.json`.
