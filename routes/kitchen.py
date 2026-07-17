from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

from controllers.dashboard_controller import dashboard_page


router = APIRouter(tags=["kitchen-pages"])


@router.get("/dashboard/kitchen", response_class=HTMLResponse)
def dashboard_kitchen():
    return dashboard_page("kitchen.html")
