# Independent Phase 4 holdout preparation

This worktree contains a frozen, 30-position holdout prepared independently of the Phase 4 model responses and checker corrections. No Ollama requests were made.

## Artifacts

- `holdout-positions.json`: positions before and after the played move, the move and side, and Stockfish 19 Lite depth-18 MultiPV-3 scores and principal variations for both boards.
- `holdout-rubric.md`: blind qualitative rubric and uncertainty guidance.
- `prepare-holdout.mjs`: reproducible generator. It uses the original benchmark dataset only for exclusion and the installed workspace `chess.js` plus Stockfish CLI path supplied on the command line.

The generator canonicalizes positions using the first four FEN fields, thereby ignoring move counters and rejecting board/side/castling/en-passant-equivalent transpositions against the original dataset's before and after positions. It also rejects duplicates within the holdout. The saved artifact has 30 distinct positions and zero overlap with the 91 canonical original before/after position keys. Both before and after positions have Stockfish results.

The seeds cover opening (6), middlegame (6), endgame (5), tactical (6), defensive (4), and positional (3) contexts, with both colors to move. MultiPV provides three engine alternatives for each analyzed position. This set does not claim a separately balanced forced-mate/delayed-mate stratum; those cases should be explicitly added and re-frozen if required before inference.

## Freeze

SHA-256 of `holdout-positions.json`:

`99082d8eada427af129f8fcb24d82da089e255d6a63d424b65559f5cc3e6df5e`

Recompute with `Get-FileHash holdout-positions.json -Algorithm SHA256` from this worktree. Do not edit the JSON after inference begins. Any correction requires a new version, checksum, and frozen approval before model outputs are collected.

## Evaluation status

Preparation only. Paired inference remains blocked until AGY's checker corrections are committed and integrated into this worktree. Use identical prompts, settings, and one response per model per position; keep the qualitative mapping sealed; report paired per-position differences and position-level uncertainty.
