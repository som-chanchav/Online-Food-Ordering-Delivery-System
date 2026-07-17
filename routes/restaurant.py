from __future__ import annotations

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates

from config import TEMPLATES_DIR


router = APIRouter(prefix="/restaurant", tags=["restaurant-pages"])
templates = Jinja2Templates(directory=str(TEMPLATES_DIR))

@router.get("/dashboard", response_class=HTMLResponse)
async def restaurant_dashboard_page(request: Request):
    return templates.TemplateResponse("restaurant/dashboard.html", {"request": request})