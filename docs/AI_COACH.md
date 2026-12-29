---
type: specification
project: ChessLens
domain: AI
status: specification
updated: 2026-12-28
---

# ChessLens — AI Coach Architecture (Qwen3 8B via Ollama)

> [!info] Document Status
> **Technical Specification** — Last Updated: `2026-12-29` (Phase 4 Baseline Closed)

---

## 1. Design Philosophy & Model Policy

The AI Coach translates Stockfish's numerical evaluations and tactical motifs into clear, encouraging, human-readable coaching using **Qwen3 8B** (`qwen3:8b`) running locally via **Ollama**.

- **Default Model (`qwen3:8b`, `think: false`):** Retained as the default production model after Phase 4 benchmarking and independent holdout cross-evaluation (fits 100% in 8 GB GPU VRAM at `num_ctx: 4096` with lower latency and consistent reliability).
- **Optional Quality Model (`qwen3.5:9b`, `think: false`):** Supported as an optional alternative when slightly higher VRAM/RAM headroom and latency (`+0.5s–1.6s`) are acceptable; not set as default.
- **Thinking Mode (`think: false`):** Disabled by default across backend and frontend to avoid multi-second/90s stalls and `num_ctx=4096` exhaustion.

**Golden Rule:** *Stockfish evaluates; Qwen3 explains.* The LLM is **never** asked to calculate chess tactics from scratch or invent evaluations. Every prompt is grounded in structured Stockfish + `chess.js` facts, and every move suggested by the LLM is validated before being presented as playable.

---

## 2. Structured Context Payload

Whenever the user requests a move explanation, game summary, or asks a question in Coaching Chat, the frontend assembles a structured `CoachContextPayload`:

```typescript
export type SkillLevel = 'beginner' | 'intermediate' | 'advanced' | 'master';

export interface CoachMoveContext {
  fenBefore: string;
  fenAfter: string;
  ply: number;
  moveNumber: number;
  sideToMove: 'w' | 'b';
  playerMoveSan: string;
  playerMoveUci: string;
  bestMoveSan: string;
  bestMoveUci: string;
  classification: MoveClassification;
  evalBefore: EngineScore;       // Normalized to White
  evalAfter: EngineScore;        // Normalized to White
  winProbBefore: number;         // Side-to-move Win% [0..100]
  winProbAfter: number;          // Side-to-move Win% [0..100]
  centipawnLoss: number;
  winProbLoss: number;
  principalVariations: Array<{
    multipv: number;
    score: EngineScore;
    pvSan: string[];             // Top 5-8 moves in SAN
  }>;
  tacticalPatterns: string[];    // e.g., ["Hanging Knight on f6", "Back-rank mate threat"]
  openingName?: string;
  ecoCode?: string;
  recentMoveHistorySan: string[]; // Last 8-12 half-moves for context
}

export interface CoachPromptRequest {
  mode: 'explain_move' | 'game_summary' | 'chat' | 'puzzle_hint' | 'training_plan';
  skillLevel: SkillLevel;
  moveContext?: CoachMoveContext;
  gameSummaryContext?: GameSummaryPayload;
  userMessage?: string;
  conversationHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
}
```

---

## 3. Coaching Capabilities

1. **Move-by-Move Explanations:** Explains why a move was Brilliant, Good, Inaccuracy, Mistake, or Blunder, referencing the exact eval swing and best alternative.
2. **Mistake & Blunder Breakdown:** Contrasts what the player's move allowed vs. what `bestMoveSan` achieved.
3. **Tactical & Strategic Analysis:** Explains detected motifs (pins, forks, weak squares, king safety, pawn structure).
4. **Complete Game Summaries:** Synthesizes opening phase, turning points (largest WPL swings), endgame conversion, and key takeaways.
5. **Interactive Coaching Chat:** Answers follow-up questions ("Why doesn't `Ng5` work here?") using the current board FEN and Stockfish PVs.
6. **Mistake-Based Puzzle Hints:** Gives progressive hints (1st hint: motif/piece; 2nd hint: target square) without immediately spoiling the solution.
7. **Personalized Improvement Recommendations:** Analyzes patterns across recent games (e.g., recurring opening inaccuracies or endgame time-trouble blunders).
8. **Skill-Level Adaptation:**
   - **Beginner (<1000):** Simple language, focus on hanging pieces, basic checkmates, and piece development.
   - **Intermediate (1000–1600):** Tactical motifs, pawn structure basics, king safety, and 2–3 move calculation.
   - **Advanced (1600–2100):** Concrete variations, prophylaxis, piece activity, and endgame technique.
   - **Master (2100+):** Concise, variation-dense, positional nuances, and exact eval trade-offs.

---

## 4. Qwen3 8B Integration Details

### 4.1 Handling `<think>` Reasoning Tokens
Qwen3 8B supports thinking/reasoning mode (`<think>...</think>` blocks).
- For **on-demand move explanations** and **streaming chat**, ChessLens either:
  - Passes `/no_think` or Ollama `think: false` (when supported by the user's Ollama version) for low-latency responses (~1–3s), **or**
  - Streams `<think>` tokens into a collapsible *"Coach is thinking..."* indicator while rendering only the final answer cleanly in the main card.

### 4.2 Prompt Discipline
System prompt rules enforced on every call:
- *"You are ChessLens Coach. Stockfish evaluations provided in the JSON context are ground truth. Never contradict the engine evaluation. Only cite moves from the provided principal variations or legal moves in the position. Keep explanations concise (3–5 sentences for move explanations)."*

---

## 5. Move Suggestion Validation Pipeline

LLMs can occasionally hallucinate illegal chess moves (e.g., moving a pinned piece or jumping over a pawn). ChessLens validates **every** move token in the AI response:

1. **Extraction:** Parse SAN-like tokens (e.g., `Nf3`, `O-O`, `Qxh7+`, `e8=Q`) from the completed or streamed response.
2. **Legality Check (`chess.js`):** Test each extracted move against `fenBefore` (or `fenAfter` depending on context).
3. **Engine Sanity Check:** If the AI recommends an alternative move that is legal but **not** in Stockfish's top PVs, flag it or cross-check if it loses > 150 cp compared to `bestMove`.
4. **UI Rendering:**
   - **Valid moves** render as interactive clickable pills (clicking previews the move on the board).
   - **Illegal hallucinated moves** are stripped of clickability and marked or omitted in post-processing so users are never misled.

---

## 6. Streaming, Caching, Cancellation & Graceful Fallback

| Mechanism | Implementation |
|---|---|
| **On-Demand Execution** | AI explanations are **never** auto-fired for all 80 moves of a game. They run only when the user selects a move or clicks "Explain" / "Generate Summary". |
| **Streaming** | Uses `fetch` + `ReadableStream` (SSE from FastAPI or NDJSON from Ollama) so tokens appear immediately. |
| **Cancellation** | Every request binds an `AbortController`. Navigating to a different move or clicking "Stop" aborts the HTTP stream immediately. |
| **IndexedDB Caching** | Keyed by `(gameId, ply, skillLevel, promptVersion)`. Re-visiting a previously explained move loads instantaneously from Dexie.js. |
| **Graceful Fallback** | If Ollama is offline, times out (>10s to first token), or `qwen3:8b` is missing, ChessLens automatically switches to `DeterministicFallbackProvider`, generating a clear structured summary directly from Stockfish's `bestMoveSan`, `centipawnLoss`, `principalVariations`, and `tacticalPatterns`. |

---

## 7. What-If Mode, Progressive Hint Mode & Prompt Grounding

- **Single-Source Prompts (`packages/shared-config/src/coachPrompts.json`):** Shared between TypeScript (`@chesslens/shared-config`) and Python (`apps/api/app/prompts/coach_prompts.py`), with `temperature: 0.15`, `num_ctx: 4096`, `think: false`, and automatic `conversation_history` trimming (`<= 6000` chars).
- **Word-Labeled Context & Deterministic Piece/Capture Identity:** `serializeMoveContextForLlm` strips raw numeric scores and sends explicit `movingSide`, `opponentSide`, `movedPiece`, `capturedPiece` (piece type + color + square, including en passant), `evalBeforeText`, `evalAfterText`, `winChanceSummary`, `playedMoveSummary`, `bestLineNumbered`, `alternativeLinesBefore` (when pre-move candidates apply, e.g. Hint Level 4), and `continuationType` (`forced mate` vs `one possible continuation, not forced`).
- **What-If Mode (`mode: "what_if"`):** Triggered when playing a legal alternative move on the Game Review board. Stockfish evaluates the resulting position first, then Qwen3 explains the continuation/refutation alongside clickable PV pills, discarding stale responses if the user steps away.
- **Progressive Hint Mode (`packages/analysis-core/src/hints.ts` & `useCoachStore.ts`):**
  - **Level 1 (Theme):** Deterministic strategic/tactical clue without naming the piece, origin square, destination, or move.
  - **Level 2 (Piece):** Deterministic piece name + amber origin-square highlight on `ChessboardPanel`, hiding destination, board arrows, and `EngineLinesPanel`.
  - **Level 3 (Idea):** Explains the tactical idea without revealing the exact move or arrows.
  - **Level 4 (Reveal):** Reveals the best move, destination square, green board arrow, engine PV (stripped to `fenAfter` for `principalVariations`), `alternativeLinesBefore` from `fenBefore`, and streams Qwen3's explanation. Hint state resets automatically when navigating to another position.
