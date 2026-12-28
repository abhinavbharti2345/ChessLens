---
type: specification
project: ChessLens
domain: Features
status: specification
updated: 2026-12-28
---

# ChessLens — Feature Specification

> [!info] Document Status
> **Functional Requirements Specification** — Last Updated: `2026-12-28`

---

## 1. Core Feature Modules

### 1.1 Game Import
1. **Chess.com Username Import:** Enter username, browse monthly archives, filter by time control (Bullet/Blitz/Rapid/Daily) & date, select completed games to import and store locally.
2. **Lichess Username Import:** Enter username, stream recent completed games via NDJSON, filter by variant/rated/speed, import into Dexie.js.
3. **PGN File Upload:** Drag-and-drop or file picker (`.pgn`, max 2 MB); supports single or multi-game PGN files with batch import preview.
4. **Manual PGN Input:** Paste raw PGN text with live syntax/legality validation via `chess.js`.
5. **FEN Import:** Paste any valid FEN string to launch directly into the Analysis Board.
6. **Manual Position Setup:** Interactive spare-piece palette to place/remove pieces, set side-to-move, castling rights, and en passant square, with legality check (both kings present, no pawns on 1st/8th rank).
7. **Local Game History:** Quick-resume list of recently imported/analyzed games stored in IndexedDB.

### 1.2 Chess Analysis
- **Interactive Chessboard:** Drag-and-drop + click-to-move, legal move dot indicators, capture rings, last-move highlights, check highlights.
- **Live Evaluation Bar:** Vertical bar animated smoothly between White/Black advantage; displays `+1.4`, `-0.8`, or `M3` / `#3`.
- **Best-Move & Threat Arrows:** Color-coded SVG arrows on the board for top engine move (`PV1`), secondary lines (`PV2`, `PV3`), and played move.
- **Multiple Engine Variations:** Configurable 1–5 MultiPV lines with clickable SAN moves that jump into exploratory sub-variations.
- **Move Navigation:** First (`|<<`), Previous (`<`), Play/Pause Auto-step, Next (`>`), Last (`>>|`), plus keyboard shortcuts (`←`, `→`, `↑`, `↓`, `f` to flip).
- **Board Flipping:** Instant 180° orientation toggle (auto-orients to user's side when imported by username).
- **Opening Identification:** Live ECO code & opening name (e.g., `B90 Sicilian Defense: Najdorf`) matched against local opening dataset.
- **Alternative Move Exploration:** Playing any legal move on the board creates a non-destructive branch/variation in the move tree so users can test "what-if" lines against Stockfish.
- **Configurable Engine Depth:** Quick (12), Standard (18), Deep (22), Maximum (26–30), or custom.
- **Full-Game Analysis:** Progressive ply-by-ply evaluation with live progress bar and cancellation.
- **Evaluation Graph:** Interactive Recharts area chart across all plies; clicking any point jumps directly to that move.
- **White & Black Accuracy Percentages:** Displayed prominently in accuracy cards.
- **Estimated Performance Rating (EPR):** Heuristic game rating estimate for White and Black.

### 1.3 Move Classification
Supports all 10 classifications defined in [[ANALYSIS_ALGORITHMS]]:
- **Brilliant** (`!!`), **Great** (`!`), **Best** (`★`), **Excellent**, **Good**, **Book**, **Inaccuracy** (`?!`), **Mistake** (`?`), **Blunder** (`??`), **Forced**.

### 1.4 AI Coach (Qwen3 8B via Ollama)
- Move-by-move explanations, mistake/blunder breakdowns, recommended alternatives, tactical pattern explanations, strategic position analysis, complete game summaries, interactive coaching chat, mistake-based puzzle hints, personalized improvement tips, and 4 skill-level presets (Beginner, Intermediate, Advanced, Master).
- Graceful deterministic fallback when Ollama is unavailable.

---

## 2. Application Pages (9 Views)

| # | Page | Route | Primary Purpose & Key Components |
|---|---|---|---|
| 1 | **Dashboard** | `/` | Overview of recent games, average accuracy trend chart, mistake distribution summary, quick-import CTA, and "Continue Practice" card. |
| 2 | **Game Review** | `/review/:gameId` | Flagship single-screen workspace: Board + Eval Bar, Player headers, Move List + Badges, Eval Graph, Accuracy Cards, Classification Counts, Opening Badge, Engine Lines, AI Coach Panel, and Analysis Progress/Controls. |
| 3 | **Analysis Board** | `/analysis` | Freeform sandbox board for FENs, custom setups, or exploring variations with live MultiPV Stockfish and on-demand AI Coach chat. |
| 4 | **Import Game** | `/import` | Tabbed importer: Chess.com, Lichess, PGN Upload/Paste, FEN, and Manual Board Editor. |
| 5 | **Game Library** | `/library` | Searchable, filterable table/grid of all locally stored games (filter by source, result, opening, date, accuracy, analyzed status) with bulk delete & PGN/JSON export. |
| 6 | **AI Coach** | `/coach` | Dedicated conversational coaching hub: review cross-game improvement insights, ask general chess strategy questions, or inspect any saved game with full-screen chat. |
| 7 | **Practice & Mistake Trainer** | `/trainer` | Spaced-repetition puzzle mode generated automatically from the user's own Inaccuracies/Mistakes/Blunders. Users play the winning/best move on the board with progressive AI/engine hints. |
| 8 | **Opening Explorer** | `/openings` | Interactive tree backed by the local ECO dataset + the user's own Game Library stats (win/draw/loss rates and average accuracy by opening). |
| 9 | **Settings** | `/settings` | Engine preset & hardware allocation (Threads, Hash, MultiPV, Native backend toggle), Ollama endpoint & Qwen3 8B health check, Skill Level, Board/Piece theme, and Local Storage/Cache management. |
