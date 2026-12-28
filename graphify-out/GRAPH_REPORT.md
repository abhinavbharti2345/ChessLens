# Graph Report - chess analyzer  (2026-12-28)

## Corpus Check
- 180 files · ~59,816 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 1259 nodes · 2362 edges · 82 communities (67 shown, 8 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 53 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `7de0d35a`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Obsidian CS Knowledge Vault Rules
- Obsidian Bases Skill
- JSON Canvas Skill
- docs/README.md
- Obsidian Flavored Markdown Skill
- shared-types/src/index.ts
- e
- ChessLens — Analysis & Classification Algorithms
- useGameReviewStore.ts
- Obsidian CLI
- 1. Optional FastAPI Backend API (`/api/v1`)
- ChessLens — Development Roadmap
- ChessLens — UI/UX Guidelines & Design System
- Installation
- ChessLens — AI Coach Architecture (Qwen3 8B via Ollama)
- ChessLens — System Architecture
- 2. Library Compatibility & Verification Notes
- ChessLens — Project Overview
- 2. Critical Test Suites
- ChessLens — Deployment & Self-Hosting Guide
- 1. Core Feature Modules
- Obsidian Vault Agent Instructions
- 🎨 Diagram & Flowchart Standards (Draw.io & Mermaid)
- Quick Look / Take a Look Cheatsheet Rule
- 21. Final Consistency Check
- Defuddle
- rules/graphify.md
- workflows/graphify.md
- OllamaProvider
- devDependencies
- dependencies
- analysis-core/package.json
- chess-core/package.json
- engine-core/package.json
- package.json
- shared-config/package.json
- compilerOptions
- compilerOptions
- shared-types/package.json
- 4. Common Extension Workflows
- AGENTS.md — AI Coding Agent Guidelines for ChessLens
- ChessLens — Local Data Storage (IndexedDB + Dexie.js)
- analysis-core/tsconfig.json
- chess-core/tsconfig.json
- engine-core/tsconfig.json
- shared-config/tsconfig.json
- shared-types/tsconfig.json
- Quick Start
- 5. Adaptive Note Structure
- ChessLens — Performance & Optimization
- 23. Diagram & Flowchart Standards (Draw.io & Mermaid)
- 13. Temporary vs Permanent Knowledge
- 24. Modular Note Decomposition & Study-Friendly Organization (Anti-Monolith Rule)
- 25. Link Integrity, Resolution & Ghost Note Prevention
- Settings
- [0.1.0] - 2026-12-28
- e
- import_status
- tailwind.config.ts
- CONTRIBUTING.md
- chesslens-api
- db.ts
- chess-core/src/index.ts
- App.tsx
- e
- e
- router/index.tsx
- JobObjectHelper
- GameReview/index.tsx
- game-review/index.ts
- Dashboard/index.tsx
- Settings/index.tsx
- AppShell.tsx
- deps/package.json
- system.py

## God Nodes (most connected - your core abstractions)
1. `e()` - 44 edges
2. `e()` - 44 edges
3. `e()` - 29 edges
4. `e()` - 29 edges
5. `cn()` - 27 edges
6. `Obsidian CS Knowledge Vault Rules` - 27 edges
7. `Button()` - 23 edges
8. `StoredGameRecord` - 23 edges
9. `useBoardStore` - 23 edges
10. `useGameReviewStore` - 20 edges

## Surprising Connections (you probably didn't know these)
- `AccuracySummaryCardsProps` --references--> `AnalyzedPly`  [EXTRACTED]
  apps/web/src/features/game-review/components/AccuracySummaryCards.tsx → packages/shared-types/src/index.ts
- `EvaluationGraphProps` --references--> `AnalyzedPly`  [EXTRACTED]
  apps/web/src/features/game-review/components/EvaluationGraph.tsx → packages/shared-types/src/index.ts
- `StoredGameRecord` --references--> `GameResult`  [EXTRACTED]
  apps/web/src/database/db.ts → packages/shared-types/src/index.ts
- `StoredGameRecord` --references--> `Side`  [EXTRACTED]
  apps/web/src/database/db.ts → packages/shared-types/src/index.ts
- `StoredAnalysisRecord` --references--> `AnalyzedPly`  [EXTRACTED]
  apps/web/src/database/db.ts → packages/shared-types/src/index.ts

## Import Cycles
- None detected.

## Communities (82 total, 8 thin omitted)

### Community 0 - "Obsidian CS Knowledge Vault Rules"
Cohesion: 0.10
Nodes (21): 10. Maintain MOCs / README Notes, 11. Connect Across Domains, 12. Projects and Practical Knowledge, 14. Preserve Source Material, 15. Beginner-Friendly, But Not Exam-Oriented, 16. Tags and Metadata, 17. Avoid Over-Organization, 18. New Material Workflow (+13 more)

### Community 1 - "Obsidian Bases Skill"
Cohesion: 0.04
Nodes (43): Any Type Functions, Date Arithmetic, Date Functions & Fields, Duration Type, File Functions, Functions Reference, Global Functions, Link Functions (+35 more)

### Community 2 - "JSON Canvas Skill"
Cohesion: 0.07
Nodes (25): Flowchart, JSON Canvas Complete Examples, Project Board with Groups, Research Canvas with Files and Links, Simple Canvas with Text and Connections, 1. Create a New Canvas, 2. Add a Node to an Existing Canvas, 3. Connect Two Nodes (+17 more)

### Community 3 - "docs/README.md"
Cohesion: 0.20
Nodes (4): ChessLens Documentation Index, Documentation Directory, Single Source of Truth Conventions, Visual Maps & Views

### Community 4 - "Obsidian Flavored Markdown Skill"
Cohesion: 0.05
Nodes (33): Basic Callout, Callouts Reference, Custom Callouts (CSS), Foldable Callouts, Nested Callouts, Supported Callout Types, Embed Audio, Embed Bases (+25 more)

### Community 5 - "shared-types/src/index.ts"
Cohesion: 0.06
Nodes (52): APP_ENV, buildAiCacheKey(), getCachedAiExplanation(), setCachedAiExplanation(), AiCacheRecord, CoachPanel(), CoachPanelProps, SKILL_LEVELS (+44 more)

### Community 6 - "e"
Cohesion: 0.10
Nodes (44): c(), d(), e(), ae(), ar(), D(), $e(), Fe() (+36 more)

### Community 7 - "ChessLens — Analysis & Classification Algorithms"
Cohesion: 0.14
Nodes (14): 1.1 Mate Score Mapping, 1.2 Centipawn-to-Win-Probability Formula, 1.3 Win Probability Loss (WPL) & Centipawn Loss (CPL), 1. Score Normalization & Win Probability Model, 2.1 Brilliant Move Sacrifice Detection, 2.2 Mate Handling Edge Cases, 2. Move Classification Algorithm, 3.1 Per-Move Accuracy (+6 more)

### Community 8 - "useGameReviewStore.ts"
Cohesion: 0.07
Nodes (47): getGameAnalysis(), saveGameAnalysis(), db, buildCacheKey(), getCachedPositionEval(), setCachedPositionEval(), EngineLinesPanel(), EvaluationBar() (+39 more)

### Community 9 - "Obsidian CLI"
Cohesion: 0.20
Nodes (9): Additional developer commands, Command reference, Common patterns, Develop/test cycle, File targeting, Obsidian CLI, Plugin development, Syntax (+1 more)

### Community 10 - "1. Optional FastAPI Backend API (`/api/v1`)"
Cohesion: 0.20
Nodes (10): 1.1 Endpoints Overview, 1.2 `GET /api/v1/health`, 1.3 `POST /api/v1/coach/stream`, 1.4 `POST /api/v1/engine/analyze`, 1. Optional FastAPI Backend API (`/api/v1`), 2.1 Chess.com Published Data API (PubAPI), 2.2 Lichess Web API, 2. External Public Chess APIs (Client-Side Fetch) (+2 more)

### Community 11 - "ChessLens — Development Roadmap"
Cohesion: 0.20
Nodes (10): ChessLens — Development Roadmap, Phase 1: Application Foundation & Design System, Phase 2: Interactive Chessboard & Game Import, Phase 3: Stockfish Integration, Phase 4: Game Review & Move Classification, Phase 5: Accuracy Calculations & Evaluation Graphs, Phase 6: Qwen3 AI Coaching, Phase 7: Game Library & Training Features (+2 more)

### Community 12 - "ChessLens — UI/UX Guidelines & Design System"
Cohesion: 0.20
Nodes (9): 1.1 Color Palette (CSS Custom Properties), 1.2 Move Classification Badge Colors, 1.3 Typography, 1. Visual Identity & Design Tokens, 2. Game Review Workspace Wireframe (Desktop ≥ 1280px), 3. Responsive Layout Specifications, 4. Component Hierarchy (Game Review), 5. Interaction States & Accessibility (+1 more)

### Community 13 - "Installation"
Cohesion: 0.22
Nodes (8): Claude Code, Codex, Installation, Manually, Marketplace, npx skills, OpenCode, Skills

### Community 14 - "ChessLens — AI Coach Architecture (Qwen3 8B via Ollama)"
Cohesion: 0.22
Nodes (9): 1. Design Philosophy, 2. Structured Context Payload, 3. Coaching Capabilities, 4.1 Handling `<think>` Reasoning Tokens, 4.2 Prompt Discipline, 4. Qwen3 8B Integration Details, 5. Move Suggestion Validation Pipeline, 6. Streaming, Caching, Cancellation & Graceful Fallback (+1 more)

### Community 15 - "ChessLens — System Architecture"
Cohesion: 0.22
Nodes (9): 1. Architectural Principles, 2. High-Level System Architecture, 3.1 Full-Game Analysis Data Flow, 3.2 AI Coaching Data Flow (with Validation & Fallback), 3. Core Data Flows, 4. Module Boundaries (Frontend), 5. Interchangeable AI Provider Architecture, 6. Security & Fair-Play Architecture (+1 more)

### Community 16 - "2. Library Compatibility & Verification Notes"
Cohesion: 0.22
Nodes (9): 1. Proposed & Verified Technology Stack, 2.1 React 19 & Recharts, 2.2 Stockfish WASM (`stockfish` npm package), 2.3 `chess.js` v1.0+, 2.4 Open-Source Licensing Compliance (Critical), 2. Library Compatibility & Verification Notes, 3. Recommended Additions & Refinements, 4. Unresolved Technical Decisions (+1 more)

### Community 17 - "ChessLens — Project Overview"
Cohesion: 0.25
Nodes (8): 1. Vision & Mission, 2. Problem Statement, 3. Core Principles, 4. Target Personas, 5. High-Level Capabilities, 6. Explicit Non-Goals, 7. Related Documents, ChessLens — Project Overview

### Community 18 - "2. Critical Test Suites"
Cohesion: 0.25
Nodes (7): 1. Testing Pyramid & Tooling, 2.1 Analysis & Classification Golden Suite (Vitest), 2.2 AI Coach Validation Tests (Vitest + Pytest), 2.3 E2E Browser Verification (Playwright), 2. Critical Test Suites, 3. CI/CD Quality Gates, ChessLens — Testing Strategy

### Community 19 - "ChessLens — Deployment & Self-Hosting Guide"
Cohesion: 0.29
Nodes (6): 1. Deployment Topologies, 2. Critical HTTP Headers (Cross-Origin Isolation), 3. Docker Compose Reference Architecture, 4. Environment Variables, 5. Security & Licensing Checklist, ChessLens — Deployment & Self-Hosting Guide

### Community 20 - "1. Core Feature Modules"
Cohesion: 0.29
Nodes (7): 1.1 Game Import, 1.2 Chess Analysis, 1.3 Move Classification, 1.4 AI Coach (Qwen3 8B via Ollama), 1. Core Feature Modules, 2. Application Pages (9 Views), ChessLens — Feature Specification

### Community 21 - "Obsidian Vault Agent Instructions"
Cohesion: 0.33
Nodes (5): Critical instruction, Obsidian, Obsidian Vault Agent Instructions, Read-only requests, Rule files

### Community 22 - "🎨 Diagram & Flowchart Standards (Draw.io & Mermaid)"
Cohesion: 0.33
Nodes (5): 0. Visual Style Requirement, 1. When to Use Draw.io vs Native Mermaid, 2. Mandatory `assets/` Folder Storage, 3. Mermaid Diagram Best Practices (When Used), 🎨 Diagram & Flowchart Standards (Draw.io & Mermaid)

### Community 23 - "Quick Look / Take a Look Cheatsheet Rule"
Cohesion: 0.33
Nodes (4): Actions to Take, Purpose, Quick Look / Take a Look Cheatsheet Rule, Trigger Conditions

### Community 24 - "21. Final Consistency Check"
Cohesion: 0.33
Nodes (6): 21. Final Consistency Check, Content, Duplication, Graph, Links, Structure

### Community 25 - "Defuddle"
Cohesion: 0.50
Nodes (3): Defuddle, Output formats, Usage

### Community 29 - "OllamaProvider"
Cohesion: 0.05
Nodes (36): ABC, post, stream_coach(), analyze_position(), post, health_check(), get, build_coach_system_prompt() (+28 more)

### Community 30 - "devDependencies"
Cohesion: 0.06
Nodes (35): devDependencies, autoprefixer, jsdom, postcss, tailwindcss, @testing-library/jest-dom, @testing-library/react, @types/react (+27 more)

### Community 31 - "dependencies"
Cohesion: 0.05
Nodes (37): dependencies, chess.js, @chesslens/analysis-core, @chesslens/chess-core, @chesslens/engine-core, @chesslens/shared-config, @chesslens/shared-types, clsx (+29 more)

### Community 32 - "analysis-core/package.json"
Cohesion: 0.09
Nodes (22): dependencies, @chesslens/chess-core, @chesslens/shared-config, @chesslens/shared-types, devDependencies, typescript, vitest, exports (+14 more)

### Community 33 - "chess-core/package.json"
Cohesion: 0.10
Nodes (20): dependencies, chess.js, @chesslens/shared-types, devDependencies, typescript, vitest, exports, chess.js (+12 more)

### Community 34 - "engine-core/package.json"
Cohesion: 0.10
Nodes (20): dependencies, @chesslens/shared-config, @chesslens/shared-types, devDependencies, typescript, vitest, exports, @chesslens/shared-config (+12 more)

### Community 35 - "package.json"
Cohesion: 0.12
Nodes (15): description, engines, node, pnpm, license, name, private, scripts (+7 more)

### Community 36 - "shared-config/package.json"
Cohesion: 0.12
Nodes (15): dependencies, @chesslens/shared-types, devDependencies, typescript, exports, @chesslens/shared-types, typescript, main (+7 more)

### Community 37 - "compilerOptions"
Cohesion: 0.13
Nodes (14): compilerOptions, baseUrl, jsx, lib, noEmit, paths, extends, include (+6 more)

### Community 38 - "compilerOptions"
Cohesion: 0.14
Nodes (13): compilerOptions, declaration, declarationMap, esModuleInterop, forceConsistentCasingInFileNames, isolatedModules, module, moduleResolution (+5 more)

### Community 39 - "shared-types/package.json"
Cohesion: 0.15
Nodes (12): devDependencies, typescript, exports, typescript, main, name, private, scripts (+4 more)

### Community 40 - "4. Common Extension Workflows"
Cohesion: 0.18
Nodes (11): 1. Directory Tree, 2. Dependency Boundaries, 3. Naming Conventions, 4. Common Extension Workflows, ChessLens — Project Structure & Developer Guide, How to Add a New AI Provider, How to Add a New Feature, How to Add a New Page (+3 more)

### Community 41 - "AGENTS.md — AI Coding Agent Guidelines for ChessLens"
Cohesion: 0.29
Nodes (6): 1. Read Before Editing, 2. Respect Module Boundaries & Dependency Direction, 3. Reuse & Avoid Duplication, 4. Preserve Working Code & Scope, 5. Testing, Verification & Documentation, AGENTS.md — AI Coding Agent Guidelines for ChessLens

### Community 42 - "ChessLens — Local Data Storage (IndexedDB + Dexie.js)"
Cohesion: 0.29
Nodes (6): 1. Storage Architecture, 2. Dexie.js Schema Definition, 3. TypeScript Entity Interfaces, 4. Quota Management & Eviction Policies, 5. Backup, Export & Privacy, ChessLens — Local Data Storage (IndexedDB + Dexie.js)

### Community 43 - "analysis-core/tsconfig.json"
Cohesion: 0.29
Nodes (6): compilerOptions, noEmit, extends, include, src, ../../tsconfig.base.json

### Community 44 - "chess-core/tsconfig.json"
Cohesion: 0.29
Nodes (6): compilerOptions, noEmit, extends, include, src, ../../tsconfig.base.json

### Community 45 - "engine-core/tsconfig.json"
Cohesion: 0.29
Nodes (6): compilerOptions, noEmit, extends, include, src, ../../tsconfig.base.json

### Community 46 - "shared-config/tsconfig.json"
Cohesion: 0.29
Nodes (6): compilerOptions, noEmit, extends, include, src, ../../tsconfig.base.json

### Community 47 - "shared-types/tsconfig.json"
Cohesion: 0.29
Nodes (6): compilerOptions, noEmit, extends, include, src, ../../tsconfig.base.json

### Community 48 - "Quick Start"
Cohesion: 0.33
Nodes (6): ChessLens, Development, Documentation, License, Prerequisites, Quick Start

### Community 49 - "5. Adaptive Note Structure"
Cohesion: 0.33
Nodes (6): 5. Adaptive Note Structure, Algorithm, Concept, Debugging / Problem, Project, Technology

### Community 50 - "ChessLens — Performance & Optimization"
Cohesion: 0.33
Nodes (5): 1. Performance Goals & Budgets, 2. Web Worker & Threading Strategy, 3. Caching & Progressive Rendering, 4. UI Rendering Optimizations, ChessLens — Performance & Optimization

### Community 51 - "23. Diagram & Flowchart Standards (Draw.io & Mermaid)"
Cohesion: 0.40
Nodes (5): 0. Visual Style Requirement, 1. When to Use Draw.io vs Native Mermaid, 23. Diagram & Flowchart Standards (Draw.io & Mermaid), 2. Mandatory `assets/` Folder Storage, 3. Mermaid Diagram Best Practices (When Used)

### Community 52 - "13. Temporary vs Permanent Knowledge"
Cohesion: 0.50
Nodes (4): 13. Temporary vs Permanent Knowledge, Permanent knowledge, Project-specific knowledge, Temporary/contextual information

### Community 53 - "24. Modular Note Decomposition & Study-Friendly Organization (Anti-Monolith Rule)"
Cohesion: 0.50
Nodes (4): 1. The Single Concept Principle, 24. Modular Note Decomposition & Study-Friendly Organization (Anti-Monolith Rule), 2. Module Hub (MOC) Maintenance, 3. Syntax & Gotcha Cross-Referencing

### Community 54 - "25. Link Integrity, Resolution & Ghost Note Prevention"
Cohesion: 0.50
Nodes (4): 1. Zero Ghost Notes (Verify File Existence First), 25. Link Integrity, Resolution & Ghost Note Prevention, 2. Cross-Folder Wikilink Path Disambiguation, 3. Mermaid Diagram Syntax Strictness

### Community 56 - "[0.1.0] - 2026-12-28"
Cohesion: 0.50
Nodes (3): [0.1.0] - 2026-12-28, Added, Changelog

### Community 57 - "e"
Cohesion: 0.12
Nodes (29): c(), d(), e(), ce(), de(), e(), ee(), fe() (+21 more)

### Community 67 - "db.ts"
Cohesion: 0.11
Nodes (30): ChessLensDatabase, DefaultEnginePreset, PositionCacheRecord, SettingsRecord, StoredAnalysisRecord, StoredGameRecord, ChessComImportTab(), ChessComImportTabProps (+22 more)

### Community 68 - "chess-core/src/index.ts"
Cohesion: 0.07
Nodes (49): MistakePuzzleRecord, extractMistakePuzzles(), listDuePuzzles(), markPuzzleAttempt(), savePuzzlesForGame(), BoardPlaybackControls(), ChessboardPanel(), ChessboardPanelProps (+41 more)

### Community 69 - "App.tsx"
Cohesion: 0.43
Nodes (3): App(), AppProviders(), AppRouter()

### Community 70 - "e"
Cohesion: 0.10
Nodes (44): c(), d(), e(), ae(), ar(), D(), $e(), Fe() (+36 more)

### Community 71 - "e"
Cohesion: 0.12
Nodes (29): c(), d(), e(), ce(), de(), e(), ee(), fe() (+21 more)

### Community 72 - "router/index.tsx"
Cohesion: 0.15
Nodes (15): AnalysisBoardPage, DashboardPage, GameLibraryPage, GameReviewPage, ImportGamePage, OpeningExplorerPage, PlayPage, PracticePage (+7 more)

### Community 73 - "JobObjectHelper"
Cohesion: 0.16
Nodes (13): ChessLensLauncher, DllImport, IntPtr, IO_COUNTERS, JOBOBJECT_BASIC_LIMIT_INFORMATION, ManualResetEvent, Process, IO_COUNTERS (+5 more)

### Community 74 - "GameReview/index.tsx"
Cohesion: 0.20
Nodes (14): PagePlaceholderProps, Badge(), Button(), ButtonProps, Card(), getGameById(), getLatestGame(), MoveList() (+6 more)

### Community 75 - "game-review/index.ts"
Cohesion: 0.16
Nodes (13): MoveListProps, AccuracySummaryCards(), AccuracySummaryCardsProps, DISPLAY_TIERS, CLASSIFICATION_META, ClassificationBadge(), ClassificationBadgeProps, EvaluationGraph() (+5 more)

### Community 76 - "Dashboard/index.tsx"
Cohesion: 0.32
Nodes (10): listAllAnalyses(), countGames(), saveGame(), saveGamesBulk(), countDuePuzzles(), DashboardPage(), QUICK_PLAYERS, SourceTab (+2 more)

### Community 77 - "Settings/index.tsx"
Cohesion: 0.57
Nodes (6): clearAllLocalData(), clearPositionCache(), getStorageStats(), LocalStorageStats, requestPersistentStorage(), SettingsPage()

### Community 78 - "AppShell.tsx"
Cohesion: 0.38
Nodes (5): AppShell(), NAV_ITEMS, OllamaShutdownAction, SidebarIcon(), SidebarIconKind

### Community 81 - "system.py"
Cohesion: 0.21
Nodes (14): BaseModel, post, shutdown_app(), ShutdownRequest, start_ollama(), _find_ollama_executable(), handle_ollama_on_shutdown(), _is_ollama_reachable() (+6 more)

## Knowledge Gaps
- **471 isolated node(s):** `chesslens-api`, `type`, `name`, `version`, `private` (+466 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 547 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **8 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `useGameReviewStore` connect `useGameReviewStore.ts` to `db.ts`, `chess-core/src/index.ts`, `GameReview/index.tsx`, `game-review/index.ts`, `AppShell.tsx`?**
  _High betweenness centrality (0.005) - this node is a cross-community bridge._
- **Are the 8 inferred relationships involving `e()` (e.g. with `Gr()` and `hr()`) actually correct?**
  _`e()` has 8 INFERRED edges - model-reasoned connections that need verification._
- **Are the 8 inferred relationships involving `e()` (e.g. with `Gr()` and `hr()`) actually correct?**
  _`e()` has 8 INFERRED edges - model-reasoned connections that need verification._
- **What connects `chesslens-api`, `type`, `name` to the rest of the system?**
  _471 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Obsidian CS Knowledge Vault Rules` be split into smaller, more focused modules?**
  _Cohesion score 0.09523809523809523 - nodes in this community are weakly interconnected._
- **Should `Obsidian Bases Skill` be split into smaller, more focused modules?**
  _Cohesion score 0.044444444444444446 - nodes in this community are weakly interconnected._
- **Should `JSON Canvas Skill` be split into smaller, more focused modules?**
  _Cohesion score 0.07407407407407407 - nodes in this community are weakly interconnected._