# AGENTS.md — AI Coding Agent Guidelines for ChessLens

Welcome to **ChessLens**. Follow these rules strictly on every task.

## 1. Read Before Editing
- Before modifying code or adding features, read the relevant specifications in `docs/`, starting with `docs/README.md` and `docs/PROJECT_STRUCTURE.md`.
- If `graphify-out/graph.json` exists, query it first for architecture/codebase questions (`graphify query "..."`).

## 2. Respect Module Boundaries & Dependency Direction
- **Pages** (`apps/web/src/pages/`) compose **Features** (`apps/web/src/features/`) and shared components (`apps/web/src/components/`).
- **Features** depend on `packages/*` (`@chesslens/chess-core`, `@chesslens/engine-core`, `@chesslens/analysis-core`, `@chesslens/shared-types`, `@chesslens/shared-config`).
- **Core packages** (`packages/*`) MUST remain 100% independent of React, DOM, and UI components.
- **UI components** MUST NOT contain chess engine or classification business logic.
- **Backend routes** (`apps/api/app/api/v1/`) MUST delegate logic to `services/` and `providers/`.
- **Backend AI prompts** MUST live in `apps/api/app/prompts/`—never hardcode prompts inline.
- **AI Providers** MUST implement `AIProvider` (TS) or `AIProviderBase` (Python) so Ollama/Qwen3 8B remains interchangeable.

## 3. Reuse & Avoid Duplication
- Search existing `packages/*`, `apps/web/src/components/ui/`, and `apps/web/src/utils/` before creating new helpers.
- Never duplicate an existing module without explicit justification.
- Centralize thresholds and defaults in `packages/shared-config` and `apps/api/app/core/config.py`.

## 4. Preserve Working Code & Scope
- Avoid unrelated refactoring or formatting sweeps on untouched files.
- Keep TypeScript `strict: true` clean (no unnecessary `any`).
- Never catch and silently ignore errors.
- Never commit secrets, tokens, or API keys.
- **Fair Play:** ChessLens is strictly for post-game analysis and standalone practice—never add live-game assistance hooks.

## 5. Testing, Verification & Documentation
- Write or update Vitest (`apps/web`, `packages/*`) or Pytest (`apps/api`) tests for every behavior change.
- Run applicable checks after modifications (`pnpm typecheck`, `pnpm test:packages`, `pnpm test:web`, `uv run pytest`).
- Update `docs/` whenever architectural decisions or module boundaries change.
- **Benchmark Telemetry:** All newly created or modified benchmark scripts (Python, JS, or TS) MUST integrate the shared telemetry adapters (`tools/benchmark-monitor/adapters/telemetry.py` or `telemetry.mjs`) per `docs/BENCHMARK_TELEMETRY.md`. Every coding agent launching a benchmark MUST identify itself via `CHESSLENS_BENCHMARK_AGENT` (e.g., `AGY`, `Codex`, `Gemini`, `Claude`, `Manual`) and `CHESSLENS_AGENT_SESSION_ID` (when available) or explicit adapter attribution parameters. Never fabricate progress, hardware metrics, ownership, or connection states.
- After modifying code files, run `graphify update .` to keep the knowledge graph current.
- Clearly report all modified files, exact test results, and any known limitations.
