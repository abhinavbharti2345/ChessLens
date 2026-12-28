---
type: specification
project: ChessLens
domain: Testing
status: specification
updated: 2026-12-28
---

# ChessLens — Testing Strategy

> [!info] Document Status
> **Quality Assurance & Verification Plan** — Last Updated: `2026-12-28`

---

## 1. Testing Pyramid & Tooling

| Layer | Framework | Scope |
|---|---|---|
| **Frontend Unit & Integration** | Vitest + React Testing Library | `chess.js` wrappers, Win%/WPL/Accuracy/EPR math, 10-tier move classifier, tactical detector, Dexie.js CRUD (via `fake-indexeddb`), Zustand stores, AI move validator. |
| **End-to-End (E2E)** | Playwright | Full browser flows: PGN/FEN import, board drag-and-drop, Stockfish WASM worker execution, COOP/COEP header verification, AI Coach graceful fallback, responsive desktop/mobile viewports. |
| **Backend Unit & API** | Pytest + `httpx` (`TestClient`) | FastAPI health/coach/engine endpoints, `python-chess` FEN validation, SSE streaming, mocked Ollama responses, native Stockfish subprocess wrapper. |

---

## 2. Critical Test Suites

### 2.1 Analysis & Classification Golden Suite (Vitest)
- **Property-Based & Invariant Tests:**
  - `Win%(cp)` is strictly monotonic, bounded in `[0, 100]`, and symmetric (`Win%(cp) + Win%(-cp) === 100`).
  - `Acc(WPL)` is monotonically non-increasing and bounded in `[0, 100]`.
  - Forced single-legal-move positions always classify as `Forced`.
  - Known ECO book moves within theory classify as `Book`.
  - Mate-in-N edge cases (missing mate while still `+10` vs. throwing away mate into a loss; delaying mate when already losing) never produce nonsensical classifications.
- **Golden Annotated Games:** 20+ PGN fixtures with pre-computed Stockfish evaluations verifying expected classification distributions.

### 2.2 AI Coach Validation Tests (Vitest + Pytest)
- Mock Ollama returning:
  1. Valid SAN suggestions -> rendered as clickable move pills.
  2. Hallucinated illegal move (`Nf3` when pinned or occupied) -> stripped/rejected by `chess.js` validator.
  3. `<think>...</think>` reasoning blocks -> cleanly separated or suppressed.
  4. Connection refused / timeout -> triggers `DeterministicFallbackProvider` without throwing unhandled UI errors.

### 2.3 E2E Browser Verification (Playwright)
- Verify `window.crossOriginIsolated === true` in dev/Docker Nginx builds and verify single-threaded fallback when headers are stripped.
- Import a sample PGN, run **Quick (Depth 12)** full-game analysis, verify eval bar updates, eval graph renders, and accuracy cards populate.
- Verify zero console errors and responsive layout at `1440x900`, `1024x768`, and `390x844`.

---

## 3. CI/CD Quality Gates

Every pull request must pass:
1. `tsc --noEmit` (strict TypeScript check)
2. ESLint / Ruff linting
3. `vitest run` (100% pass, ≥ 85% coverage on `src/core/analysis/` and `src/core/ai/`)
4. `pytest` (backend suite)
5. `playwright test` (smoke E2E suite on Chromium)
