# ChessLens Phase 6 integration baseline

The branch `integration/phase6-baseline` starts directly at AGY's [Phase 6D verification](PHASE6D_VERIFICATION_REPORT.md), commit `352ebc1`. Its parent is the verified Play Bot commit `23f7259`. The baseline adds the release and cancellation checks below. The earlier reports keep their original scope and test counts.

## History

Git ancestry checks covered the following 22 milestones.

| Stage | Ancestors |
| --- | --- |
| Phases 1–3 | `cfad5ea`, `224a345`, `4cbd3dc` |
| Coach, holdout and monitor integration | `89f4002`, `ee67f6e`, `a88993f`, `821b836`, `280d370` |
| Accuracy and adaptive analysis | `bb43ae4`, `c664b6e`, `0ad7a3c`, `d2b8960` |
| Native Stockfish and performance | `2554a5b`, `5c958b2` |
| Unified review and verification | `6bc0dfa`, `e8a7f51`, `4ae2ed9`, `32f5cae`, `2be4c8f` |
| Native Play Bot and verification | `ef6bddc`, `23f7259`, `352ebc1` |

The existing merge `6bc0dfa` already joins the accepted Phase 5 and native engine branches. The separate preparation commit `f93a248` on `agy/phase5-analysis-accuracy` remains on its original branch. Its four files have later versions in the verified Phase 6C tree, including corrected FEN fixtures and expanded tests. The integration uses those later versions.

## Defaults and lifecycle

Game Review starts with WASM Lite, Fixed depth and the Standard preset. Play Bot starts with WASM Lite. Native execution requires explicit opt-in. The web and API coach providers request `qwen3:8b` with thinking disabled. The shipped API reserve is 2,048 MiB. The smaller reserve in an earlier browser verification was local to that test process.

AGY's cross-session fix kept the previous native release visible to an immediate rematch. The integration extends this ordering to a pending acquisition that is cancelled before it returns a lease. A late lease is closed before the replacement starts. The queue waits for settlement, while the originating operation handles its own error. A failed DELETE stops heartbeats and is logged. A rejected release cannot block a later match or create an unhandled rejection. A queued turn that is cancelled or flags cannot acquire a worker or play a move.

The queue covers one browser module. The API remains the authority across tabs and clients. If a release fails and the server still holds the lease, it can reject a new native request. Play Bot can then use its WASM fallback. The server reclaims an abandoned idle lease after 45 seconds.

## Verification

The baseline used the locked pnpm dependencies and the verified Windows Stockfish 19 executable. The API suite exercised real UCI searches and both release orders. The browser-store regressions covered immediate rematch, a failed DELETE, cancellation during acquisition and a clock expiring during cleanup.

| Check | Result |
| --- | --- |
| Workspace typechecks | 6 passed |
| Package tests | 38 passed |
| Web tests | 88 passed in 35 files |
| API tests with real Stockfish | 34 passed, 2 upstream deprecation warnings from Starlette and python-chess |
| Production web build | Passed, 2,107 modules |
| Graphify | Updated in the integration worktree |

The failed-DELETE test runs in Vitest's Node environment because the installed jsdom lacks `AbortSignal.any`. The Play Bot store tests run in jsdom. The native release tests used the verified Windows universal binary with SHA-256 `45bc8e4969147db9c2eb533810637994619bff0eacc81ccfd9854394901bcbd0`.

The [Phase 6B](NATIVE_STOCKFISH_PHASE6B.md), [Phase 6C](COMBINED_ENGINE_BENCHMARK.md) and [Phase 6D](NATIVE_PLAY_BOT.md) archives passed all 27 SHA-256 checks. The earlier Chrome and performance measurements remain the evidence for those builds. The integration used targeted lifecycle tests and the full regression suite.

The paired bot results are descriptive. The lower Elo presets were indistinguishable against the reference opponent, and some games reached the ply cap. Native review capacity depends on free memory, and the previous combined comparison gated eight-worker native runs. These limitations support retaining the current opt-in settings.
