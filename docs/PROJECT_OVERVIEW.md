---
type: overview
project: ChessLens
domain: Product
status: specification
updated: 2026-12-28
---

# ChessLens — Project Overview

> [!info] Document Status
> **Planning & Architecture Specification (Pre-Implementation)** — Last Updated: `2026-12-28`

---

## 1. Vision & Mission

**ChessLens** is a free, open-source, privacy-first chess analysis and AI coaching platform inspired by Chess.com's Game Review. Its mission is to give chess players of every skill level unlimited, deep, Stockfish-powered game reviews and natural-language coaching without subscriptions, usage caps, telemetry, or mandatory cloud accounts.

---

## 2. Problem Statement

Modern online chess platforms lock essential post-game learning tools—such as full-game move classifications, accuracy scores, evaluation graphs, mistake-based puzzle trainers, and conversational AI explanations—behind recurring paywalls or daily review limits. Meanwhile, existing open-source tools often lack cohesive coaching narratives, modern UX, or local LLM integration, and cloud-based AI wrappers raise privacy and API-cost concerns.

ChessLens solves this by combining:
1. **Browser-native Stockfish WASM** for zero-cost, offline-capable, authoritative engine analysis.
2. **Mathematically transparent move classification & accuracy algorithms** with documented formulas and edge-case handling.
3. **Local LLM coaching via Ollama (Qwen3 8B)** grounded strictly in Stockfish's numerical evaluations and `chess.js` move validation.
4. **Local-first persistence (IndexedDB + Dexie.js)** so user games, analyses, and coaching conversations stay on the user's device.

---

## 3. Core Principles

| Principle | Description |
|---|---|
| **Local-First & Privacy-First** | All core analysis, game storage, and position caching run in the browser. Zero telemetry, zero mandatory accounts, zero tracking. |
| **Stockfish-Authoritative** | Stockfish is the sole source of truth for evaluations, best moves, and principal variations. The LLM never invents evaluations or unverified variations. |
| **No Mandatory Cloud or Paid APIs** | No OpenAI/Anthropic keys required. Public Chess.com/Lichess imports use unauthenticated/optional-token public endpoints; AI coaching uses local Ollama. |
| **Graceful Degradation** | Core chess analysis, move classification, accuracy, and evaluation graphs work 100% offline without Ollama or the optional FastAPI backend. |
| **Modular & Interchangeable** | Clean boundaries separate UI, chess rules (`chess.js`), engine adapters (WASM vs. native), analysis math, storage, and AI providers. |
| **Fair-Play Integrity** | Designed strictly for **post-game analysis and standalone practice**. ChessLens must never integrate live assistance into ongoing competitive games. |
| **Self-Hosting Ready** | Deployable as a static SPA (with COOP/COEP headers) or via Docker Compose with the optional FastAPI + native Stockfish + Ollama stack. |

---

## 4. Target Personas

1. **Casual & Improving Club Players (800–1600 Elo):** Want clear, jargon-free explanations of *why* a move was a mistake or blunder, plus mistake-based drills.
2. **Competitive Tournament Players (1600–2200+ Elo):** Want deep MultiPV engine lines, configurable depth/threads/hash, opening exploration, and fast PGN/Chess.com/Lichess batch review.
3. **Privacy-Conscious & Self-Hosting Users:** Want full ownership of their game library and local AI inference via Ollama without sending data to third-party servers.
4. **Chess Coaches & Educators:** Want an accessible, unlimited review workspace to annotate, explore alternatives, and demonstrate tactical/strategic motifs.

---

## 5. High-Level Capabilities

- **Multi-Source Game Import:** Chess.com username archive import, Lichess username import, `.pgn` file upload, raw PGN paste, FEN import, interactive board setup, and local game history.
- **Full-Featured Review Workspace:** Interactive chessboard, vertical evaluation bar, best-move & threat arrows, MultiPV variations, move list with classification badges, evaluation graph, accuracy cards, opening ECO identification, and AI coach panel.
- **Mathematically Grounded Classifications:** Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Blunder, and Forced.
- **Qwen3 8B AI Coach:** Move explanations, mistake breakdowns, tactical/strategic commentary, game summaries, adaptive skill-level tone, interactive chat, and mistake-based puzzle hints—with strict move validation.
- **Training & Exploration:** Mistake Trainer (turn personal blunders into interactive puzzles), Opening Explorer, and Game Library with filtering/tagging.

---

## 6. Explicit Non-Goals

- **No Live Game Assistance:** No browser extensions, screen scrapers, or real-time move overlays for active Chess.com/Lichess games.
- **No Multiplayer Matchmaking:** ChessLens is an analysis and training platform, not a live chess server.
- **No Proprietary Parity Claims:** ChessLens algorithms are independent and open; we do not claim to reproduce Chess.com's proprietary CAPS or classification formulas.
- **No Mandatory Cloud Sync:** User accounts and cloud databases are out of scope for the core platform.

---

## 7. Related Documents

- [[README|Documentation Index]]
- [[TECH_STACK|Verified Technology Stack & Licensing]]
- [[SYSTEM_ARCHITECTURE|System Boundaries & Data Flows]]
- [[DEVELOPMENT_ROADMAP|Phased Implementation Plan]]
