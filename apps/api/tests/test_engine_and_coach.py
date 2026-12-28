from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_engine_analyze_rejects_invalid_fen() -> None:
    resp = client.post(
        "/api/v1/engine/analyze",
        json={"fen": "not-a-valid-fen", "depth": 12, "multipv": 1},
    )
    assert resp.status_code == 422


def test_engine_analyze_returns_503_when_native_unconfigured() -> None:
    resp = client.post(
        "/api/v1/engine/analyze",
        json={
            "fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
            "depth": 12,
            "multipv": 1,
        },
    )
    assert resp.status_code == 503


def test_imports_status_returns_ok() -> None:
    resp = client.get("/api/v1/imports/status")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"
