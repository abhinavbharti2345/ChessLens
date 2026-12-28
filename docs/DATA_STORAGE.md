---
type: specification
project: ChessLens
domain: Storage
status: specification
updated: 2026-12-28
---

# ChessLens — Local Data Storage (IndexedDB + Dexie.js)

> [!info] Document Status
> **Database Schema & Persistence Specification** — Last Updated: `2026-12-28`

---

## 1. Storage Architecture

ChessLens uses **IndexedDB** managed by **Dexie.js** (Apache-2.0) as its primary database. All user games, full-game analyses, position evaluation caches, AI explanations, mistake puzzles, and preferences are stored locally in the browser—zero server database is required.

---

## 2. Dexie.js Schema Definition

Database Name: `chesslens_db` (Version `1`)

| Table | Primary Key & Indexes | Purpose |
|---|---|---|
| `games` | `++id, source, externalId, playedAt, whiteName, blackName, result, eco, *tags` | Imported and manually created games (PGN + metadata). |
| `analyses` | `gameId, analyzedAt, preset, depth` | Complete per-ply analysis, classifications, accuracy, and EPR for a game. |
| `positionCache` | `cacheKey, normalizedFen, depth, lastAccessedAt` | Reusable Stockfish `EvalResult` cache across games (`cacheKey = "${normalizedFen}::mpv${multipv}"`). |
| `aiCache` | `cacheKey, gameId, ply, skillLevel, createdAt` | Cached Qwen3 8B explanations & game summaries (`cacheKey = "${gameId}::${ply}::${skillLevel}::v${promptVersion}"`). |
| `coachThreads` | `++id, gameId, updatedAt` | Interactive coaching chat histories linked to games or standalone positions. |
| `puzzles` | `++id, gameId, ply, status, nextReviewAt, theme` | Mistake-based training puzzles extracted from user blunders/mistakes. |
| `settings` | `key` | User preferences (engine preset, threads, hash, Ollama URL, skill level, board theme). |

---

## 3. TypeScript Entity Interfaces

```typescript
export type GameSource = 'chesscom' | 'lichess' | 'pgn' | 'fen' | 'manual';

export interface StoredGame {
  id?: number;
  source: GameSource;
  externalId?: string;        // Deduplication key (e.g., Lichess game ID or Chess.com URL)
  pgn: string;
  initialFen: string;         // Standard startpos or custom setup FEN
  whiteName: string;
  blackName: string;
  whiteElo?: number;
  blackElo?: number;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  timeControl?: string;
  playedAt: number;           // Unix ms
  importedAt: number;         // Unix ms
  eco?: string;
  openingName?: string;
  userSide?: 'w' | 'b';
  tags: string[];
}

export interface StoredAnalysis {
  gameId: number;
  analyzedAt: number;
  preset: 'quick' | 'standard' | 'deep' | 'maximum' | 'custom';
  depth: number;
  multipv: number;
  whiteAccuracy: number;
  blackAccuracy: number;
  whiteEPR: number;
  blackEPR: number;
  plies: AnalyzedPly[];
}

export interface MistakePuzzle {
  id?: number;
  gameId: number;
  ply: number;
  fen: string;
  playedMoveSan: string;
  bestMoveSan: string;
  bestLineSan: string[];
  wpl: number;
  theme: string[];
  status: 'new' | 'learning' | 'solved';
  attempts: number;
  nextReviewAt: number;
}
```

---

## 4. Quota Management & Eviction Policies

1. **Position Cache (`positionCache`):**
   - Can grow over hundreds of analyzed games.
   - Enforces a soft cap (default: **50,000 positions** or **100 MB** estimated usage).
   - Uses **LRU eviction** (`lastAccessedAt`) when exceeding the cap, while keeping `games` and `analyses` untouched.
   - Lookup rule: A cached entry satisfies a request if `cached.depth >= requestedDepth && cached.lines.length >= requestedMultiPV`.
2. **AI Cache (`aiCache`):**
   - Capped at **2,000 entries** (LRU eviction). Invalidated automatically if `promptVersion` increments.
3. **Storage Persistence API:**
   - On user opt-in in Settings, calls `navigator.storage.persist()` so the browser does not evict user games under disk pressure.

---

## 5. Backup, Export & Privacy

- **Export:** Users can export individual games as `.pgn` (with optional `[%eval]` and `[%clk]` comments) or export their entire `chesslens_db` library as a portable `.json` archive.
- **Import / Restore:** Validates JSON schema before merging into Dexie.js without duplicating `externalId`s.
- **One-Click Wipe:** Settings includes *"Clear Position Cache"* and *"Delete All Local Data"* actions.
