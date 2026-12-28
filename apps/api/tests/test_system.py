from unittest.mock import AsyncMock

from fastapi.testclient import TestClient

from app.api.v1 import system as system_router
from app.main import app


def test_shutdown_unloads_or_stops_ollama_and_schedules_exit(monkeypatch) -> None:
    mock_ollama = AsyncMock(return_value={"ollama": "unloaded"})
    exit_calls: list[bool] = []

    monkeypatch.setattr(system_router, "handle_ollama_on_shutdown", mock_ollama)
    monkeypatch.setattr(system_router, "schedule_process_exit", lambda: exit_calls.append(True))

    client = TestClient(app)
    res = client.post("/api/v1/system/shutdown", json={"ollama_action": "unload"})
    assert res.status_code == 200
    assert res.json() == {"status": "shutting_down", "ollama": "unloaded"}
    assert exit_calls == [True]
    mock_ollama.assert_awaited_once_with("unload", None)


def test_start_ollama_endpoint(monkeypatch) -> None:
    mock_start = AsyncMock(return_value={"status": "running", "already_running": False})
    monkeypatch.setattr(system_router, "start_ollama_service", mock_start)

    client = TestClient(app)
    res = client.post("/api/v1/system/ollama/start")
    assert res.status_code == 200
    assert res.json() == {"status": "running", "already_running": False}
    mock_start.assert_awaited_once()


def test_system_endpoints_reject_foreign_origin() -> None:
    client = TestClient(app)
    headers = {"Origin": "https://evil.example"}

    res_shutdown = client.post(
        "/api/v1/system/shutdown",
        json={"ollama_action": "unload"},
        headers=headers,
    )
    res_ollama = client.post("/api/v1/system/ollama/start", headers=headers)
    res_coach = client.post(
        "/api/v1/coach/stream",
        json={"mode": "move", "move_context": {}},
        headers=headers,
    )
    res_engine = client.post(
        "/api/v1/engine/analyze",
        json={"fen": "startpos"},
        headers=headers,
    )

    assert res_shutdown.status_code == 403
    assert res_ollama.status_code == 403
    assert res_coach.status_code == 403
    assert res_engine.status_code == 403
