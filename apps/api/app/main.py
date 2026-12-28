from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1 import coach, engine, health, imports, system
from app.core.config import settings

app = FastAPI(
    title="ChessLens API",
    version="0.1.0",
    description="Optional local backend for ChessLens AI coaching (Ollama) and native Stockfish.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router, prefix="/api/v1")
app.include_router(coach.router, prefix="/api/v1")
app.include_router(engine.router, prefix="/api/v1")
app.include_router(imports.router, prefix="/api/v1")
app.include_router(system.router, prefix="/api/v1")
