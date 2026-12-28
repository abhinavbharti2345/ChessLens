---
type: architecture
project: ChessLens
domain: Architecture
status: specification
updated: 2026-12-28
---

# ChessLens — System Architecture

> [!info] Document Status
> **Architecture Specification** — Last Updated: `2026-12-28`

---

## 1. Architectural Principles

1. **Local-First Execution:** The browser SPA is a complete, self-contained chess analysis application. Game parsing, move validation, Stockfish evaluation, move classification, accuracy calculation, and persistence all run locally in the user's browser.
2. **Strict Separation of Concerns:** UI components never talk directly to UCI strings, IndexedDB tables, or Ollama HTTP endpoints. All interactions pass through typed service/store boundaries.
3. **Authoritative Engine Boundary:** Stockfish is the single source of truth for chess evaluations. The AI Coach receives structured, pre-computed engine facts and cannot override evaluations.
4. **Optional Backend Augmentation:** The Python + FastAPI backend is strictly optional. It provides:
   - A clean proxy/orchestrator for Ollama (Qwen3 8B) to avoid browser CORS friction and enforce request cancellation/timeouts.
   - Optional native Stockfish execution for Maximum-depth (26–30+) analysis on desktop/server hardware.
5. **Interchangeable AI Provider:** An abstract `AIProvider` interface decouples coaching logic from Ollama, allowing future local runtimes (e.g., `llama.cpp` server, LM Studio, WebLLM) without changing UI or coaching prompts.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Browser["Browser (Local-First SPA)"]
        UI["React 19 + Tailwind + shadcn/ui"]
        Store["Zustand Stores\n(Game, Analysis, Coach, Settings)"]
        ChessJS["chess.js\n(Rules, FEN, PGN, Legality)"]
        ClassEngine["Analysis & Classification Engine\n(Win%, CPL, Accuracy, Tactics)"]
        DB["Dexie.js / IndexedDB\n(Games, Analyses, Eval Cache, AI Cache)"]
        
        subgraph Workers["Web Workers"]
            SFWorker["Stockfish WASM Worker\n(Multi-threaded / Single-threaded fallback)"]
            BatchWorker["Analysis Coordinator Worker\n(Queue, Cache Lookup, Progressive Stream)"]
        end
    end

    subgraph ExternalAPIs["Public Chess APIs (Read-Only)"]
        ChessCom["Chess.com PubAPI"]
        Lichess["Lichess Web API"]
    end

    subgraph OptionalBackend["Optional Self-Hosted Backend"]
        FastAPI["FastAPI Service\n(REST + SSE)"]
        NativeSF["Native Stockfish Binary\n(UCI Subprocess)"]
    end

    subgraph LocalAI["Local AI Runtime"]
        Ollama["Ollama Server\n(Qwen3 8B)"]
    end

    UI <--> Store
    Store <--> ChessJS
    Store <--> ClassEngine
    Store <--> DB
    Store <--> BatchWorker
    BatchWorker <--> SFWorker
    BatchWorker <--> DB

    Store -- "Sequential / Rate-Limited" --> ChessCom
    Store -- "NDJSON / Rate-Limited" --> Lichess

    Store -. "Optional SSE / REST" .-> FastAPI
    FastAPI -. "UCI Stdio" .-> NativeSF
    FastAPI -. "HTTP Stream" .-> Ollama
    Store -. "Direct Localhost" .-> Ollama

    classDef uiNode stroke:#38bdf8,stroke-width:1.8px;
    classDef coreNode stroke:#8b5cf6,stroke-width:1.8px;
    classDef workerNode stroke:#10b981,stroke-width:1.8px;
    classDef extNode stroke:#f59e0b,stroke-width:1.8px;
    classDef aiNode stroke:#f43f5e,stroke-width:1.8px;

    class UI,Store uiNode;
    class ChessJS,ClassEngine,DB coreNode;
    class SFWorker,BatchWorker workerNode;
    class ChessCom,Lichess extNode;
    class FastAPI,NativeSF,Ollama aiNode;
```

---

## 3. Core Data Flows

### 3.1 Full-Game Analysis Data Flow

```mermaid
sequenceDiagram
    actor User
    participant UI as Game Review UI
    participant Store as AnalysisStore
    participant Cache as Dexie Position Cache
    participant Worker as Stockfish WASM Worker
    participant Classifier as Classification Engine

    User->>UI: Click "Analyze Game" (Preset: Standard, Depth 18)
    UI->>Store: startAnalysis(gameId, config)
    Store->>Store: Extract FENs for all plies via chess.js
    
    loop For each ply (0 .. N)
        Store->>Cache: Lookup (normalizedFen, depth >= target)
        alt Cache Hit
            Cache-->>Store: Return cached EvalResult
        else Cache Miss
            Store->>Worker: UCI position fen + go depth 18 (MultiPV 3)
            Worker-->>Store: Progressive info depth 6..18
            Worker-->>Store: bestmove + final MultiPV lines
            Store->>Cache: Store EvalResult
        end
        Store->>Classifier: Classify ply (prevEval, currEval, bestMove, tactics)
        Classifier-->>Store: MoveClassification + Accuracy + Win%
        Store-->>UI: Stream progressive update (eval graph, badges, progress %)
    end

    Store->>Classifier: Compute White/Black Accuracy & EPR
    Store->>Cache: Persist complete GameAnalysis to IndexedDB
    Store-->>UI: Analysis Complete
```

### 3.2 AI Coaching Data Flow (with Validation & Fallback)

```mermaid
sequenceDiagram
    actor User
    participant UI as AI Coach Panel
    participant CoachSvc as CoachService
    participant Cache as Dexie AI Cache
    participant Provider as AIProvider (FastAPI / Direct Ollama)
    participant Qwen as Ollama (Qwen3 8B)
    participant Validator as Move Validator (chess.js + SF)

    User->>UI: Request explanation for Ply 24 (Blunder)
    UI->>CoachSvc: explainMove(plyContext, skillLevel)
    CoachSvc->>Cache: Check (gameId, ply, skillLevel, promptVersion)
    alt Cache Hit
        Cache-->>UI: Return cached explanation immediately
    else Cache Miss
        CoachSvc->>CoachSvc: Build structured JSON payload (FEN, PVs, CPL, Tactics)
        CoachSvc->>Provider: Stream request (with AbortSignal)
        alt Ollama Available
            Provider->>Qwen: POST /api/chat (stream: true)
            Qwen-->>Provider: Token stream
            Provider-->>CoachSvc: Stream chunks (strip/handle <think> if configured)
            CoachSvc->>Validator: Verify any suggested SAN/UCI moves are legal in FEN
            Validator-->>CoachSvc: Annotate/filter invalid move claims
            CoachSvc->>Cache: Save validated response
            CoachSvc-->>UI: Render streamed Markdown + clickable move links
        else Ollama Unavailable / Timeout
            Provider-->>CoachSvc: ServiceUnavailableError
            CoachSvc-->>UI: Deterministic Template Fallback (using Stockfish PV & tactics)
        end
    end
```

---

## 4. Module Boundaries (Frontend)

```text
src/
├── app/                # Routing, layout shell, global providers
├── components/
│   ├── ui/             # shadcn/ui primitives
│   ├── board/          # Chessboard wrapper, arrows, eval bar, coordinates
│   ├── review/         # Move list, classification badges, eval graph, accuracy cards
│   ├── coach/          # AI chat, move explanation card, fallback renderer
│   └── import/         # Chess.com, Lichess, PGN, FEN, board editor
├── core/
│   ├── chess/          # chess.js wrappers, PGN/FEN utilities, opening ECO matcher
│   ├── engine/         # Stockfish UCI parser, Worker pool, hardware detector, presets
│   ├── analysis/       # Win%, CPL, classification rules, accuracy, EPR, tactical detector
│   └── ai/             # AIProvider interface, Ollama/FastAPI adapters, prompt builder, move validator
├── db/                 # Dexie.js schema, repositories, cache eviction
├── stores/             # Zustand state slices (game, analysis, engine, coach, settings)
└── pages/              # 9 top-level application pages
```

---

## 5. Interchangeable AI Provider Architecture

To avoid coupling the frontend to Ollama's exact wire format, all AI requests flow through a single interface:

```typescript
export interface AIProvider {
  readonly id: string;
  readonly name: string;
  checkHealth(signal?: AbortSignal): Promise<AIHealthStatus>;
  streamCompletion(
    request: CoachPromptRequest,
    onChunk: (chunk: AIStreamChunk) => void,
    signal?: AbortSignal
  ): Promise<AIStreamResult>;
}
```

Implementations:
1. **`FastAPIAIProvider` (Recommended when backend is running):** Calls `/api/v1/coach/stream` via SSE.
2. **`DirectOllamaProvider` (Zero-backend mode):** Calls `settings.ollamaBaseUrl` (`/api/chat`) directly from the browser.
3. **`DeterministicFallbackProvider`:** Automatically invoked when no LLM runtime is reachable; formats Stockfish evaluation deltas, principal variations, and detected tactical motifs into structured coaching bullets.

---

## 6. Security & Fair-Play Architecture

- **Input Sanitization:** All imported PGNs, Chess.com/Lichess JSON payloads, and FEN strings are validated through `chess.js` before entering state or storage. LLM Markdown outputs are rendered safely (no raw `dangerouslySetInnerHTML`) with move links validated against legal moves.
- **No Live-Game Hooks:** ChessLens has no browser extension, WebSocket listener to live game rooms, or screen-capture capability.
- **Rate-Limit Respect:** External Chess.com and Lichess fetchers enforce sequential request queues, identifiable `User-Agent` headers (where allowed by browser/backend), `ETag` caching, and `HTTP 429` exponential/60-second backoff.
- **SSRF Protection (FastAPI):** Configurable `OLLAMA_BASE_URL` is validated against an allowlist or explicit admin configuration; the backend does not proxy arbitrary user-supplied URLs.
