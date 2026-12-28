# ChessLens

**ChessLens** is a free, open-source, privacy-first chess analysis and AI coaching platform powered by **Stockfish** (WebAssembly & optional native) and **Qwen3 8B** via **Ollama**.

## Quick Start

### Prerequisites
- **Node.js** >= 20 and **pnpm** >= 9
- **Python** >= 3.11 and **uv** (for the optional FastAPI backend)
- **Ollama** with `qwen3:8b` (optional, for AI coaching)

### Development
```bash
# 1. Install JS workspace dependencies
pnpm install

# 2. Start the frontend (http://localhost:5173 with COOP/COEP headers)
pnpm dev:web

# 3. (Optional) Start the FastAPI backend (http://localhost:8000)
cd apps/api && uv sync && uv run uvicorn app.main:app --reload
```

### Documentation
See [`docs/README.md`](./docs/README.md) and [`docs/PROJECT_STRUCTURE.md`](./docs/PROJECT_STRUCTURE.md).

## License
Licensed under **GPL-3.0-or-later** (required for Stockfish engine integration).
