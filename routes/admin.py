from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import HTMLResponse, RedirectResponse

from controllers.dashboard_controller import dashboard_page


router = APIRouter(tags=["admin-pages"])


@router.get("/dashboard", response_class=HTMLResponse)
def dashboard_overview():
    return dashboard_page("index.html")


@router.get("/restaurant/dashboard", response_class=HTMLResponse)
def restaurant_dashboard():
    return dashboard_page("restaurant-dashboard-unified.html")


@router.get("/restaurant/menu", response_class=HTMLResponse)
def restaurant_menu():
    return dashboard_page("foods.html")


@router.get("/restaurant/menu/insert", response_class=HTMLResponse)
def restaurant_menu_insert():
    return dashboard_page("product-insert.html")


@router.get("/restaurant/menu/update", response_class=HTMLResponse)
def restaurant_menu_update():
    return dashboard_page("product-update.html")


@router.get("/restaurant/menu/delete")
def restaurant_menu_delete():
    return RedirectResponse(url="/restaurant/menu", status_code=303)


@router.get("/restaurant/menu/categories", response_class=HTMLResponse)
def restaurant_menu_categories():
    return dashboard_page("product-categories.html")


@router.get("/restaurant/orders", response_class=HTMLResponse)
def restaurant_orders():
    return dashboard_page("orders.html")


@router.get("/restaurant/reviews", response_class=HTMLResponse)
def restaurant_reviews():
    return dashboard_page("reviews_unified.html")


@router.get("/restaurant/reviews/food", response_class=HTMLResponse)
def restaurant_reviews_food():
    return dashboard_page("reviews_unified.html")


@router.get("/restaurant/reviews/restaurant", response_class=HTMLResponse)
def restaurant_reviews_restaurant():
    return dashboard_page("reviews_unified.html")


@router.get("/restaurant/reviews/delivery", response_class=HTMLResponse)
def restaurant_reviews_delivery():
    return dashboard_page("reviews_unified.html")


@router.get("/restaurant/reviews/feedback", response_class=HTMLResponse)
def restaurant_reviews_feedback():
    return dashboard_page("reviews_unified.html")


@router.get("/restaurant/reviews/complaints", response_class=HTMLResponse)
def restaurant_reviews_complaints():
    return dashboard_page("reviews_unified.html")


@router.get("/restaurant/reports", response_class=HTMLResponse)
def restaurant_reports():
    return dashboard_page("reports.html")


@router.get("/restaurant/food-analysis", response_class=HTMLResponse)
def restaurant_food_analysis():
    return dashboard_page("food-analysis.html")


@router.get("/restaurant/foods")
def restaurant_foods_alias():
    return RedirectResponse(url="/restaurant/menu", status_code=303)


@router.get("/restaurant/foods/insert")
def restaurant_foods_insert_alias():
    return RedirectResponse(url="/restaurant/menu/insert", status_code=303)


@router.get("/restaurant/foods/update")
def restaurant_foods_update_alias():
    return RedirectResponse(url="/restaurant/menu/update", status_code=303)


@router.get("/restaurant/foods/categories")
def restaurant_foods_categories_alias():
    return RedirectResponse(url="/restaurant/menu/categories", status_code=303)


@router.get("/delivery")
@router.get("/delivery/")
def delivery_root():
    return RedirectResponse(url="/delivery/orders", status_code=303)


@router.get("/delivery/dashboard")
def delivery_dashboard():
    return RedirectResponse(url="/delivery/orders", status_code=303)


@router.get("/delivery/orders", response_class=HTMLResponse)
def delivery_orders():
    return dashboard_page("delivery-page.html")


@router.get("/delivery/pickup-location", response_class=HTMLResponse)
def delivery_pickup_location():
    return dashboard_page("delivery-page.html")


@router.get("/delivery/customer-location", response_class=HTMLResponse)
def delivery_customer_location():
    return dashboard_page("delivery-page.html")


@router.get("/delivery/status", response_class=HTMLResponse)
def delivery_status():
    return dashboard_page("delivery-page.html")


@router.get("/delivery/completed", response_class=HTMLResponse)
def delivery_completed():
    return dashboard_page("delivery-page.html")


@router.get("/delivery/earnings", response_class=HTMLResponse)
def delivery_earnings():
    return dashboard_page("delivery-page.html")


@router.get("/delivery/history", response_class=HTMLResponse)
def delivery_history():
    return dashboard_page("delivery-page.html")


@router.get("/dashboard/pos", response_class=HTMLResponse)
def dashboard_pos():
    return dashboard_page("pos.html")


@router.get("/dashboard/orders", response_class=HTMLResponse)
def dashboard_orders():
    return dashboard_page("orders.html")

@router.get("/dashboard/buyer-history", response_class=HTMLResponse)
def dashboard_buyer_history():
    return dashboard_page("buyer-history.html")

@router.get("/dashboard/pending-orders", response_class=HTMLResponse)
def dashboard_pending_orders():
    return dashboard_page("pending-orders.html")

@router.get("/restaurant/buyer-history", response_class=HTMLResponse)
def restaurant_buyer_history():
    return dashboard_page("buyer-history.html")

@router.get("/restaurant/pending-orders", response_class=HTMLResponse)
def restaurant_pending_orders():
    return dashboard_page("pending-orders.html")

@router.get("/dashboard/cashouts", response_class=HTMLResponse)
def dashboard_cashouts():
    return dashboard_page("cashouts.html")


@router.get("/dashboard/delivery-failures", response_class=HTMLResponse)
def dashboard_delivery_failures():
    return dashboard_page("delivery-failures.html")


@router.get("/dashboard/foods", response_class=HTMLResponse)
def dashboard_foods():
    return dashboard_page("foods.html")


@router.get("/dashboard/foods/insert", response_class=HTMLResponse)
def dashboard_food_insert():
    return dashboard_page("product-insert.html")


@router.get("/dashboard/foods/update", response_class=HTMLResponse)
def dashboard_food_update():
    return dashboard_page("product-update.html")


@router.get("/dashboard/foods/delete")
def dashboard_food_delete():
    return RedirectResponse(url="/dashboard/foods", status_code=303)


@router.get("/dashboard/foods/categories", response_class=HTMLResponse)
def dashboard_food_categories():
    return dashboard_page("product-categories.html")


@router.get("/dashboard/coupons", response_class=HTMLResponse)
def dashboard_coupons():
    return dashboard_page("coupons.html")


@router.get("/dashboard/coupons/create", response_class=HTMLResponse)
def dashboard_coupon_create():
    return dashboard_page("coupon-create.html")


@router.get("/dashboard/coupons/update", response_class=HTMLResponse)
def dashboard_coupon_update():
    return dashboard_page("coupon-update.html")


@router.get("/dashboard/banners", response_class=HTMLResponse)
def dashboard_banners():
    return dashboard_page("banners.html")


@router.get("/dashboard/settings", response_class=HTMLResponse)
def dashboard_settings():
    return dashboard_page("settings.html")


@router.get("/restaurant/coupons", response_class=HTMLResponse)
def restaurant_coupons():
    return dashboard_page("coupons.html")


@router.get("/dashboard/reviews", response_class=HTMLResponse)
def dashboard_reviews_main():
    return dashboard_page("reviews_unified.html")

@router.get("/dashboard/reviews/food", response_class=HTMLResponse)
def dashboard_reviews_food():
    return dashboard_page("reviews_unified.html")

@router.get("/dashboard/reviews/restaurant", response_class=HTMLResponse)
def dashboard_reviews_restaurant():
    return dashboard_page("reviews_unified.html")

@router.get("/dashboard/reviews/delivery", response_class=HTMLResponse)
def dashboard_reviews_delivery():
    return dashboard_page("reviews_unified.html")

@router.get("/dashboard/reviews/feedback", response_class=HTMLResponse)
def dashboard_reviews_feedback():
    return dashboard_page("reviews_unified.html")

@router.get("/dashboard/reviews/complaints", response_class=HTMLResponse)
def dashboard_reviews_complaints():
    return dashboard_page("reviews_unified.html")


@router.get("/dashboard/notifications", response_class=HTMLResponse)
def dashboard_notifications():
    return dashboard_page("notifications.html")


@router.get("/dashboard/expenses", response_class=HTMLResponse)
def dashboard_expenses():
    return dashboard_page("expenses.html")


@router.get("/dashboard/objectives", response_class=HTMLResponse)
def dashboard_objectives():
    return dashboard_page("objectives.html")


@router.get("/dashboard/reports", response_class=HTMLResponse)
def dashboard_reports():
    return dashboard_page("reports.html")


@router.get("/dashboard/finance-tracking", response_class=HTMLResponse)
def dashboard_finance_tracking():
    return dashboard_page("finance-tracking.html")


@router.get("/restaurant/finance-tracking", response_class=HTMLResponse)
def restaurant_finance_tracking():
    return dashboard_page("finance-tracking.html")


@router.get("/dashboard/food-analysis", response_class=HTMLResponse)
def dashboard_food_analysis():
    return dashboard_page("food-analysis.html")


@router.get("/dashboard/staff/login-history", response_class=HTMLResponse)
def dashboard_staff_login_history():
    return dashboard_page("staff-activity.html")


@router.get("/dashboard/staff/activity-history", response_class=HTMLResponse)
def dashboard_staff_activity_history():
    return dashboard_page("staff-activity.html")


@router.get("/dashboard/staff/working-hours", response_class=HTMLResponse)
def dashboard_staff_working_hours():
    return dashboard_page("staff-activity.html")


@router.get("/dashboard/staff/status", response_class=HTMLResponse)
def dashboard_staff_status():
    return dashboard_page("staff-activity.html")


@router.get("/dashboard/users/{role}", response_class=HTMLResponse)
def dashboard_users(role: str):
    return dashboard_page("users.html")

