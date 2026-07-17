from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import HTMLResponse, RedirectResponse

from controllers.customer_controller import customer_page


router = APIRouter(tags=["customer-pages"])


@router.get("/", response_class=HTMLResponse)
def index():
    return customer_page("index.html")


@router.get("/login", response_class=HTMLResponse)
def login():
    return customer_page("login.html")


@router.get("/food-detail.html", response_class=HTMLResponse)
def food_detail():
    return customer_page("food-detail.html")


@router.get("/history.html", response_class=HTMLResponse)
def history():
    return customer_page("history.html")


@router.get("/checkout.html", response_class=HTMLResponse)
def checkout():
    return customer_page("checkout.html")


@router.get("/free-delivery.html", response_class=HTMLResponse)
def free_delivery():
    return customer_page("free-delivery.html")


@router.get("/payment-success.html", response_class=HTMLResponse)
def payment_success():
    return customer_page("payment-success.html")


@router.get("/my-account.html", response_class=HTMLResponse)
def my_account():
    return customer_page("my-account.html")


@router.get("/customer/dashboard", response_class=HTMLResponse)
def role_customer_dashboard():
    return RedirectResponse(url="/", status_code=302)


@router.get("/dashboard.html", response_class=HTMLResponse)
def customer_dashboard():
    return customer_page("customer-dashboard.html")


@router.get("/contact.html", response_class=HTMLResponse)
def contact():
    return customer_page("contact.html")


@router.get("/review.html", response_class=HTMLResponse)
def review_page():
    return customer_page("review.html")
