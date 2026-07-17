from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

from controllers.dashboard_controller import dashboard_page


router = APIRouter(tags=["report-pages"])


@router.get("/dashboard/reports", response_class=HTMLResponse)
def dashboard_reports():
    return dashboard_page("reports.html")


@router.get("/dashboard/food-analysis", response_class=HTMLResponse)
def dashboard_food_analysis():
    return dashboard_page("food-analysis.html")
