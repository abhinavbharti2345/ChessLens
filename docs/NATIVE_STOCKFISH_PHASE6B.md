# Phase 6B native Stockfish benchmark

## Paired browser comparison

Native Stockfish delivered **2.40× the depth-18 throughput of WASM Full** and **1.94× the throughput of WASM Lite** on this host. Native and WASM Full used a byte-identical default network. The native–Lite comparison includes a change of network as well as runtime.

| Variant | Searches | Position results/s | Warm final p50 / p95 | First PV p50 / p95 | Median nodes | Median NPS |
|---|---:|---:|---:|---:|---:|---:|
| Native Stockfish 19 | 351 | 1.264 | 723 / 1,459 ms | 2.73 / 4.00 ms | 1,118,532 | 1,618,148 |
| WASM Lite | 351 | 0.651 | 1,171 / 3,364 ms | 0.56 / 0.95 ms | 1,118,164 | 1,046,053 |
| WASM Full | 351 | 0.526 | 1,783 / 3,542 ms | 0.53 / 0.95 ms | 1,076,328 | 638,597 |

All **1,053 searches** passed, reached depth 18, and returned a legal best move and legal PVs. All variants returned three PVs except two positions with fewer legal moves, each reproduced in all three repetitions. The Native adapter recorded WDL in all 351 searches. The WASM adapters did not collect WDL. Native delivered the completed evaluation sooner, while the first shallow PV reached the browser callback about 2.2 ms later at the median. The callback is an adapter measurement and excludes board rendering.

### Initialization and full-game replay

| Measurement | Native | WASM Lite | WASM Full |
|---|---:|---:|---:|
| Lasker engine initialization | 507 ms, fresh process | 94 ms, fresh browser worker | 657 ms, fresh browser worker |
| Lasker first search after initialization | 892 ms | 846 ms | 2,569 ms |
| Opera engine initialization | 13 ms, reused process | 93 ms, fresh browser worker | 492 ms, fresh browser worker |
| Opera first search after initialization | 587 ms | 828 ms | 1,656 ms |
| Lasker replay, median of three stage wall times | 63.6 s | 129.2 s | 159.7 s |
| Opera replay, median of three stage wall times | 30.5 s | 56.6 s | 55.3 s |

Position results/s uses the sum of adapter search times. Replay stage wall time includes stage setup where applicable, browser automation, telemetry, the replay and classification. It excludes the app's Game Review scheduler, storage and UI. Startup includes browser module import, worker or API initialization and the handshake. Fresh Chrome profiles still shared the OS file cache. Warm latency excludes the first search per variant per game. Native's first Opera search started with a live engine process and could reuse its transposition table.

### Output agreement

| Paired with native | Same best move | Both centipawn, median / p95 absolute difference | Exact mate score | Same classification |
|---|---:|---:|---:|---:|
| WASM Full | 333/351 (94.9%) | 342 pairs, 0 / 35 cp | 9/9 | 333/348 (95.7%) |
| WASM Lite | 258/351 (73.5%) | 342 pairs, 23 / 136 cp | 9/9 | 258/348 (74.1%) |

Native and WASM Full agreed on all 249 Lasker classifications and 84 of 99 Opera classifications. The native–Lite figure reflects its different network. These are agreement counts from the unchanged classifier with opening-book overrides disabled. Three repetitions reuse positions, so 351 paired searches and 348 paired classifications are correlated observations from two games. The study measures agreement and latency on this workload.

### CPU and memory

The native engine averaged **0.98–0.99 active CPU cores** during its one-thread stages and peaked at **276 MiB resident memory**. FastAPI peaked at **67 MiB**. During the WASM stages, the Chrome tree averaged **0.79–0.93 active cores** for Lite and **0.83–0.94** for Full. It reached **1,241 MiB** in the Lite stages and **1,126 MiB** in the Full stages. Those Chrome figures include the page, browser services and any engine workers already initialized from earlier stages. They describe the observed process tree, so they cannot establish the individual memory cost of Lite versus Full. Samples are working sets and can count shared pages in multiple processes.

## Native resource sweep

All **576 searches** passed on a 48-position subset of the two games. The sweep used direct UCI with depth 18, MultiPV 3, 128 MiB aggregate Hash and a fresh native pool for each stage. Each allocation ran twice, once in forward order and once in reverse order. The table uses combined throughput and latency from both iterations. Position latency starts when its worker begins searching, so it excludes time waiting for a worker.

| Workers × threads | Hash per worker | Positions/s | Final p50 / p95 | Active CPU cores | Peak engine RSS |
|---|---:|---:|---:|---:|---:|
| 1 × 1 | 128 MiB | 1.52 | 616 / 1,504 ms | 0.99 | 359 MiB |
| 2 × 1 | 64 MiB | 2.57 | 699 / 1,234 ms | 1.74 | 575 MiB |
| 4 × 1 | 32 MiB | 4.89 | 724 / 1,221 ms | 3.43 | 978 MiB |
| 8 × 1 | 16 MiB | 8.17 | 836 / 1,683 ms | 6.31 | 1,742 MiB |
| 1 × 2 | 128 MiB | 1.00 | 791 / 2,479 ms | 1.98 | 383 MiB |
| 1 × 4 | 128 MiB | 0.63 | 888 / 4,430 ms | 3.97 | 429 MiB |

Four single-thread workers delivered **3.21×** the throughput of the one-worker baseline. Eight delivered **5.37×**, using about **1.70 GiB** of resident engine memory and **6.31 active cores**. A single worker with two or four search threads was slower on both iterations. This is a comparison of allocations on one fixed-depth workload. Parallel tree search can change the work needed to reach that depth, and the fixed aggregate Hash changes the per-worker budget as pool size grows.

The first sweep attempt stopped after one configuration because the telemetry stage-close call omitted the stage argument. Its partial trace is archived separately. All figures above come from the complete retry. Stockfish's advisory thread-count lines produced four parser warnings during the complete sweep. All requested searches finished at depth 18 with a legal best move.

### Configurations to try in integration

- **Game Review:** Start with **four workers × one thread, 32 MiB Hash each** on this host. Offer **two × one** as the lower-resource option and reserve **eight × one** for an explicit high-throughput mode with roughly 1.7 GiB of measured engine RSS and capacity for other desktop work. Confirm the effect through the existing Game Review scheduler before adopting the pool.
- **Live analysis:** Start with **one worker × one thread, 32 MiB Hash**. This is the allocation measured through the browser. Among the single-worker configurations, one thread delivered the lowest median and p95 latency in the direct UCI sweep.
- **Play Bot:** Start the integration trial at **one dedicated worker × one thread**. Verify timed moves, deadlines and strength calibration before choosing a runtime policy. The sweep used fixed depth at full strength.

## Method and artifacts

The paired workload used the production adapters via a dedicated Chrome 159.0.8154.113 profile and localhost FastAPI, with the application at `2554a5b`. Each engine evaluated the same FENs in the same order with **one search thread, 32 MiB Hash, depth 18 and MultiPV 3**. The running order rotated across three repetitions. Lasker–Capablanca contributed 84 positions and the Opera Game 33, for 117 replay entries and 113 distinct board states by piece placement, side, castling rights and en passant field. The terminal Opera checkmate was excluded from searches and included in classification. [Lasker game score](https://www.chesshistory.com/winter/extra/capablanca1.html) · [Opera Game score](https://www.chesshistory.com/winter/extra/morphy.html)

The host was an AMD Ryzen 9 9955HX with 16 physical cores, 32 logical processors, 15.8 GiB reported RAM and AC power on Windows. Browser, API and native process resource samples were captured every 500 ms using psutil. Tests ran sequentially. Stockfish CPU usage is measured independently of the browser tree. General host statistics can include other activity. The measured workload was fixed-depth chess analysis, so timed bot behavior and performance under Ollama load remain open.

The native executable is from the official Stockfish 19 Windows x86-64 universal release. Its executable SHA-256 is `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`. The default native export `nn-1a298aa575a0.nnue` has SHA-256 `1a298aa575a085434d29027978dc36867fe9c5bcea9376654b7a8eba1e52dfc2`. Reconstructing WASM Full's initialized data segments found all 98,511,183 export bytes at linear-memory offset 35,488. WASM Lite embeds the name `nn-61e7af4bb97d.nnue`, and the native export was absent from its initialized memory. The saved results include each executable, JS, WASM and fixture hash. [Official Stockfish 19 release](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19)

The raw data, process samples, recalculated summary, and v2 JSONL traces are in [Phase 6B results](../tests/benchmarks/phase6b/results). The run-start records identify **Codex** and the source branch and commit. The validator checks saved and trace counts, paired inputs, effective native settings, claimed output positions and move legality. See the [reproduction commands](../tests/benchmarks/phase6b/README.md).
