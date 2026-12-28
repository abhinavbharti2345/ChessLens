---
type: architecture
project: ChessLens
domain: Structure
status: specification
updated: 2026-12-28
---

# ChessLens — Project Structure & Developer Guide

> [!info] Document Status
> **Monorepo Architecture Guide** — Last Updated: `2026-12-28`

This document is the authoritative guide to the **ChessLens** pnpm + Python monorepo layout, module boundaries, and extension workflows.

---

## 1. Directory Tree

```text
ChessLens/
├── apps/
│   ├── web/                    # React 19 + TypeScript + Vite SPA
│   │   ├── public/             # Static assets (pieces, WASM engines, icons)
│   │   ├── src/
│   │   │   ├── app/            # Router & global providers
│   │   │   ├── pages/          # Top-level route pages (9 views)
│   │   │   ├── features/       # Feature modules (each with index.ts public API)
│   │   │   ├── components/     # Shared ui/, common/, and layout/ components
│   │   │   ├── workers/        # Web Workers (Stockfish WASM, analysis coordinator)
│   │   │   ├── hooks/          # Shared React hooks
│   │   │   ├── services/       # Frontend service adapters (AIProvider, API clients)
│   │   │   ├── stores/         # Zustand global state stores
│   │   │   ├── database/       # Dexie.js IndexedDB schema & repositories
│   │   │   ├── config/         # Environment & runtime config
│   │   │   ├── styles/         # Centralized design tokens (tokens.css) & globals
│   │   │   ├── utils/          # Pure UI utilities (e.g., cn.ts)
│   │   │   ├── App.tsx
│   │   │   └── main.tsx
│   │   └── tests/              # Frontend unit/component tests
│   │
│   └── api/                    # Optional Python + FastAPI backend
│       ├── app/
│       │   ├── api/v1/         # FastAPI route handlers (thin delegation layer)
│       │   ├── core/           # Pydantic settings & configuration
│       │   ├── services/       # Business logic (ai/, engine/, game_import/)
│       │   ├── providers/      # External adapters (ai/ollama.py, chess/)
│       │   ├── prompts/        # Centralized AI prompt templates
│       │   ├── schemas/        # Pydantic request/response contracts
│       │   └── main.py         # FastAPI entry point
│       └── tests/              # Pytest suite
│
├── packages/                   # Framework-agnostic TypeScript core packages
│   ├── shared-types/           # Shared TS interfaces & domain types
│   ├── shared-config/          # Engine presets, analysis thresholds, defaults
│   ├── chess-core/             # chess.js wrappers, FEN/PGN parsing, tactics
│   ├── engine-core/            # UCI parser, score normalization, IEngineAdapter
│   └── analysis-core/          # Win%, WPL, move classification, accuracy, EPR
│
├── docs/                       # Obsidian-compatible architecture & design docs
├── tests/                      # Cross-app E2E (Playwright), fixtures, benchmarks
├── infrastructure/docker/      # web.Dockerfile, api.Dockerfile
├── .github/workflows/          # CI pipelines
├── docker-compose.yml
├── pnpm-workspace.yaml
├── package.json
├── tsconfig.base.json
└── AGENTS.md
```

---

## 2. Dependency Boundaries

```mermaid
flowchart TB
    Pages["apps/web/src/pages"] --> Features["apps/web/src/features"]
    Pages --> Components["apps/web/src/components"]
    Features --> Components
    Features --> Services["apps/web/src/services & stores"]
    Features --> AnalysisCore["@chesslens/analysis-core"]
    AnalysisCore --> ChessCore["@chesslens/chess-core"]
    AnalysisCore --> SharedConfig["@chesslens/shared-config"]
    EngineCore["@chesslens/engine-core"] --> SharedConfig
    ChessCore --> SharedTypes["@chesslens/shared-types"]
    EngineCore --> SharedTypes
    SharedConfig --> SharedTypes

    classDef ui stroke:#38bdf8,stroke-width:1.8px;
    classDef core stroke:#10b981,stroke-width:1.8px;
    classDef shared stroke:#8b5cf6,stroke-width:1.8px;

    class Pages,Features,Components,Services ui;
    class AnalysisCore,ChessCore,EngineCore core;
    class SharedConfig,SharedTypes shared;
```

- **Strict Rule:** `packages/*` must **never** import from `apps/web` or React.

---

## 3. Naming Conventions

- **React Components & Pages:** `PascalCase.tsx` (e.g., `CoachPanel.tsx`, `AppShell.tsx`).
- **TypeScript Functions/Hooks/Stores:** `camelCase.ts` (e.g., `useSettingsStore.ts`, `parsePgnMoves`).
- **Python Modules & Functions:** `snake_case.py` (e.g., `coach_service.py`, `get_system_health`).
- **Feature Public APIs:** Every feature in `apps/web/src/features/<name>/` exports its public surface exclusively through `index.ts`.

---

## 4. Common Extension Workflows

### How to Add a New Feature
1. Create `apps/web/src/features/<feature-name>/` with only the subdirectories needed (`components/`, `hooks/`, `services/`, `tests/`, `index.ts`).
2. Import core logic from `@chesslens/chess-core`, `@chesslens/engine-core`, or `@chesslens/analysis-core`.
3. Export public components/hooks from `index.ts` and compose them inside the target page in `apps/web/src/pages/`.

### How to Add a New Page
1. Create `apps/web/src/pages/<PageName>/index.tsx`.
2. Register its route in `apps/web/src/app/router/index.tsx` and add a nav link in `apps/web/src/components/layout/AppShell.tsx` if top-level.

### How to Add a New AI Provider
- **Frontend:** Implement `AIProvider` from `@chesslens/shared-types` in `apps/web/src/services/ai/`.
- **Backend:** Subclass `AIProviderBase` (`apps/api/app/providers/ai/base.py`) and wire it in `apps/api/app/services/ai/`.

### How to Modify Move Classification Algorithms
- Edit thresholds in `packages/shared-config/src/index.ts` (`ANALYSIS_THRESHOLDS`) and logic in `packages/analysis-core/src/index.ts`.
- Add regression tests in `packages/analysis-core/src/index.test.ts` and update [[ANALYSIS_ALGORITHMS]].

### How to Change UI Themes
- Edit CSS custom properties in `apps/web/src/styles/tokens.css` (colors, board theme, classification badges, radii). All Tailwind tokens and `components/ui/` primitives inherit from `tokens.css`.

### How to Add Tests
- **Core packages:** `packages/<pkg>/src/*.test.ts` (Vitest).
- **Frontend components/pages:** `apps/web/tests/*.test.tsx` or `features/<name>/tests/` (Vitest + Testing Library).
- **Backend:** `apps/api/tests/test_*.py` (Pytest).
- **Cross-app E2E & Fixtures:** `tests/e2e/` and `tests/fixtures/`.
