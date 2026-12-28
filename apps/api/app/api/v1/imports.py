from fastapi import APIRouter

router = APIRouter(prefix="/imports", tags=["imports"])


@router.get("/status")
async def import_status() -> dict[str, str]:
    return {"mode": "client-side-primary", "status": "ok"}
