---
type: specification
project: ChessLens
domain: Deployment
status: specification
updated: 2026-12-28
---

# ChessLens — Deployment & Self-Hosting Guide

> [!info] Document Status
> **Infrastructure & Operations Specification** — Last Updated: `2026-12-28`

---

## 1. Deployment Topologies

ChessLens supports two primary deployment modes:

1. **Static SPA Mode (Zero Backend):**
   - Serves the built React + Stockfish WASM bundle from any static host (Nginx, Caddy, Cloudflare Pages, Vercel, Netlify) configured with COOP/COEP headers.
   - Core chess analysis, library, and trainer work 100% locally. AI Coach connects directly to `http://localhost:11434` if the user enables `OLLAMA_ORIGINS`.
2. **Full Self-Hosted Stack (Docker Compose):**
   - **Frontend (Nginx):** Serves SPA + WASM with COOP/COEP headers and proxies `/api/v1/*` to FastAPI.
   - **Backend (FastAPI + Native Stockfish):** Proxies Ollama cleanly and provides optional native Stockfish analysis.
   - **Ollama (Host or Container):** Runs `qwen3:8b`.

---

## 2. Critical HTTP Headers (Cross-Origin Isolation)

To enable **multi-threaded Stockfish WASM** (`SharedArrayBuffer`), the web server **must** serve:

```nginx
add_header Cross-Origin-Opener-Policy "same-origin" always;
add_header Cross-Origin-Embedder-Policy "require-corp" always;
```

And for `.wasm` / worker `.js` assets:
```nginx
add_header Cross-Origin-Resource-Policy "same-origin" always;
```

*(If a host cannot set COOP/COEP, ChessLens automatically falls back to single-threaded Stockfish WASM.)*

---

## 3. Docker Compose Reference Architecture

```yaml
# Planned docker-compose.yml structure (Phase 9)
services:
  frontend:
    build: ./frontend
    ports:
      - "3000:80"
    depends_on:
      - backend

  backend:
    build: ./backend
    ports:
      - "8000:8000"
    environment:
      - OLLAMA_BASE_URL=http://host.docker.internal:11434
      - OLLAMA_MODEL=qwen3:8b
      - NATIVE_STOCKFISH_PATH=/usr/games/stockfish
      - ALLOWED_ORIGINS=http://localhost:3000
    extra_hosts:
      - "host.docker.internal:host-gateway"
```

---

## 4. Environment Variables

| Variable | Default | Description |
|---|---|---|
| `VITE_API_BASE_URL` | `/api/v1` (optional) | Optional FastAPI backend URL |
| `VITE_OLLAMA_BASE_URL` | `http://localhost:11434` | Direct Ollama URL when backend is not used |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Backend -> Ollama endpoint |
| `OLLAMA_MODEL` | `qwen3:8b` | Default AI Coach model |
| `NATIVE_STOCKFISH_PATH` | `/usr/games/stockfish` | Path to optional native Stockfish binary |
| `ALLOWED_ORIGINS` | `http://localhost:5173` | FastAPI CORS allowlist |

---

## 5. Security & Licensing Checklist

- **HTTPS in Production:** `SharedArrayBuffer` and `navigator.storage.persist()` require a **Secure Context** (`https://` or `http://localhost`).
- **GPL-3.0 Compliance:** Include the full `LICENSE` (GPL-3.0) and third-party attributions (`NOTICE.md`) in the repository and distributed build, as Stockfish WASM is GPL-3.0.
- **Ollama Exposure:** Never expose Ollama (`11434`) directly to the public internet without authentication/reverse-proxy ACLs.
