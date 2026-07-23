from __future__ import annotations

from fastapi.responses import FileResponse, HTMLResponse

from config import CUSTOMER_TEMPLATES_DIR


NO_CACHE_HEADERS = {
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    "Pragma": "no-cache",
    "Expires": "0",
}


def customer_page(filename: str):
    path = CUSTOMER_TEMPLATES_DIR / filename
    if path.exists():
        return FileResponse(
            str(path),
            media_type="text/html; charset=utf-8",
            headers=NO_CACHE_HEADERS,
        )
    return HTMLResponse(
        f"<h1>templates/customer/{filename} not found</h1>",
        status_code=404,
        headers=NO_CACHE_HEADERS,
    )
