from fastapi import HTTPException, Request

from app.core.config import settings

LOCAL_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}


def verify_local_origin(request: Request) -> None:
    """Restrict sensitive local compute/process endpoints to localhost and allowed origins."""
    client_host = request.client.host if request.client else None
    if client_host not in LOCAL_HOSTS:
        raise HTTPException(status_code=403, detail="Restricted to localhost.")

    origin = request.headers.get("origin")
    if origin and origin not in settings.cors_origins:
        raise HTTPException(status_code=403, detail="Cross-origin request is forbidden.")
