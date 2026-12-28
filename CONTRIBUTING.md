# Contributing to ChessLens

Thank you for contributing to ChessLens!

1. Read `AGENTS.md` and `docs/PROJECT_STRUCTURE.md` before making changes.
2. Keep core packages (`packages/*`) framework-agnostic (no React/DOM imports).
3. Run `pnpm typecheck`, `pnpm test:packages`, `pnpm test:web`, and `uv run pytest` (in `apps/api`) before opening a PR.
4. Keep changes focused and add tests for new logic or bug fixes.
