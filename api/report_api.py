from __future__ import annotations

import csv
import io
import re
import zipfile
from datetime import datetime, timedelta
from typing import Any
from xml.sax.saxutils import escape

from fastapi import APIRouter, Depends, Query
from api.security import require_management
from fastapi.responses import Response, StreamingResponse
from pymongo import DESCENDING

from config import MONGO_DB_NAME
from database.database import get_db, serialize_docs


router = APIRouter(prefix="/api", tags=["reports"])

REPORT_PERIODS = {"daily": 10, "monthly": 7, "yearly": 4}
REPORT_PERIOD_LABELS = {"daily": "Date", "monthly": "Month", "yearly": "Year"}
REPORT_PERIOD_NAMES = {"daily": "Daily", "monthly": "Monthly", "yearly": "Yearly"}
WORKBOOK_BRAND = "STORFOODE"
WORKBOOK_SUBTITLE = "Online Food Ordering & Delivery System"


def active_order_query() -> dict[str, Any]:
    return {"status": {"$ne": "Cancelled"}}


def report_period_key(created_at: Any, period: str) -> str:
    created = str(created_at or "")[:10]
    if not created:
        return ""
    return created[:REPORT_PERIODS[period]]


def money_value(value: Any) -> float:
    try:
        return round(float(value or 0), 2)
    except (TypeError, ValueError):
        return 0.0


def parse_report_datetime(value: Any) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "").replace("T", " "))
    except (TypeError, ValueError):
        return None


def report_title(period: str) -> str:
    return f"របាយការណ៍ប្រចាំ {REPORT_PERIOD_NAMES[period]}"


def generated_at_label() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def build_sales_report_rows(period: str) -> list[dict[str, Any]]:
    db = get_db()
    sales_map: dict[str, dict[str, Any]] = {}
    for order in db.orders.find(active_order_query()):
        key = report_period_key(order.get("created_at"), period)
        if not key:
            continue

        order_id = str(order.get("_id", ""))
        item_count = sum(int(item.get("qty", 0)) for item in db.order_items.find({"order_id": order_id}))

        if key not in sales_map:
            sales_map[key] = {
                "day": key,
                "period": key,
                "orders": 0,
                "items": 0,
                "subtotal": 0.0,
                "discount": 0.0,
                "delivery_fee": 0.0,
                "revenue": 0.0,
                "paid_orders": 0,
                "pending_orders": 0,
            }

        row = sales_map[key]
        row["orders"] += 1
        row["items"] += item_count
        row["subtotal"] = money_value(row["subtotal"] + money_value(order.get("subtotal")))
        row["discount"] = money_value(row["discount"] + money_value(order.get("discount")))
        row["delivery_fee"] = money_value(row["delivery_fee"] + money_value(order.get("delivery_fee")))
        row["revenue"] = money_value(row["revenue"] + money_value(order.get("total")))
        if order.get("payment_status") == "Paid":
            row["paid_orders"] += 1
        if str(order.get("status", "")).lower() == "pending":
            row["pending_orders"] += 1

    sales = sorted(sales_map.values(), key=lambda item: item["day"])
    for row in sales:
        row["average_order"] = money_value(row["revenue"] / row["orders"]) if row["orders"] else 0.0
    return sales


def build_best_selling_rows(limit: int = 10) -> list[dict[str, Any]]:
    db = get_db()
    pipeline = [
        {"$match": {"status": {"$ne": "Cancelled"}}},
        {"$lookup": {"from": "order_items", "localField": "_id", "foreignField": "order_id", "as": "items"}},
        {"$unwind": "$items"},
        {"$group": {
            "_id": "$items.food_id",
            "food_name": {"$first": "$items.food_name"},
            "total_qty": {"$sum": "$items.qty"},
            "total_revenue": {"$sum": "$items.subtotal"},
            "order_count": {"$sum": 1},
        }},
        {"$sort": {"total_qty": -1}},
        {"$limit": limit},
    ]
    rows = list(db.orders.aggregate(pipeline))
    result = []
    for row in rows:
        food = db.foods.find_one({"_id": row["_id"]})
        category = db.categories.find_one({"_id": food.get("category_id")}) if food else None
        result.append({
            "food_id": row["_id"],
            "food_name": row.get("food_name", ""),
            "image": food.get("image", "") if food else "",
            "rating": food.get("rating", 5.0) if food else 5.0,
            "review_count": food.get("review_count", 0) if food else 0,
            "category_name": category["name"] if category else "",
            "total_qty": row["total_qty"],
            "total_revenue": row["total_revenue"],
            "order_count": row["order_count"],
        })
    return result


def build_report_overview() -> dict[str, Any]:
    db = get_db()
    today = datetime.now().strftime("%Y-%m-%d")
    active_orders = list(db.orders.find(active_order_query()))
    today_orders = [order for order in active_orders if str(order.get("created_at", "")).startswith(today)]
    paid_today_orders = [order for order in today_orders if str(order.get("payment_status", "")).lower() == "paid"]
    pending_today_orders = [order for order in today_orders if str(order.get("status", "")).lower() == "pending"]

    reviews = list(db.reviews.find({}))
    today_reviews = [review for review in reviews if str(review.get("created_at", "")).startswith(today)]
    rating_reviews = [review for review in reviews if money_value(review.get("rating")) > 0]
    average_rating = (
        sum(money_value(review.get("rating")) for review in rating_reviews) / len(rating_reviews)
        if rating_reviews else 0
    )
    review_type_counts: dict[str, int] = {}
    for review in reviews:
        review_type = str(review.get("review_type") or "food").strip().lower()
        review_type_counts[review_type] = review_type_counts.get(review_type, 0) + 1

    delivery_orders = [
        order for order in active_orders
        if str(order.get("order_type", "")).strip().lower() == "delivery"
    ]
    delivered_delivery_orders = [
        order for order in delivery_orders
        if order.get("status") in {"Delivered", "Completed"}
    ]
    active_delivery_orders = [
        order for order in delivery_orders
        if order.get("status") not in {"Cancelled", "Delivered", "Completed"}
    ]
    assigned_delivery_orders = [order for order in active_delivery_orders if order.get("driver_id")]
    available_delivery_orders = [order for order in active_delivery_orders if not order.get("driver_id")]
    completed_today_delivery_orders = [
        order for order in delivered_delivery_orders
        if str(order.get("updated_at") or order.get("created_at") or "").startswith(today)
    ]
    delivery_minutes = []
    for order in delivered_delivery_orders:
        start = parse_report_datetime(order.get("delivery_accepted_at")) or parse_report_datetime(order.get("created_at"))
        end = parse_report_datetime(order.get("updated_at"))
        if start and end and end >= start:
            delivery_minutes.append((end - start).total_seconds() / 60)

    best_selling = build_best_selling_rows(5)
    top_food = best_selling[0] if best_selling else {}
    total_delivery = len(delivery_orders)
    delivered_delivery = len(delivered_delivery_orders)

    return {
        "generated_at": generated_at_label(),
        "today": {
            "date": today,
            "orders": len(today_orders),
            "paid_orders": len(paid_today_orders),
            "pending_orders": len(pending_today_orders),
            "revenue": money_value(sum(money_value(order.get("total")) for order in today_orders)),
            "average_order": money_value(
                sum(money_value(order.get("total")) for order in today_orders) / len(today_orders)
            ) if today_orders else 0,
        },
        "best_selling": {
            "top_food": top_food,
            "items": best_selling,
        },
        "reviews": {
            "average_rating": round(average_rating, 1),
            "total_reviews": len(reviews),
            "today_reviews": len(today_reviews),
            "feedback_complaints": review_type_counts.get("feedback", 0) + review_type_counts.get("complaint", 0),
            "by_type": review_type_counts,
        },
        "delivery": {
            "total_orders": total_delivery,
            "delivered_orders": delivered_delivery,
            "active_orders": len(active_delivery_orders),
            "assigned_orders": len(assigned_delivery_orders),
            "available_orders": len(available_delivery_orders),
            "completed_today": len(completed_today_delivery_orders),
            "completion_rate": round((delivered_delivery / total_delivery) * 100, 1) if total_delivery else 0,
            "average_minutes": round(sum(delivery_minutes) / len(delivery_minutes), 1) if delivery_minutes else 0,
        },
    }


def csv_response(
    filename: str,
    headers: list[str],
    rows: list[list[Any]],
    title: str = "",
    subtitle_rows: list[list[Any]] | None = None,
) -> StreamingResponse:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    if title:
        writer.writerow([title])
    for subtitle in subtitle_rows or []:
        writer.writerow(subtitle)
    if title or subtitle_rows:
        writer.writerow([])
    writer.writerow(headers)
    writer.writerows(rows)
    content = buffer.getvalue().encode("utf-8-sig")
    response = StreamingResponse(iter([content]), media_type="text/csv; charset=utf-8")
    response.headers["Content-Disposition"] = f'attachment; filename="{filename}"'
    return response


def safe_xml_text(value: Any) -> str:
    text = "" if value is None else str(value)
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    return escape(text)


def excel_column_name(index: int) -> str:
    name = ""
    index += 1
    while index:
        index, remainder = divmod(index - 1, 26)
        name = chr(65 + remainder) + name
    return name


def workbook_styles_xml() -> str:
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<fonts count="6">'
        '<font><sz val="10"/><color rgb="FF1F2937"/><name val="Calibri"/></font>'
        '<font><b/><sz val="20"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        '<font><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        '<font><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/></font>'
        '<font><b/><sz val="13"/><color rgb="FFB91C1C"/><name val="Calibri"/></font>'
        '</fonts>'
        '<fills count="5">'
        '<fill><patternFill patternType="none"/></fill>'
        '<fill><patternFill patternType="gray125"/></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFB91C1C"/><bgColor indexed="64"/></patternFill></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF9FAFB"/><bgColor indexed="64"/></patternFill></fill>'
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFFF1F2"/><bgColor indexed="64"/></patternFill></fill>'
        '</fills>'
        '<borders count="2">'
        '<border><left/><right/><top/><bottom/><diagonal/></border>'
        '<border><left style="thin"><color rgb="FFE5E7EB"/></left><right style="thin"><color rgb="FFE5E7EB"/></right><top style="thin"><color rgb="FFE5E7EB"/></top><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border>'
        '</borders>'
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        '<cellXfs count="8">'
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf>'
        '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
        '<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
        '<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
        '<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>'
        '<xf numFmtId="0" fontId="0" fillId="4" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>'
        '<xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
        '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
        '</cellXfs>'
        '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
        '</styleSheet>'
    )


def worksheet_xml(rows: list[list[Any]]) -> str:
    rows = [[WORKBOOK_BRAND], [WORKBOOK_SUBTITLE], *rows]
    xml_rows = []
    max_cols = max((len(row) for row in rows), default=1)
    header_row_index = next((index for index, row in enumerate(rows, start=1) if len(row) > 1), len(rows) + 1)
    column_xml = "".join(
        f'<col min="{index}" max="{index}" width="{28 if index == 1 else 18}" customWidth="1"/>'
        for index in range(1, max_cols + 1)
    )
    for row_index, row in enumerate(rows, start=1):
        cells = []
        style = ' s="4"'
        if row_index == 1:
            style = ' s="1"'
        elif row_index == 2:
            style = ' s="2"'
        elif row_index < header_row_index:
            style = ' s="6"' if row_index == 3 else ' s="7"'
        elif row_index == header_row_index:
            style = ' s="3"'
        elif (row_index - header_row_index) % 2 == 0:
            style = ' s="5"'
        for col_index, value in enumerate(row):
            cell_ref = f"{excel_column_name(col_index)}{row_index}"
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                cells.append(f'<c r="{cell_ref}"{style}><v>{value}</v></c>')
            else:
                cells.append(
                    f'<c r="{cell_ref}"{style} t="inlineStr"><is><t>{safe_xml_text(value)}</t></is></c>'
                )
        height = ""
        if row_index == 1:
            height = ' ht="30" customHeight="1"'
        elif row_index == 2:
            height = ' ht="20" customHeight="1"'
        elif row_index == header_row_index:
            height = ' ht="22" customHeight="1"'
        elif row_index < header_row_index:
            height = ' ht="19" customHeight="1"'
        xml_rows.append(f'<row r="{row_index}"{height}>{"".join(cells)}</row>')
    merge_refs = [
        f'<mergeCell ref="A{row_index}:{excel_column_name(max_cols - 1)}{row_index}"/>'
        for row_index, row in enumerate(rows[:header_row_index - 1], start=1)
        if max_cols > 1 and len(row) == 1
    ]
    merge_xml = f'<mergeCells count="{len(merge_refs)}">{"".join(merge_refs)}</mergeCells>' if merge_refs else ""
    auto_filter_xml = ""
    if header_row_index <= len(rows) and max_cols > 1:
        auto_filter_xml = f'<autoFilter ref="A{header_row_index}:{excel_column_name(max_cols - 1)}{len(rows)}"/>'
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f'<sheetViews><sheetView workbookViewId="0"><pane ySplit="{header_row_index}" topLeftCell="A{header_row_index + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
        f'<cols>{column_xml}</cols>'
        f'<sheetData>{"".join(xml_rows)}</sheetData>'
        f"{auto_filter_xml}"
        f"{merge_xml}"
        '<pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>'
        '<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
        "</worksheet>"
    )


def build_xlsx(sheets: list[tuple[str, list[list[Any]]]]) -> bytes:
    output = io.BytesIO()
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        sheet_overrides = "".join(
            f'<Override PartName="/xl/worksheets/sheet{index}.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            for index, _ in enumerate(sheets, start=1)
        )
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/styles.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            f"{sheet_overrides}</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="xl/workbook.xml"/></Relationships>',
        )
        workbook_sheets = "".join(
            f'<sheet name="{safe_xml_text(name[:31])}" sheetId="{index}" r:id="rId{index}"/>'
            for index, (name, _) in enumerate(sheets, start=1)
        )
        archive.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f"<sheets>{workbook_sheets}</sheets></workbook>",
        )
        workbook_rels = "".join(
            f'<Relationship Id="rId{index}" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
            f'Target="worksheets/sheet{index}.xml"/>'
            for index, _ in enumerate(sheets, start=1)
        )
        workbook_rels += (
            f'<Relationship Id="rId{len(sheets) + 1}" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
            'Target="styles.xml"/>'
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f"{workbook_rels}</Relationships>",
        )
        archive.writestr("xl/styles.xml", workbook_styles_xml())
        for index, (_, rows) in enumerate(sheets, start=1):
            archive.writestr(f"xl/worksheets/sheet{index}.xml", worksheet_xml(rows))
    return output.getvalue()


def joined_order_rows(period: str) -> list[list[Any]]:
    db = get_db()
    rows = [[
        "Period",
        "Order Code",
        "Order Date",
        "Order Status",
        "Customer",
        "Phone",
        "Email",
        "Address",
        "Order Type",
        "Payment Method",
        "Payment Status",
        "Food",
        "Category",
        "Qty",
        "Price",
        "Line Total",
        "Order Subtotal",
        "Discount",
        "Delivery Fee",
        "Order Total",
    ]]

    for order in db.orders.find(active_order_query()).sort("created_at", DESCENDING):
        key = report_period_key(order.get("created_at"), period)
        order_id = str(order.get("_id", ""))
        user = db.users.find_one({"_id": order.get("user_id")}) if order.get("user_id") else None
        items = list(db.order_items.find({"order_id": order_id}))
        if not items:
            items = [{}]

        for item in items:
            food = db.foods.find_one({"_id": item.get("food_id")}) if item.get("food_id") else None
            category = db.categories.find_one({"_id": food.get("category_id")}) if food else None
            rows.append([
                key,
                order.get("order_code", order_id),
                str(order.get("created_at", "")),
                order.get("status", ""),
                order.get("customer_name") or (user or {}).get("name", ""),
                order.get("customer_phone") or order.get("phone") or (user or {}).get("phone", ""),
                order.get("customer_email") or order.get("email") or (user or {}).get("email", ""),
                order.get("address", ""),
                order.get("order_type", ""),
                order.get("payment_method", ""),
                order.get("payment_status", ""),
                item.get("food_name") or (food or {}).get("name", ""),
                (category or {}).get("name", ""),
                int(item.get("qty", 0) or 0),
                money_value(item.get("price")),
                money_value(item.get("subtotal")),
                money_value(order.get("subtotal")),
                money_value(order.get("discount")),
                money_value(order.get("delivery_fee")),
                money_value(order.get("total")),
            ])
    return rows


def titled_export_rows(period: str, headers: list[str], rows: list[list[Any]]) -> list[list[Any]]:
    return [
        [report_title(period)],
        [f"Generated At: {generated_at_label()}  |  Prepared by: StorFoode Management"],
        [f"Period: {REPORT_PERIOD_NAMES[period]}  |  Currency: USD  |  Report Status: Final"],
        [],
        headers,
        *rows,
    ]


@router.get("/dashboard/summary", dependencies=[Depends(require_management)])
def dashboard_summary() -> dict[str, Any]:
    db = get_db()
    today = datetime.now().strftime("%Y-%m-%d")
    total_orders = db.orders.count_documents({"status": {"$ne": "Cancelled"}})
    today_orders = db.orders.count_documents({
        "status": {"$ne": "Cancelled"},
        "created_at": {"$regex": f"^{today}"},
    })

    total_revenue = 0.0
    today_revenue = 0.0
    for order in db.orders.find({"status": {"$ne": "Cancelled"}}):
        total_revenue += float(order.get("total", 0))
        if order.get("created_at", "").startswith(today):
            today_revenue += float(order.get("total", 0))

    total_customers = db.users.count_documents({"role_name": "Customer"})
    total_foods = db.foods.count_documents({"status": "Active"})
    return {
        "success": True,
        "summary": {
            "total_orders": total_orders,
            "today_orders": today_orders,
            "total_revenue": total_revenue,
            "today_revenue": today_revenue,
            "total_customers": total_customers,
            "total_foods": total_foods,
        },
    }


@router.get("/reports/sales", dependencies=[Depends(require_management)])
def sales_report(period: str = Query("daily", pattern="^(daily|monthly|yearly)$")) -> dict[str, Any]:
    return {"success": True, "sales": build_sales_report_rows(period)}


@router.get("/reports/overview", dependencies=[Depends(require_management)])
def report_overview() -> dict[str, Any]:
    return {"success": True, "overview": build_report_overview()}


@router.get("/reports/sales/export/csv", dependencies=[Depends(require_management)])
def export_sales_csv(period: str = Query("daily", pattern="^(daily|monthly|yearly)$")) -> StreamingResponse:
    headers = [
        REPORT_PERIOD_LABELS[period],
        "Orders",
        "Items",
        "Subtotal",
        "Discount",
        "Delivery Fee",
        "Revenue",
        "Average Order",
        "Paid Orders",
    ]
    rows = [
        [
            row["period"],
            row["orders"],
            row["items"],
            row["subtotal"],
            row["discount"],
            row["delivery_fee"],
            row["revenue"],
            row["average_order"],
            row["paid_orders"],
        ]
        for row in build_sales_report_rows(period)
    ]
    return csv_response(
        f"sales-report-{period}.csv",
        headers,
        rows,
        title=report_title(period),
        subtitle_rows=[
            [f"Generated At: {generated_at_label()}"],
            [f"Period: {REPORT_PERIOD_NAMES[period]}"],
        ],
    )


@router.get("/reports/sales/export/excel", dependencies=[Depends(require_management)])
def export_sales_excel(period: str = Query("daily", pattern="^(daily|monthly|yearly)$")) -> Response:
    sales_headers = [
        REPORT_PERIOD_LABELS[period],
        "Orders",
        "Items",
        "Subtotal",
        "Discount",
        "Delivery Fee",
        "Revenue",
        "Average Order",
        "Paid Orders",
    ]
    sales_data_rows = []
    for row in build_sales_report_rows(period):
        sales_data_rows.append([
            row["period"],
            row["orders"],
            row["items"],
            row["subtotal"],
            row["discount"],
            row["delivery_fee"],
            row["revenue"],
            row["average_order"],
            row["paid_orders"],
        ])

    joined_rows = joined_order_rows(period)
    xlsx = build_xlsx([
        ("Sales Summary", titled_export_rows(period, sales_headers, sales_data_rows)),
        ("Joined Order Details", titled_export_rows(period, joined_rows[0], joined_rows[1:])),
    ])
    headers = {
        "Content-Disposition": f'attachment; filename="joined-sales-report-{period}.xlsx"'
    }
    return Response(
        content=xlsx,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=headers,
    )


@router.get("/reports/best-selling", dependencies=[Depends(require_management)])
def best_selling_report(limit: int = 10) -> dict[str, Any]:
    return {"success": True, "best_selling": build_best_selling_rows(limit)}


@router.get("/reports/finance", dependencies=[Depends(require_management)])
def finance_report(period: str = Query("today", pattern="^(today|week|month|year)$")) -> dict[str, Any]:
    db = get_db()
    total_revenue = sum(float(order.get("total", 0)) for order in db.orders.find({"status": {"$ne": "Cancelled"}}))

    total_expenses = 0.0
    expense_by_category: dict[str, float] = {}
    for expense in db.expenses.find({}):
        amount = float(expense.get("amount", 0))
        total_expenses += amount
        category = expense.get("category", "General")
        expense_by_category[category] = expense_by_category.get(category, 0) + amount

    recent_expenses = list(db.expenses.find({}).sort("expense_date", DESCENDING).limit(10))
    for expense in recent_expenses:
        if expense.get("restaurant_id"):
            restaurant = db.restaurants.find_one({"_id": expense["restaurant_id"]})
            expense["restaurant_name"] = restaurant["name"] if restaurant else ""
        else:
            expense["restaurant_name"] = ""

    now = datetime.now()
    current_date = now.date()
    if period == "week":
        period_start = current_date - timedelta(days=current_date.weekday())
        period_end = period_start + timedelta(days=7)
    elif period == "month":
        period_start = current_date.replace(day=1)
        period_end = (period_start.replace(day=28) + timedelta(days=4)).replace(day=1)
    elif period == "year":
        period_start = current_date.replace(month=1, day=1)
        period_end = period_start.replace(year=period_start.year + 1)
    else:
        period_start = current_date
        period_end = current_date + timedelta(days=1)

    def is_in_period(value: Any) -> bool:
        try:
            value_date = datetime.fromisoformat(str(value or "")[:10]).date()
        except (TypeError, ValueError):
            return False
        return period_start <= value_date < period_end

    period_orders = [
        order for order in db.orders.find({"status": {"$ne": "Cancelled"}})
        if is_in_period(order.get("created_at"))
    ]
    period_revenue = money_value(sum(money_value(order.get("total")) for order in period_orders))
    period_expenses = [
        row for row in db.expenses.find({}).sort("expense_date", DESCENDING)
        if is_in_period(row.get("expense_date"))
    ]
    period_operating_expenses = money_value(sum(money_value(row.get("amount")) for row in period_expenses))
    period_cashouts = [
        row for row in db.payout_requests.find({}).sort("created_at", DESCENDING)
        if is_in_period(row.get("paid_at") or row.get("requested_at"))
    ]
    completed_cashouts = [
        row for row in period_cashouts
        if str(row.get("status") or "").lower() == "completed"
        and is_in_period(row.get("paid_at"))
    ]
    period_driver_cashouts = money_value(sum(money_value(row.get("amount")) for row in completed_cashouts))

    item_totals: dict[str, dict[str, Any]] = {}
    period_items_sold = 0
    for order in period_orders:
        order_id = str(order.get("_id") or "")
        for item in db.order_items.find({"order_id": order_id}):
            food_name = str(item.get("food_name") or "Unknown food")
            quantity = int(item.get("qty") or 0)
            period_items_sold += quantity
            current = item_totals.setdefault(food_name, {"food_name": food_name, "quantity": 0, "revenue": 0.0})
            current["quantity"] += quantity
            current["revenue"] = money_value(current["revenue"] + money_value(item.get("subtotal")))
    top_food_period = max(item_totals.values(), key=lambda row: row["quantity"], default={})

    period_transactions: list[dict[str, Any]] = []
    if period_orders:
        period_transactions.append({
            "type": "Income",
            "description": f"ចំណូលពីការលក់ {len(period_orders)} orders",
            "status": "Received",
            "amount": period_revenue,
            "occurred_at": current_date.isoformat(),
        })
    for expense in period_expenses:
        period_transactions.append({
            "type": "Expense",
            "description": expense.get("title") or expense.get("category") or "Restaurant expense",
            "status": "Paid",
            "amount": money_value(expense.get("amount")),
            "occurred_at": expense.get("expense_date") or period_start.isoformat(),
        })
    for cashout in period_cashouts:
        period_transactions.append({
            "type": "Driver Cashout",
            "description": cashout.get("driver_name") or cashout.get("driver_email") or "Delivery staff",
            "status": cashout.get("status") or "Pending",
            "amount": money_value(cashout.get("amount")),
            "occurred_at": cashout.get("paid_at") or cashout.get("requested_at") or period_start.isoformat(),
        })
    period_transactions.sort(key=lambda row: str(row.get("occurred_at") or ""), reverse=True)

    all_completed_cashouts = money_value(sum(
        money_value(row.get("amount"))
        for row in db.payout_requests.find({"status": "Completed"})
    ))
    if all_completed_cashouts:
        expense_by_category["Driver Cashout"] = all_completed_cashouts

    return {
        "success": True,
        "finance": {
            "total_revenue": total_revenue,
            "total_expenses": money_value(total_expenses + all_completed_cashouts),
            "net_profit": money_value(total_revenue - total_expenses - all_completed_cashouts),
            "period": {
                "key": period,
                "start_date": period_start.isoformat(),
                "end_date": (period_end - timedelta(days=1)).isoformat(),
                "revenue": period_revenue,
                "orders": len(period_orders),
                "items_sold": period_items_sold,
                "operating_expenses": period_operating_expenses,
                "driver_cashouts": period_driver_cashouts,
                "total_expenses": money_value(period_operating_expenses + period_driver_cashouts),
                "net_income": money_value(period_revenue - period_operating_expenses - period_driver_cashouts),
                "top_food": top_food_period,
            },
            "period_transactions": period_transactions,
            "expense_by_category": [
                {"category": category, "total": total}
                for category, total in expense_by_category.items()
            ],
            "recent_expenses": serialize_docs(recent_expenses),
        },
    }


@router.get("/export/json", dependencies=[Depends(require_management)])
def export_json() -> dict[str, Any]:
    db = get_db()
    collections = [
        "users",
        "categories",
        "foods",
        "orders",
        "order_items",
        "coupons",
        "reviews",
        "notifications",
        "expenses",
        "restaurants",
        "drivers",
    ]
    all_data = {}
    for collection_name in collections:
        docs = list(db[collection_name].find({}))
        for doc in docs:
            if "_id" in doc:
                doc["_id"] = str(doc["_id"])
        all_data[collection_name] = docs
    return {"success": True, "database": MONGO_DB_NAME, "data": all_data}
