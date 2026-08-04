from fastapi import APIRouter, Depends, Query
from api.security import require_management
from typing import Any, Dict, List
from datetime import datetime, timedelta
from database.database import get_db

router = APIRouter(prefix="/api/analytics", tags=["analytics"])

@router.get("/food", dependencies=[Depends(require_management)])
def get_food_analytics(
    period: str = Query("30_days", description="Filter period: today, yesterday, 7_days, 30_days, this_month, this_year, all")
):
    db = get_db()
    
    # Calculate date filter
    now = datetime.now()
    start_date = None
    
    if period == "today":
        start_date = now.replace(hour=0, minute=0, second=0, microsecond=0)
    elif period == "yesterday":
        start_date = (now - timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    elif period == "7_days":
        start_date = now - timedelta(days=7)
    elif period == "30_days":
        start_date = now - timedelta(days=30)
    elif period == "this_month":
        start_date = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif period == "this_year":
        start_date = now.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
        
    date_filter = {}
    if start_date:
        date_filter = {"created_at": {"$gte": start_date.isoformat(sep=" ", timespec="seconds")}}
        if period == "yesterday":
            end_date = now.replace(hour=0, minute=0, second=0, microsecond=0)
            date_filter["created_at"]["$lt"] = end_date.isoformat(sep=" ", timespec="seconds")
            
    # Fetch all foods
    foods_cursor = db.foods.find()
    foods = {str(f.get("_id")): f for f in foods_cursor}
    
    total_menu = len(foods)
    available_menu = sum(1 for f in foods.values() if str(f.get("status", "")).lower() == "active" and float(f.get("stock", 0)) > 0)
    out_of_stock = sum(1 for f in foods.values() if float(f.get("stock", 0)) <= 0)
    total_stock = sum(int(float(f.get("stock", 0))) for f in foods.values())
    
    # Fetch orders
    order_query = {"status": {"$ne": "Cancelled"}}
    if date_filter:
        order_query.update(date_filter)
        
    orders_cursor = list(db.orders.find(order_query))
    order_ids = [str(o.get("_id")) for o in orders_cursor]
    
    # Prepare Daily Revenue Trend
    daily_revenue = {}
    for order in orders_cursor:
        day = str(order.get("created_at", ""))[:10]
        if not day: continue
        if day not in daily_revenue:
            daily_revenue[day] = 0.0
        daily_revenue[day] += float(order.get("total", 0.0))
        
    # Sort daily revenue by date
    sorted_days = sorted(daily_revenue.keys())
    revenue_trend = {
        "labels": sorted_days,
        "data": [round(daily_revenue[d], 2) for d in sorted_days]
    }
    
    # Fetch order items
    order_items = list(db.order_items.find({"order_id": {"$in": order_ids}}))
    
    total_items_sold = 0
    total_revenue = 0.0
    total_profit = 0.0
    
    food_stats = {food_id: {
        "sold": 0, 
        "revenue": 0.0, 
        "cost": 0.0, 
        "profit": 0.0
    } for food_id in foods.keys()}
    
    for item in order_items:
        food_id = str(item.get("food_id"))
        qty = int(item.get("qty", 0))
        price = float(item.get("price", 0.0))
        
        food = foods.get(food_id, {})
        op = food.get("original_price")
        if op is None:
            op = price
        cost_price = float(food.get("cost_price") or float(op) * 0.4)
        
        revenue = qty * price
        cost = qty * cost_price
        profit = revenue - cost
        
        total_items_sold += qty
        total_revenue += revenue
        total_profit += profit
        
        if food_id in food_stats:
            food_stats[food_id]["sold"] += qty
            food_stats[food_id]["revenue"] += revenue
            food_stats[food_id]["cost"] += cost
            food_stats[food_id]["profit"] += profit
            
    best_seller_id = None
    lowest_seller_id = None
    max_sold = -1
    min_sold = float('inf')
    
    categories = {}
    table_data = []
    
    for food_id, stats in food_stats.items():
        food = foods[food_id]
        sold = stats["sold"]
        
        if sold > max_sold:
            max_sold = sold
            best_seller_id = food_id
        if sold < min_sold and sold >= 0:
            min_sold = sold
            lowest_seller_id = food_id
            
        cat_name = food.get("category_name", "Uncategorized")
        if cat_name not in categories:
            categories[cat_name] = 0
        categories[cat_name] += stats["revenue"]
        
        revenue = stats["revenue"]
        profit = stats["profit"]
        margin = (profit / revenue * 100) if revenue > 0 else 0
        
        table_data.append({
            "id": food_id,
            "image": food.get("image", ""),
            "name": food.get("name", ""),
            "category": cat_name,
            "price": float(food.get("price", 0.0)),
            "sold": sold,
            "revenue": round(revenue, 2),
            "cost": round(stats["cost"], 2),
            "profit": round(profit, 2),
            "margin_percent": round(margin, 1),
            "stock": int(food.get("stock", 0)),
            "status": food.get("status", "Active"),
        })

    best_seller_name = f"{foods.get(best_seller_id, {}).get('name', 'N/A')} ({max_sold if max_sold >= 0 else 0} មុខ)" if best_seller_id else "N/A"
    lowest_seller_name = f"{foods.get(lowest_seller_id, {}).get('name', 'N/A')} ({min_sold if min_sold != float('inf') else 0} មុខ)" if lowest_seller_id else "N/A"
    
    table_data.sort(key=lambda x: x["sold"], reverse=True)
    top_10 = table_data[:10]
    
    pie_chart = {
        "labels": list(categories.keys()),
        "data": [round(v, 2) for v in categories.values()]
    }
    
    return {
        "kpis": {
            "total_menu": total_menu,
            "available_menu": available_menu,
            "out_of_stock": out_of_stock,
            "total_stock": total_stock,
            "total_items_sold": total_items_sold,
            "total_revenue": round(total_revenue, 2),
            "total_profit": round(total_profit, 2),
            "best_seller": best_seller_name,
            "lowest_seller": lowest_seller_name
        },
        "charts": {
            "top_10_menu": {
                "labels": [item["name"] for item in top_10],
                "data": [item["sold"] for item in top_10]
            },
            "sales_by_category": pie_chart,
            "revenue_trend": revenue_trend
        },
        "table": table_data
    }

from fastapi.responses import Response, StreamingResponse
from api.report_api import csv_response, build_xlsx

@router.get('/food/export/csv', dependencies=[Depends(require_management)])
def export_food_csv(period: str = Query('30_days')):
    data = get_food_analytics(period)
    table = data['table']
    headers = ['No', 'Food Name', 'Category', 'Price', 'Items Sold', 'Revenue', 'Estimated Cost', 'Profit', 'Margin %', 'Stock', 'Status']
    rows = []
    for i, item in enumerate(table):
        rows.append([
            i + 1,
            item['name'],
            item['category'],
            item['price'],
            item['sold'],
            item['revenue'],
            item['cost'],
            item['profit'],
            item['margin_percent'],
            item['stock'],
            item['status']
        ])
    return csv_response(
        filename=f'food_analysis_{period}.csv',
        headers=headers,
        rows=rows,
        title=f'Food Analysis Report'
    )

@router.get('/food/export/excel', dependencies=[Depends(require_management)])
def export_food_excel(period: str = Query('30_days')):
    data = get_food_analytics(period)
    table = data['table']
    kpis = data['kpis']
    headers = ['No', 'Food Name', 'Category', 'Price', 'Items Sold', 'Revenue', 'Estimated Cost', 'Profit', 'Margin %', 'Stock', 'Status']
    
    rows = []
    rows.append([f'របាយការណ៏វិភាគមុខម្ហូប (Food Analysis Report) - {period}'])
    rows.append([f"ម្ហូបលក់ដាច់ជាងគេ: {kpis['best_seller']} | ម្ហូបលក់មិនដាច់: {kpis['lowest_seller']}"])
    rows.append([f"ចំណូលសរុប (Revenue): ${kpis['total_revenue']:.2f} | ប្រាក់ចំណេញ (Profit): ${kpis['total_profit']:.2f} | ចំនួនស្តុកសរុប: {kpis['total_stock']}"])
    rows.append([""])
    rows.append(headers)
    
    for i, item in enumerate(table):
        rows.append([
            i + 1,
            item['name'],
            item['category'],
            item['price'],
            item['sold'],
            item['revenue'],
            item['cost'],
            item['profit'],
            item['margin_percent'],
            item['stock'],
            item['status']
        ])
    
    xlsx_data = build_xlsx([('Food Analysis', rows)])
    return Response(
        content=xlsx_data,
        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={'Content-Disposition': f'attachment; filename="food_analysis_{period}.xlsx"'},
    )
