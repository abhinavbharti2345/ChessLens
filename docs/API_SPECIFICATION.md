---
type: specification
project: ChessLens
domain: API
status: specification
updated: 2026-12-28
---

# ChessLens — API Specification

> [!info] Document Status
> **REST, SSE & External API Contract** — Last Updated: `2026-12-28`

---

## 1. Optional FastAPI Backend API (`/api/v1`)

The FastAPI backend is **optional**. When deployed, it provides Ollama proxying/streaming, health diagnostics, and optional native Stockfish analysis.

### 1.1 Endpoints Overview

| Method | Path | Purpose | Response Type |
|---|---|---|---|
| `GET` | `/api/v1/health` | Check backend, Ollama, Qwen3 8B, and native Stockfish status | `application/json` |
| `POST` | `/api/v1/coach/stream` | Stream AI coaching response (move explain, summary, chat, hint) | `text/event-stream` (SSE) |
| `POST` | `/api/v1/engine/analyze` | Optional native Stockfish evaluation for a FEN | `application/json` |
| `POST` | `/api/v1/engine/analyze-game` | Optional native Stockfish full-game analysis stream | `text/event-stream` (SSE) |

### 1.2 `GET /api/v1/health`

**Response (`200 OK`):**
```json
{
  "status": "ok",
  "ollama": {
    "reachable": true,
    "baseUrl": "http://localhost:11434",
    "configuredModel": "qwen3:8b",
    "modelAvailable": true
  },
  "nativeStockfish": {
    "available": true,
    "version": "Stockfish 17",
    "maxThreads": 8
  }
}
```

### 1.3 `POST /api/v1/coach/stream`

**Request Body:** Matches `CoachPromptRequest` (see [[AI_COACH]]).

**SSE Event Stream:**
```text
event: token
data: {"text": "Playing "}

event: token
data: {"text": "Nxe5? "}

event: done
data: {"model": "qwen3:8b", "totalTokens": 142, "durationMs": 1840}
```

**Error Event (`503` or `event: error`):**
```json
{
  "code": "OLLAMA_UNAVAILABLE",
  "message": "Could not connect to Ollama at http://localhost:11434",
  "fallbackRecommended": true
}
```

### 1.4 `POST /api/v1/engine/analyze`

**Request Body:**
```json
{
  "fen": "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
  "depth": 26,
  "multipv": 3,
  "threads": 4,
  "hashMb": 256
}
```

**Security & Validation:**
- `fen` is validated by `python-chess` (`chess.Board(fen)`); invalid FENs return `422 Unprocessable Entity`.
- `depth` is bounded (`1 <= depth <= 32`), `threads` (`1 <= threads <= max_configured`), `hashMb` (`16 <= hashMb <= 1024`).

---

## 2. External Public Chess APIs (Client-Side Fetch)

ChessLens fetches completed games from Chess.com and Lichess using **sequential, rate-limit-respecting requests** directly from the browser (no backend proxy required).

### 2.1 Chess.com Published Data API (PubAPI)
- **Archives List:** `GET https://api.chess.com/pub/player/{username}/games/archives`
- **Monthly Games:** `GET https://api.chess.com/pub/player/{username}/games/{YYYY}/{MM}`
- **Compliance Rules:**
  - Execute requests **strictly sequentially** (1 in-flight request at a time, ~500–1000ms pacing between monthly archive fetches).
  - Respect `ETag` / `Last-Modified` headers and cache monthly archives in memory/IndexedDB.
  - On `HTTP 429`, halt and display a clear retry-after message with exponential backoff.

### 2.2 Lichess Web API
- **Games Export:** `GET https://lichess.org/api/games/user/{username}?max=50&pgnInJson=true&evals=false&opening=true`
- **Headers:** `Accept: application/x-ndjson` (plus optional user-supplied `Authorization: Bearer <token>` in Settings for smoother limits).
- **Compliance Rules:**
  - **Only 1 concurrent request** at a time.
  - On `HTTP 429 Too Many Requests`, enforce a mandatory **60-second cooldown** before allowing another Lichess API request.

---

## 3. CORS & Security Rules

- FastAPI configures strict `allow_origins` from environment config (`ALLOWED_ORIGINS`, defaulting to `http://localhost:5173` in dev and configured origin in prod).
- No user-supplied URLs are ever fetched by the backend (prevents SSRF).
- All JSON/PGN inputs are size-limited (e.g., max 2 MB PGN upload per file).
