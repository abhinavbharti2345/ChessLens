# Native Play Bot · Phase 6D

## Desktop setup

Play Bot starts with WASM Lite. To enable the optional desktop engine, follow the [verified binary setup](NATIVE_STOCKFISH.md), set `NATIVE_STOCKFISH_PATH` for the local API, and enable `VITE_ENABLE_NATIVE_ENGINE=true` for the web app. The Play setup shows an engine selector when the localhost API reports a configured binary. Selecting Native Stockfish applies to Play Bot separately from Game Review. The saved match continues to use the existing approximate strength label.

The desktop build used here was Stockfish 19 Windows x86-64 universal, SHA-256 `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`. The verified binary advertised Skill Level 0–20, UCI_Elo 1320–3190, UCI_LimitStrength and MultiPV up to 256. This integration uses the existing executable and network verification. No executable is bundled.

## Engine ownership and strength

The browser acquires the Play Bot coordinator token for the match. It prevents background live analysis and yields to review. The first native turn requests one exclusive lease through `POST /api/v1/engine/bot/{uuid}`. The API checks free memory, shuts down the idle live worker and pins the verified binary and NNUE. The desktop plan uses one worker, one thread and 32 MiB hash. The API retains the shipped 2,048 MiB reserve and requires 384 MiB of headroom per worker. The browser renews the lease every 15 seconds. Idle leases expire after 45 seconds if renewal stops.

The bot's `/search` route accepts only bounded typed options and replayable position history. The localhost and allowed-origin checks apply to all engine routes. Review and bot UUIDs are purpose-bound. The API rejects concurrent claims on a worker. A separate UCI process holds bot strength settings, and release retires it before another lease is admitted. The general analysis routes continue to use their existing limits.

| Target | Search | Strength and selection |
| --- | --- | --- |
| 400–1319 | Depth 1, MultiPV 10, 6 or 5 | Skill 0, weighted candidates with the existing loss thresholds |
| 1320–3189 | Depth 10, 14 or 17, MultiPV 3 | Skill 20, UCI_LimitStrength and UCI_Elo. Preserve a handicapped bestmove when it differs from PV1. |
| 3190–3200 | Depth 18, MultiPV 3 | Skill 20, unrestricted |

The V2 complexity, personality, candidate selection, randomized pacing and time-trouble rules are shared. The existing tie-break applies to nearby alternatives, and time trouble reduces MultiPV to one. Native acknowledgements expose the applied settings and the worker PID. Both adapters supply White-perspective scores and the actual move prefix from the initial position. The store checks the current FEN, match identity, cancellation signal and legal move before committing a reply.

## Clocks and recovery

The store uses a monotonic clock. A UI tick consumes the elapsed interval since the preceding clock update. Search completion, move submission and resignation also settle the clock. The humanized delay is the remaining part of the target after search and API overhead, bounded by the remaining clock and execution reserve. A flag ends the match before a move can be applied. Increments are applied once when the turn changes. Takeback cancels pending work and removes increments for undone moves.

Quit, restart, navigation, resignation, timeout and terminal games release their session. The backend deletes only the owned lease. A late search, delay or saved-game promise cannot update the replacement game. A native start or search failure switches the current match to WASM Lite and displays the fallback. A cancelled turn cannot trigger that retry.

The [Phase 6 integration](PHASE6_INTEGRATION.md) serializes native lease acquisition and cleanup across matches in the same browser module. A rapid rematch waits for the preceding DELETE, including cleanup of an aborted acquisition. The queue advances after a failed release, logs the failure and lets the API decide whether a replacement lease is available. A cancelled turn checks its abort signal before requesting a worker. The wait counts against the bot's clock.

The Phase 6C warning was reproduced by suspending the stream immediately after its search acknowledgement, shutting down the owned process and closing the stream. Python-chess set an exception on the search completion future after the service cleared its engine reference. Cleanup now awaits the original search's completion even in that order. The regression checks both release orders with a loop exception handler and garbage collection. This reproduces the warning signature. The historical console output lacked a timestamp and request ID, so the exact original request remains unknown.

## Verification

All six workspace typechecks, 38 package tests, 83 web tests, 33 API tests, the production build and eight Chrome smoke scenarios passed. Pytest emitted two dependency deprecation warnings. The API shutdown produced no unhandled engine warning, and no Stockfish processes remained after shutdown.

The API tests include actual UCI option changes, a ten-line search, history transmission, fresh unrestricted analysis, origin and schema validation, exclusive admission, and an owned process killed mid-search. A real Chrome smoke exercises the default WASM path, native PID reuse and history, rematch, resignation, takeback, transport failure and navigation. The transport failure is injected only in the smoke harness. The clock tests cover expiration without intervening UI ticks, a residual delay with a tick during search, cancellation and stale results.

## Paired Chrome benchmark

The benchmark runs the application store in the Play page in an isolated Chrome profile. The opponent is a separate single-threaded WASM Lite worker at depth five and 32 MiB hash. It selects from three PVs using the same seeded RNG in the first six plies, then plays its bestmove. The reference worker resets between games. It runs sequentially with the bot search. Both tested backends use one thread and 32 MiB hash, the same V2 settings, the same seeds and both colors. The native and Lite networks differ. This measures the two available products against the same opponent.

The main set uses 400, 800, 1400, 2400 and 3200 with four seeds and two sides per level. The 1+0 clock uses Instant pacing to isolate search and transport. The additional 2+1 games use Human and Fast pacing at 800 and 2400 on both sides. The driver stops after the first completed bot turn at or beyond 120 or 12 plies respectively. A bot playing White can therefore reach 121 or 13 plies. A cap is an unfinished game. The reported outcomes describe this opponent and sample, with no independent Elo calibration.

Each game reports the complete position history, search parameters, native acknowledgements, received PVs, selected move, search latency and actual clock deductions. The summary independently replays all moves with python-chess. It checks the requested FEN, move prefix, options, legality, terminal result, PID reuse and clock continuity. Search latency includes acquisition, startup and API transport. The clock discrepancy is the absolute difference between measured turn duration and the pre-increment deduction. Timing uses the same browser monotonic clock for both measurements.

### Results

The runs used Chrome 159 on a Ryzen 9 9955HX with 32 logical processors and about 16 GiB RAM. The lowest free memory sampled at a game boundary was 2,670 MiB. Games ran sequentially. The matched browser worker used WASM Lite MT with one search thread. Its single-threaded reference opponent used the ST build.

| Instant target | Native W/D/L/capped | WASM W/D/L/capped | Native median / P95 search ms | WASM median / P95 search ms |
| --- | --- | --- | ---: | ---: |
| 400 | 0/0/8/0 | 0/0/8/0 | 19.3 / 38.5 | 16.8 / 35.9 |
| 800 | 0/0/8/0 | 0/0/8/0 | 21.3 / 34.1 | 17.8 / 32.2 |
| 1400 | 0/0/8/0 | 0/0/8/0 | 28.2 / 60.8 | 35.1 / 93.4 |
| 2400 | 1/0/2/5 | 1/0/2/5 | 605.0 / 926.6 | 816.8 / 921.0 |
| 3200 | 8/0/0/0 | 8/0/0/0 | 561.8 / 921.6 | 802.5 / 914.4 |

Of 40 main pairs, 34 had two completed games. Both backends scored the same in 33 pairs. Native scored higher in one pair. The other six pairs contained at least one capped game. The outcomes distinguish the extremes against this opponent but cannot rank 400, 800 and 1400. The high number of unfinished 2400 games limits interpretation. There is no calibrated Elo or meaningful backend strength advantage established by these results.

| All 48 games per backend | Native | WASM |
| --- | ---: | ---: |
| Legal plies | 3,190 | 3,034 |
| Bot moves | 1,594 | 1,516 |
| First-turn search median / P95 ms | 1,424 / 1,927 | 354 / 1,040 |
| Subsequent search median / P95 ms | 44 / 919 | 59 / 916 |
| Turn median / P95 ms | 88 / 933 | 158 / 924 |
| Maximum clock discrepancy ms | 0.135 | 0.120 |
| Timeouts | 0 | 0 |

The native first turn includes lease acquisition, network verification and a new UCI process. The median for subsequent searches is lower than the browser median, but differing game lengths and positions make these descriptive timings. Each native match retained a single PID. All 6,224 plies were legal. For Elo-limited play, 407 native and 335 WASM bestmoves differed from PV1. Every one was preserved by the candidate selector.

The short pacing games contributed 52 bot turns per backend. Native inserted a delay above 1 ms on 34 turns, WASM on 30. When search alone reached the target, neither backend added a delay above 1 ms. At 800, median turn time was 300 ms native and 272 ms WASM in Human mode, and 126 ms and 125 ms in Fast mode. The deliberate flag tests were separate from the measured games. In Chrome, both backends expired with zero moves after the clock was reduced to 1 ms, and a concurrent live analysis request left the live store idle.

### Data and reproduction

The [raw archives](../tests/benchmarks/phase6d/results/) include the game records, shared v2 events for both benchmark invocations and the final Chrome smoke, the [summary](../tests/benchmarks/phase6d/results/summary.json) and [checksums](../tests/benchmarks/phase6d/results/SHA256SUMS). The traces identify Codex on `codex/phase6d-native-play-bot` at `ef6bddc`. The initial harness counted case 1 as passed before the Play page finished mounting. That zero-ply attempt remains in the raw data and is excluded from every result. A second run replayed only that case after waiting for the setup controls. The first trace also labeled WASM bot dispatch as ST. The returned adapter results identify MT, and the harness now labels the bot and opponent separately.

From the project root, run the isolated API at `127.0.0.1:8027` with `ALLOWED_ORIGINS=http://127.0.0.1:5197` and the verified binary. Start Vite at `127.0.0.1:5197` with native enabled and `VITE_API_BASE_URL=http://127.0.0.1:8027/api/v1`. Use a fresh output path for new measurements. The paired runner can resume valid games in the same file.

```powershell
node tests/benchmarks/phase6d/smoke.mjs "C:/Program Files/Google/Chrome/Application/chrome.exe" http://127.0.0.1:5197
node tests/benchmarks/phase6d/paired.mjs "C:/Program Files/Google/Chrome/Application/chrome.exe" http://127.0.0.1:5197 test-results/phase6d/games.jsonl
python tests/benchmarks/phase6d/summarize.py tests/benchmarks/phase6d/results/games.jsonl.gz
```

The monitor reads the live v2 stream under `tools/benchmark-monitor/runs/`. The benchmark records actual search dispatches, native acknowledgements, played positions, completed plies and clock time. The archived summary can be regenerated without running a new game.
