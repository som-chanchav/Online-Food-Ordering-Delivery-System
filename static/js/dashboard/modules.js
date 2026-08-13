/**
 * Combined module: Coupons, Reviews, Notifications, Expenses, Reports.
 * Each init function checks for its container before running.
 */

// ---------------------------------------------------------------------------
// Coupons
// ---------------------------------------------------------------------------
function renderCouponTable() {
    const node = document.querySelector("#dashboardCouponTable");
    if (!node) return;
    if (!state.coupons.length) { node.innerHTML = `<div class="empty">No coupons yet.</div>`; return; }
    const canManage = dashboardUserRole() === "admin";
    node.innerHTML = `
        <table style="width: 100%; border-collapse: collapse; text-align: left;">
            <thead><tr><th>Code</th><th>Discount</th><th>Min / Max</th><th>Usage</th><th>Dates</th><th>Status</th>${canManage ? "<th style=\"text-align: right; width: 1%; white-space: nowrap;\">Action</th>" : ""}</tr></thead>
            <tbody>
                ${state.coupons.map((coupon) => `
                    <tr>
                        <td>
                            <strong style="font-size: 15px; color: #1f2937;">${escapeHtml(coupon.code)}</strong><br>
                            <span style="font-size: 12px; color: #6b7280; display: inline-block; margin-top: 4px;">${escapeHtml(coupon.description || coupon.note || "")}</span>
                        </td>
                        <td>
                            <span style="background: #eff6ff; color: #2563eb; padding: 4px 8px; border-radius: 4px; font-weight: 600; font-size: 13px;">
                                ${coupon.discount_type === "Percent" ? `${numberLabel(coupon.discount_value)}%` : money(coupon.discount_value)}
                            </span>
                        </td>
                        <td style="white-space: nowrap;">
                            <strong style="color: #374151;">Min: ${money(coupon.min_order)}</strong><br>
                            <span style="font-size: 12px; color: #6b7280;">Max: ${coupon.max_discount ? money(coupon.max_discount) : "No limit"}</span>
                        </td>
                        <td style="white-space: nowrap;">${couponUsageText(coupon)}</td>
                        <td style="white-space: nowrap;">
                            <span style="color: #374151;">${coupon.start_date || "Now"}</span><br>
                            <span style="font-size: 12px; color: #6b7280;">${coupon.end_date || "No expiry"}</span>
                        </td>
                        <td><span class="badge ${coupon.status === "Active" ? "" : "cancelled"}">${coupon.status}</span></td>
                        ${canManage ? `
                            <td>
                                <div class="coupon-row-actions" style="display: flex; gap: 8px; justify-content: flex-end; flex-wrap: nowrap;">
                                    <a class="ghost-btn" style="border-radius: 6px; padding: 6px 12px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;" href="/dashboard/coupons/update?id=${encodeURIComponent(coupon.id)}"><i class="fas fa-edit" style="color: #3b82f6;"></i> Edit</a>
                                    <button class="ghost-btn" style="border-radius: 6px; padding: 6px 12px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;" type="button" data-toggle-coupon="${coupon.id}">
                                        ${coupon.status === "Active" ? "<i class='fas fa-ban' style='color: #f59e0b;'></i> Deactivate" : "<i class='fas fa-check-circle' style='color: #10b981;'></i> Activate"}
                                    </button>
                                    <button class="ghost-btn danger-text" style="border-radius: 6px; padding: 6px 12px; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; color: #ef4444; border-color: #fca5a5; white-space: nowrap;" type="button" data-delete-coupon="${coupon.id}"><i class="fas fa-trash-alt"></i> Delete</button>
                                </div>
                            </td>
                        ` : ""}
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function couponUsageText(coupon) {
    const count = Number(coupon.usage_count || 0);
    const limit = coupon.usage_limit ? Number(coupon.usage_limit) : 0;
    return limit > 0 ? `${numberLabel(count)} / ${numberLabel(limit)}` : `${numberLabel(count)} / Unlimited`;
}

function couponListPath() {
    return dashboardUserRole() === "restaurant" ? "/restaurant/coupons" : "/dashboard/coupons";
}

function couponPayloadFromForm(form) {
    return {
        code: String(form.get("code") || "").trim().toUpperCase(),
        description: form.get("description") || "",
        discount_type: form.get("discount_type") || "Percent",
        discount_value: Number(form.get("discount_value") || 0),
        min_order: Number(form.get("min_order") || 0),
        max_discount: form.get("max_discount") ? Number(form.get("max_discount")) : null,
        start_date: form.get("start_date") || null,
        end_date: form.get("end_date") || null,
        usage_limit: form.get("usage_limit") ? Number(form.get("usage_limit")) : null,
        status: form.get("status") || "Active",
        note: form.get("note") || "",
    };
}

async function saveCoupon(event) {
    event.preventDefault();
    if (dashboardUserRole() !== "admin") {
        toast("Only admin can manage promo codes");
        return;
    }
    const form = new FormData(event.currentTarget);
    const couponId = form.get("coupon_id");
    const payload = couponPayloadFromForm(form);
    if (document.body.dataset.couponPage === "update" && !couponId) {
        toast("Please choose a promo code from the list first");
        return;
    }
    try {
        if (couponId) {
            await api(`/coupons/${encodeURIComponent(couponId)}`, { method: "PUT", body: JSON.stringify(payload) });
            toast("Promo code updated");
        } else {
            await api("/coupons", { method: "POST", body: JSON.stringify(payload) });
            toast("Promo code created");
        }
        if (!document.querySelector("#dashboardCouponTable")) {
            window.setTimeout(() => { window.location.href = couponListPath(); }, 500);
            return;
        }
        resetCouponForm();
        await loadDashboardData(); renderCouponTable();
    } catch (error) { toast(error.message); }
}

function fillCouponForm(coupon) {
    const form = document.querySelector("#dashboardCouponForm");
    if (!coupon || !form || dashboardUserRole() !== "admin") return false;
    form.elements.coupon_id.value = coupon.id || "";
    form.elements.code.value = coupon.code || "";
    form.elements.description.value = coupon.description || "";
    form.elements.discount_type.value = coupon.discount_type || "Percent";
    form.elements.discount_value.value = Number(coupon.discount_value || 0);
    form.elements.min_order.value = Number(coupon.min_order || 0);
    form.elements.max_discount.value = coupon.max_discount ?? "";
    form.elements.start_date.value = coupon.start_date || "";
    form.elements.end_date.value = coupon.end_date || "";
    form.elements.usage_limit.value = coupon.usage_limit ?? "";
    form.elements.status.value = coupon.status || "Active";
    form.elements.note.value = coupon.note || "";
    document.querySelector("#couponEditorTitle").textContent = "Update Promo Code";
    document.querySelector("#couponSubmitLabel").textContent = "Update Promo Code";
    return true;
}

function editCoupon(couponId) {
    const coupon = state.coupons.find((item) => String(item.id) === String(couponId));
    const form = document.querySelector("#dashboardCouponForm");
    if (!coupon || !form || dashboardUserRole() !== "admin") return;
    fillCouponForm(coupon);
    form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function prefillCouponFormFromQuery() {
    const form = document.querySelector("#dashboardCouponForm");
    if (!form) return;
    const params = new URLSearchParams(window.location.search);
    const couponId = params.get("id") || params.get("coupon_id");
    const isUpdatePage = document.body.dataset.couponPage === "update";
    if (!couponId) {
        if (isUpdatePage) toast("Please choose a promo code from the list");
        return;
    }
    const coupon = state.coupons.find((item) => String(item.id) === String(couponId));
    if (!fillCouponForm(coupon)) toast("Promo code not found");
}

function resetCouponForm() {
    const form = document.querySelector("#dashboardCouponForm");
    if (!form) return;
    form.reset();
    form.elements.coupon_id.value = "";
    form.elements.min_order.value = "0";
    form.elements.status.value = "Active";
    if (document.body.dataset.couponPage === "update") {
        document.querySelector("#couponEditorTitle").textContent = "Update Promo Code";
        document.querySelector("#couponSubmitLabel").textContent = "Update Promo Code";
        prefillCouponFormFromQuery();
    } else {
        document.querySelector("#couponEditorTitle").textContent = "Create Promo Code";
        document.querySelector("#couponSubmitLabel").textContent = "Create Promo Code";
    }
}

async function toggleCoupon(couponId) {
    if (dashboardUserRole() !== "admin") {
        toast("Only admin can manage promo codes");
        return;
    }
    const coupon = state.coupons.find((item) => String(item.id) === String(couponId));
    if (!coupon) return;
    try {
        await api(`/coupons/${coupon.id}`, { method: "PUT", body: JSON.stringify({ status: coupon.status === "Active" ? "Inactive" : "Active" }) });
        await loadDashboardData(); renderCouponTable(); toast("Coupon status updated");
    } catch (error) { toast(error.message); }
}

async function deleteCoupon(couponId) {
    if (dashboardUserRole() !== "admin") {
        toast("Only admin can manage promo codes");
        return;
    }
    if (!confirm("Delete this promo code?")) return;
    try {
        await api(`/coupons/${encodeURIComponent(couponId)}`, { method: "DELETE" });
        await loadDashboardData(); renderCouponTable(); resetCouponForm(); toast("Promo code deleted");
    } catch (error) { toast(error.message); }
}

function renderCouponAccessState() {
    const formPanel = document.querySelector("#couponAdminPanel");
    const readonlyNote = document.querySelector("#couponReadonlyNote");
    const isAdmin = dashboardUserRole() === "admin";
    if (formPanel) formPanel.hidden = !isAdmin;
    if (readonlyNote) readonlyNote.hidden = isAdmin;
    document.querySelectorAll("[data-coupon-admin-action]").forEach((node) => {
        node.hidden = !isAdmin;
    });
}

// ---------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------
const REVIEW_STATUS_LABELS = {
    Pending: "រង់ចាំ",
    Confirmed: "បានបញ្ជាក់",
    Preparing: "កំពុងរៀបចំ",
    Ready: "រួចរាល់",
    "Out for Delivery": "កំពុងដឹក",
    Delivered: "បានដឹកជូន",
    Completed: "បានបញ្ចប់",
    Cancelled: "បានលុប",
    Paid: "បានបង់",
    Failed: "បរាជ័យ",
    Refunded: "បានសងប្រាក់",
};

const GENERIC_CUSTOMER_NAMES = new Set(["", "anonymous", "customer", "អតិថិជន"]);

function reviewStatusLabel(status) {
    return REVIEW_STATUS_LABELS[status] || status || "-";
}

function normalizedCustomerText(value) {
    return String(value || "").trim().toLowerCase();
}

function usableCustomerName(value) {
    const normalized = normalizedCustomerText(value);
    return normalized && !GENERIC_CUSTOMER_NAMES.has(normalized);
}

function clampRating(value) {
    const rating = Number(value || 0);
    if (!Number.isFinite(rating)) return 0;
    return Math.max(0, Math.min(5, Math.round(rating)));
}

function starsHtml(value) {
    const rating = clampRating(value);
    return `<span class="review-stars" aria-label="${rating} out of 5">${"★".repeat(rating)}${"☆".repeat(5 - rating)}</span>`;
}

function customerNameFromReview(review) {
    return review.user_name || review.customer_name || review.user_email || "អតិថិជន";
}

function customerPhoneFromReview(review) {
    return review.user_phone || review.customer_phone || "";
}

function customerEmailFromReview(review) {
    return review.user_email || review.customer_email || "";
}

function customerContactFromReview(review) {
    return customerPhoneFromReview(review) || customerEmailFromReview(review) || "";
}

function deliveryMapUrl(latitude, longitude) {
    if (latitude === undefined || latitude === null || longitude === undefined || longitude === null) return "";
    return `https://www.google.com/maps?q=${encodeURIComponent(`${latitude},${longitude}`)}`;
}

function orderMapUrl(order) {
    return order?.delivery_map_url || deliveryMapUrl(order?.delivery_latitude, order?.delivery_longitude);
}

function reviewMapUrl(review) {
    return review?.delivery_map_url || deliveryMapUrl(review?.delivery_latitude, review?.delivery_longitude);
}

function safeLink(url) {
    const value = String(url || "").trim();
    if (!/^https?:\/\//i.test(value)) return "";
    return escapeHtml(value);
}

function reviewCustomerProbe(user = {}, review = {}) {
    const rawName = user.name || review.user_name || review.customer_name || "";
    return {
        id: String(user.id || user._id || review.user_id || "").trim(),
        orderId: String(review.order_id || "").trim(),
        reviewId: String(review.id || "").trim(),
        email: normalizedCustomerText(user.email || customerEmailFromReview(review)),
        phone: normalizedCustomerText(user.phone || customerPhoneFromReview(review)),
        name: usableCustomerName(rawName) ? normalizedCustomerText(rawName) : "",
    };
}

function customerMatchesOrder(order, probe) {
    if (!order || !probe) return false;
    if (probe.orderId && String(order.id || order._id || "") === probe.orderId) return true;
    if (probe.id && String(order.user_id || "") === probe.id) return true;

    const orderEmail = normalizedCustomerText(order.customer_email || order.email);
    const orderPhone = normalizedCustomerText(order.customer_phone || order.phone);
    const orderName = normalizedCustomerText(order.customer_name);

    if (probe.email && orderEmail === probe.email) return true;
    if (probe.phone && orderPhone === probe.phone) return true;
    if (probe.name && orderName === probe.name) return true;
    return false;
}

function customerMatchesReview(review, probe) {
    if (!review || !probe) return false;
    if (probe.reviewId && String(review.id || review._id || "") === probe.reviewId) return true;
    if (probe.orderId && String(review.order_id || "") === probe.orderId) return true;
    if (probe.id && String(review.user_id || "") === probe.id) return true;

    const reviewEmail = normalizedCustomerText(customerEmailFromReview(review));
    const reviewPhone = normalizedCustomerText(customerPhoneFromReview(review));
    const reviewName = normalizedCustomerText(customerNameFromReview(review));

    if (probe.email && reviewEmail === probe.email) return true;
    if (probe.phone && reviewPhone === probe.phone) return true;
    if (probe.name && reviewName === probe.name) return true;
    return false;
}

function customerOrdersForReview(user, review) {
    const probe = reviewCustomerProbe(user, review);
    return (state.orders || []).filter((order) => customerMatchesOrder(order, probe));
}

function customerReviewsForReview(user, review) {
    const probe = reviewCustomerProbe(user, review);
    return (state.reviews || []).filter((item) => customerMatchesReview(item, probe));
}

function averageReviewRating(reviews) {
    if (!reviews.length) return 0;
    return reviews.reduce((sum, review) => sum + Number(review.rating || 0), 0) / reviews.length;
}

function renderReviewOverviewCards() {
    const node = document.querySelector("#reviewOverviewCards");
    if (!node) return;

    const reviews = state.reviews || [];
    const customerKeys = new Set(reviews.map((review) => {
        const key = review.user_id || customerEmailFromReview(review) || customerPhoneFromReview(review) || customerNameFromReview(review);
        return normalizedCustomerText(key);
    }).filter(Boolean));
    const avgRating = averageReviewRating(reviews);

    node.innerHTML = `
        <div class="review-overview-card">
            <span>Reviews</span>
            <strong>${numberLabel(reviews.length)}</strong>
        </div>
        <div class="review-overview-card">
            <span>Customers</span>
            <strong>${numberLabel(customerKeys.size)}</strong>
        </div>
        <div class="review-overview-card">
            <span>Average Rating</span>
            <strong>${avgRating ? avgRating.toFixed(1) : "0.0"}</strong>
        </div>
    `;
}

function renderReviewTable() {
    const node = document.querySelector("#dashboardReviewTable");
    if (!node) return;
    const reviews = state.reviews || [];
    if (!reviews.length) {
        node.innerHTML = `<div class="empty">មិនទាន់មាន Review ពីអតិថិជននៅឡើយទេ។</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>មុខម្ហូប</th>
                    <th>អតិថិជន</th>
                    <th>Rating</th>
                    <th>មតិយោបល់</th>
                    <th>History & Location</th>
                    <th>កាលបរិច្ឆេទ</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${reviews.map((review, index) => {
                    const user = {
                        id: review.user_id || "",
                        name: customerNameFromReview(review),
                        email: customerEmailFromReview(review),
                        phone: customerPhoneFromReview(review),
                    };
                    const matchedOrders = customerOrdersForReview(user, review);
                    const orderCount = Number(review.customer_order_count || matchedOrders.length || 0);
                    const lastOrder = matchedOrders[0] || {};
                    const location = review.customer_address || lastOrder.address || "";
                    const mapUrl = safeLink(reviewMapUrl(review) || orderMapUrl(lastOrder));
                    const contact = customerContactFromReview(review);
                    return `
                        <tr>
                            <td><strong>${escapeHtml(review.food_name || "-")}</strong></td>
                            <td>
                                <strong class="review-customer-name">${escapeHtml(customerNameFromReview(review))}</strong>
                                <span class="review-table-meta">${escapeHtml(contact || "No contact")}</span>
                            </td>
                            <td>
                                ${starsHtml(review.rating)}
                                <span class="review-table-meta">${clampRating(review.rating)}/5</span>
                            </td>
                            <td class="review-comment-cell">${escapeHtml(review.comment || "-")}</td>
                            <td>
                                <strong>${numberLabel(orderCount)} orders</strong>
                                <span class="review-table-meta">${escapeHtml(location || "No saved location")}</span>
                                ${mapUrl ? `<a class="review-map-link" href="${mapUrl}" target="_blank" rel="noopener">Map</a>` : ""}
                            </td>
                            <td>${formatOrderDate(review.created_at)}</td>
                            <td>
                                <button class="ghost-btn review-detail-btn" type="button" data-review-index="${index}" aria-label="View customer details">
                                    <i class="fas fa-eye" aria-hidden="true"></i>
                                    <span>មើល</span>
                                </button>
                            </td>
                        </tr>
                    `;
                }).join("")}
            </tbody>
        </table>
    `;
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------
function renderNotificationTable() {
    const node = document.querySelector("#dashboardNotificationTable");
    if (!node) return;
    const events = typeof dashboardNotificationEvents === "function"
        ? dashboardNotificationEvents(80)
        : (state.notifications || []).map((notif) => ({
            title: notif.title || "Notification",
            message: notif.message || "",
            href: "#",
            created_at: notif.created_at,
            is_unseen: !notif.is_read,
        }));
    if (!events.length) { node.innerHTML = `<div class="empty">No notifications yet.</div>`; return; }
    node.innerHTML = `
        <table>
            <thead><tr><th>Title</th><th>Message</th><th>Status</th><th>Date</th><th>Open</th></tr></thead>
            <tbody>
                ${events.map((event) => `
                    <tr>
                        <td><strong>${escapeHtml(event.title)}</strong></td>
                        <td>${escapeHtml(event.message || "-")}</td>
                        <td><span class="badge ${event.is_unseen ? "pending" : "completed"}">${event.is_unseen ? "New" : "Seen"}</span></td>
                        <td>${formatOrderDate(event.created_at)}</td>
                        <td><a class="ghost-btn" href="${event.href || "#"}">Open</a></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------
function renderExpenseTable() {
    const node = document.querySelector("#dashboardExpenseTable");
    if (!node) return;
    if (!state.expenses.length) { node.innerHTML = `<div class="empty">No expenses yet.</div>`; return; }
    node.innerHTML = `
        <table>
            <thead><tr><th>Title</th><th>Category</th><th>Amount</th><th>Restaurant</th><th>Date</th><th>Action</th></tr></thead>
            <tbody>
                ${state.expenses.map((expense) => `
                    <tr>
                        <td><strong>${expense.title}</strong><br><span>${expense.note || ""}</span></td>
                        <td>${expense.category}</td>
                        <td>${money(expense.amount)}</td>
                        <td>${expense.restaurant_name || "-"}</td>
                        <td>${formatOrderDate(expense.expense_date)}</td>
                        <td><button class="ghost-btn" type="button" data-delete-expense="${expense.id}">Delete</button></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

async function createExpense(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
        await api("/expenses", { method: "POST", body: JSON.stringify({
            title: form.get("title"), category: form.get("category") || "General",
            amount: Number(form.get("amount")), note: form.get("note"),
        }) });
        event.currentTarget.reset();
        await loadDashboardData(); renderExpenseTable(); toast("Expense saved");
    } catch (error) { toast(error.message); }
}

async function deleteExpense(expenseId) {
    try {
        await api(`/expenses/${expenseId}`, { method: "DELETE" });
        await loadDashboardData(); renderExpenseTable(); toast("Expense deleted");
    } catch (error) { toast(error.message); }
}

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
function reportPeriodLabel() {
    return state.reportPeriod === "yearly" ? "Year" : state.reportPeriod === "monthly" ? "Month" : "Date";
}

function currentReportPeriodKey() {
    const now = new Date();
    const year = String(now.getFullYear());
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    if (state.reportPeriod === "yearly") return year;
    if (state.reportPeriod === "monthly") return `${year}-${month}`;
    return `${year}-${month}-${day}`;
}

function currentReportPeriodSummary() {
    const period = currentReportPeriodKey();
    const row = (state.sales || []).find((item) => String(item.period || item.day || "") === period);
    return {
        period,
        orders: Number(row?.orders || 0),
        revenue: Number(row?.revenue || 0),
        pendingOrders: Number(row?.pending_orders || 0),
        paidOrders: Number(row?.paid_orders || 0),
    };
}

function reportCurrentPeriodLabels() {
    if (state.reportPeriod === "yearly") return { revenue: "ចំណូលឆ្នាំនេះ", orders: "Order ឆ្នាំនេះ" };
    if (state.reportPeriod === "monthly") return { revenue: "ចំណូលខែនេះ", orders: "Order ខែនេះ" };
    return { revenue: "ចំណូលថ្ងៃនេះ", orders: "Order ថ្ងៃនេះ" };
}

function animateReportCounter(node, target, formatter, duration = 650) {
    if (!node) return;
    const end = Number(target || 0);
    if (!Number.isFinite(end) || end === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        node.textContent = formatter(end);
        return;
    }
    const startedAt = performance.now();
    const frame = (now) => {
        const progress = Math.min((now - startedAt) / duration, 1);
        const eased = 1 - Math.pow(1 - progress, 3);
        node.textContent = formatter(end * eased);
        if (progress < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
}

function updateReportDownloadLinks() {
    const period = encodeURIComponent(state.reportPeriod || "daily");
    const csvLink = document.querySelector("#downloadSalesCsv");
    const excelLink = document.querySelector("#exportSalesExcel");
    bindAuthorizedDownload(csvLink, `/reports/sales/export/csv?period=${period}`, `sales-report-${state.reportPeriod || "daily"}.csv`);
    bindAuthorizedDownload(excelLink, `/reports/sales/export/excel?period=${period}`, `joined-sales-report-${state.reportPeriod || "daily"}.xlsx`);
}

function percentLabel(value) {
    return `${Number(value || 0).toFixed(1).replace(".0", "")}%`;
}

function reportTopFood(overview = state.reportOverview || {}) {
    return overview.best_selling?.top_food || {};
}

function renderReportOverviewCards() {
    const node = document.querySelector("#reportOverviewCards");
    if (!node) return;
    const overview = state.reportOverview || {};
    const current = currentReportPeriodSummary();
    const labels = reportCurrentPeriodLabels();
    const reviews = overview.reviews || {};
    const delivery = overview.delivery || {};
    const topFood = reportTopFood(overview);

    node.innerHTML = `
        <article class="report-kpi-card revenue">
            <i class="fas fa-sack-dollar" aria-hidden="true"></i>
            <span>${labels.revenue}</span>
            <strong data-report-revenue>${money(0)}</strong>
            <small>${escapeHtml(current.period)}</small>
        </article>
        <article class="report-kpi-card orders">
            <i class="fas fa-receipt" aria-hidden="true"></i>
            <span>${labels.orders}</span>
            <strong data-report-orders>${numberLabel(0)}</strong>
            <small>${numberLabel(current.pendingOrders)} pending · ${numberLabel(current.paidOrders)} paid</small>
        </article>
        <article class="report-kpi-card food">
            <i class="fas fa-burger" aria-hidden="true"></i>
            <span>ម្ហូបលក់ដាច់</span>
            <strong>${escapeHtml(topFood.food_name || "-")}</strong>
            <small>${numberLabel(topFood.total_qty || 0)} sold · ${money(topFood.total_revenue || 0)}</small>
        </article>
        <article class="report-kpi-card rating">
            <i class="fas fa-star" aria-hidden="true"></i>
            <span>Review Rating</span>
            <strong>${Number(reviews.average_rating || 0).toFixed(1)}/5</strong>
            <small>${numberLabel(reviews.total_reviews)} reviews · ${numberLabel(reviews.today_reviews)} today</small>
        </article>
        <article class="report-kpi-card delivery">
            <i class="fas fa-truck-fast" aria-hidden="true"></i>
            <span>Delivery Performance</span>
            <strong>${percentLabel(delivery.completion_rate)}</strong>
            <small>${numberLabel(delivery.delivered_orders)} delivered · ${numberLabel(delivery.active_orders)} active</small>
        </article>
    `;
    animateReportCounter(node.querySelector("[data-report-revenue]"), current.revenue, (value) => money(value));
    animateReportCounter(node.querySelector("[data-report-orders]"), current.orders, (value) => numberLabel(Math.round(value)));
}

function renderReportReviewInsight() {
    const node = document.querySelector("#reportReviewInsight");
    if (!node) return;
    const reviews = state.reportOverview?.reviews || {};
    const byType = reviews.by_type || {};
    const avg = Number(reviews.average_rating || 0);
    node.innerHTML = `
        <div class="report-insight-hero">
            <div>
                <span>Average Rating</span>
                <strong>${avg.toFixed(1)}/5</strong>
                <div>${starsHtml(Math.round(avg))}</div>
            </div>
            <i class="fas fa-star-half-alt" aria-hidden="true"></i>
        </div>
        <div class="report-mini-grid">
            <div><span>Food</span><strong>${numberLabel(byType.food || 0)}</strong></div>
            <div><span>Restaurant</span><strong>${numberLabel(byType.restaurant || 0)}</strong></div>
            <div><span>Delivery</span><strong>${numberLabel(byType.delivery || 0)}</strong></div>
            <div><span>Feedback / Complaint</span><strong>${numberLabel(reviews.feedback_complaints || 0)}</strong></div>
        </div>
    `;
}

function renderReportDeliveryPerformance() {
    const node = document.querySelector("#reportDeliveryPerformance");
    if (!node) return;
    const delivery = state.reportOverview?.delivery || {};
    node.innerHTML = `
        <div class="report-insight-hero delivery">
            <div>
                <span>Completion Rate</span>
                <strong>${percentLabel(delivery.completion_rate)}</strong>
                <small>Avg ${Number(delivery.average_minutes || 0).toFixed(1).replace(".0", "")} min</small>
            </div>
            <i class="fas fa-motorcycle" aria-hidden="true"></i>
        </div>
        <div class="report-mini-grid">
            <div><span>Delivered</span><strong>${numberLabel(delivery.delivered_orders || 0)}</strong></div>
            <div><span>Completed Today</span><strong>${numberLabel(delivery.completed_today || 0)}</strong></div>
            <div><span>Assigned</span><strong>${numberLabel(delivery.assigned_orders || 0)}</strong></div>
            <div><span>Available</span><strong>${numberLabel(delivery.available_orders || 0)}</strong></div>
        </div>
    `;
}

function renderReportInsights() {
    renderReportOverviewCards();
    renderReportReviewInsight();
    renderReportDeliveryPerformance();
}

function renderSalesReportSummary() {
    const node = document.querySelector("#salesReportSummary");
    if (!node) return;

    const totals = (state.sales || []).reduce((summary, row) => {
        summary.orders += Number(row.orders || 0);
        summary.items += Number(row.items || 0);
        summary.revenue += Number(row.revenue || 0);
        summary.discount += Number(row.discount || 0);
        return summary;
    }, { orders: 0, items: 0, revenue: 0, discount: 0 });
    const averageOrder = totals.orders ? totals.revenue / totals.orders : 0;

    node.innerHTML = `
        <div class="report-summary-card">
            <span>Total Orders</span>
            <strong>${numberLabel(totals.orders)}</strong>
        </div>
        <div class="report-summary-card">
            <span>Items Sold</span>
            <strong>${numberLabel(totals.items)}</strong>
        </div>
        <div class="report-summary-card">
            <span>Total Revenue</span>
            <strong>${money(totals.revenue)}</strong>
        </div>
        <div class="report-summary-card">
            <span>Average Order</span>
            <strong>${money(averageOrder)}</strong>
        </div>
    `;
}

function renderSalesReport() {
    const node = document.querySelector("#salesReportTable");
    if (!node) return;
    renderReportInsights();
    renderSalesReportSummary();
    updateReportDownloadLinks();
    if (!state.sales.length) { node.innerHTML = `<div class="empty">No sales report data yet.</div>`; return; }
    const periodLabel = reportPeriodLabel();
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>${periodLabel}</th>
                    <th>Orders</th>
                    <th>Items</th>
                    <th>Subtotal</th>
                    <th>Discount</th>
                    <th>Delivery Fee</th>
                    <th>Revenue</th>
                    <th>Avg Order</th>
                    <th>Paid Orders</th>
                </tr>
            </thead>
            <tbody>
                ${state.sales.map((row) => `
                    <tr>
                        <td><strong>${escapeHtml(row.period || row.day || "-")}</strong></td>
                        <td>${numberLabel(row.orders)}</td>
                        <td>${numberLabel(row.items)}</td>
                        <td>${money(row.subtotal)}</td>
                        <td>${money(row.discount)}</td>
                        <td>${money(row.delivery_fee)}</td>
                        <td><strong>${money(row.revenue)}</strong></td>
                        <td>${money(row.average_order)}</td>
                        <td>${numberLabel(row.paid_orders)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderBestSellingTable() {
    const node = document.querySelector("#bestSellingTable");
    if (!node) return;
    if (!state.bestSelling.length) { node.innerHTML = `<div class="empty">No best-selling data yet.</div>`; return; }
    node.innerHTML = `
        <table>
            <thead><tr><th>Food</th><th>Qty Sold</th><th>Revenue</th><th>Orders</th></tr></thead>
            <tbody>
                ${state.bestSelling.map((item) => `
                    <tr>
                        <td><strong>${item.food_name}</strong><br><span>${item.category_name || "-"}</span></td>
                        <td>${numberLabel(item.total_qty)}</td>
                        <td>${money(item.total_revenue)}</td>
                        <td>${numberLabel(item.order_count)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderFinanceSummary() {
    const node = document.querySelector("#financeSummary");
    if (!node) return;
    if (!state.finance) { node.innerHTML = `<div class="empty">No finance data yet.</div>`; return; }
    const f = state.finance;
    const profitClass = f.net_profit >= 0 ? "finance-positive" : "finance-negative";
    node.innerHTML = `
        <div class="finance-summary-grid">
            <div class="finance-stat-card revenue"><span>Total Revenue</span><strong>${money(f.total_revenue)}</strong></div>
            <div class="finance-stat-card expense"><span>Total Expenses</span><strong>${money(f.total_expenses)}</strong></div>
            <div class="finance-stat-card ${profitClass}"><span>Net Profit</span><strong>${money(f.net_profit)}</strong></div>
        </div>
        <div class="finance-expense-breakdown">
            <h4>Expense by Category</h4>
            ${f.expense_by_category.length ? `
                <ul class="finance-expense-list">
                    ${f.expense_by_category.map((cat) => `<li><span>${cat.category}</span><strong>${money(cat.total)}</strong></li>`).join("")}
                </ul>
            ` : `<div class="empty">No expense categories.</div>`}
        </div>
    `;
}

function financeTransactionStatusLabel(status) {
    const labels = {
        Pending: "កំពុងរង់ចាំ",
        Processing: "កំពុងដំណើរការ",
        Completed: "បានបង់រួច",
        Paid: "បានបង់រួច",
        Received: "បានទទួល",
        Rejected: "បានបដិសេធ",
    };
    return labels[status] || status || "-";
}

function renderTodayFinanceTracking() {
    const summaryNode = document.querySelector("#todayFinanceSummary");
    const tableNode = document.querySelector("#todayFinanceTable");
    if (!summaryNode || !tableNode) return;
    const finance = state.finance || {};
    const today = finance.period || finance.today || {};
    const transactions = finance.period_transactions || finance.today_transactions || [];
    const topFood = today.top_food || {};
    const periodLabels = { today: "ថ្ងៃនេះ", week: "អាទិត្យនេះ", month: "ខែនេះ", year: "ឆ្នាំនេះ" };
    const periodLabel = periodLabels[today.key || state.financeTrackingPeriod] || "ថ្ងៃនេះ";
    const dateNode = document.querySelector("#todayFinanceDate");
    if (dateNode) dateNode.textContent = today.start_date === today.end_date ? today.start_date : `${today.start_date} — ${today.end_date}`;
    const titleNode = document.querySelector("#financeTrackingTitle");
    if (titleNode) titleNode.innerHTML = `<i class="fas fa-calendar-day"></i> ទិន្នន័យហិរញ្ញវត្ថុ${periodLabel}`;

    summaryNode.innerHTML = `
        <div class="report-summary-card">
            <span>ចំណូលលក់${periodLabel}</span>
            <strong class="finance-positive">${money(today.revenue)}</strong>
            <small>${numberLabel(today.orders)} orders</small>
        </div>
        <div class="report-summary-card">
            <span>ចំណាយ${periodLabel}</span>
            <strong class="finance-negative">${money(today.total_expenses)}</strong>
            <small>ទូទៅ ${money(today.operating_expenses)} · អ្នកដឹក ${money(today.driver_cashouts)}</small>
        </div>
        <div class="report-summary-card">
            <span>ចំណូលសុទ្ធ${periodLabel}</span>
            <strong class="${Number(today.net_income || 0) >= 0 ? "finance-positive" : "finance-negative"}">${money(today.net_income)}</strong>
            <small>ចំណូល ដក ចំណាយដែលបានបង់</small>
        </div>
        <div class="report-summary-card">
            <span>ម្ហូបលក់ដាច់${periodLabel}</span>
            <strong>${escapeHtml(topFood.food_name || "-")}</strong>
            <small>${numberLabel(topFood.quantity)} ចាន · ${money(topFood.revenue)}</small>
        </div>
    `;

    if (!transactions.length) {
        tableNode.innerHTML = `<div class="empty">មិនទាន់មានប្រតិបត្តិការចំណូល ឬចំណាយ${periodLabel}ទេ។</div>`;
        return;
    }
    tableNode.innerHTML = `
        <table>
            <thead><tr><th>កាលបរិច្ឆេទ</th><th>ប្រភេទ</th><th>ព័ត៌មាន</th><th>ស្ថានភាព</th><th>ចំនួនទឹកប្រាក់</th></tr></thead>
            <tbody>
                ${transactions.map((row) => {
                    const isIncome = row.type === "Income";
                    const isCompleted = ["Completed", "Paid", "Received"].includes(row.status);
                    return `
                        <tr>
                            <td>${escapeHtml(formatOrderDate(row.occurred_at))}</td>
                            <td><strong>${isIncome ? "ចំណូល" : row.type === "Driver Cashout" ? "ដកលុយអ្នកដឹក" : "ចំណាយ"}</strong></td>
                            <td>${escapeHtml(row.description || "-")}</td>
                            <td><span class="badge ${isCompleted ? "completed" : String(row.status || "pending").toLowerCase()}">${escapeHtml(financeTransactionStatusLabel(row.status))}</span></td>
                            <td><strong class="${isIncome ? "finance-positive" : "finance-negative"}">${isIncome ? "+" : "-"}${money(row.amount)}</strong></td>
                        </tr>
                    `;
                }).join("")}
            </tbody>
        </table>
    `;
}

async function loadFinanceTrackingPeriod(period) {
    state.financeTrackingPeriod = period || "today";
    document.querySelectorAll("[data-finance-period]").forEach((button) => {
        button.classList.toggle("active", button.dataset.financePeriod === state.financeTrackingPeriod);
        button.disabled = true;
    });
    try {
        const response = await api(`/reports/finance?period=${encodeURIComponent(state.financeTrackingPeriod)}`);
        state.finance = response.finance || null;
        renderTodayFinanceTracking();
        renderFinanceSummary();
    } catch (error) {
        toast(error.message);
    } finally {
        document.querySelectorAll("[data-finance-period]").forEach((button) => { button.disabled = false; });
    }
}

// ---------------------------------------------------------------------------
// Init — auto-detect which module page we're on
// ---------------------------------------------------------------------------
async function initModulePage() {
    if (!checkAccess()) return;

    // Wire events that exist on the current page
    document.querySelector("#dashboardCouponForm")?.addEventListener("submit", saveCoupon);
    document.querySelector("#couponResetBtn")?.addEventListener("click", resetCouponForm);
    document.querySelector("#dashboardCouponTable")?.addEventListener("click", (event) => {
        const toggleButton = event.target.closest("button[data-toggle-coupon]");
        const editButton = event.target.closest("button[data-edit-coupon]");
        const deleteButton = event.target.closest("button[data-delete-coupon]");
        if (toggleButton) toggleCoupon(toggleButton.dataset.toggleCoupon);
        if (editButton) editCoupon(editButton.dataset.editCoupon);
        if (deleteButton) deleteCoupon(deleteButton.dataset.deleteCoupon);
    });
    document.querySelector("#dashboardExpenseForm")?.addEventListener("submit", createExpense);
    document.querySelector("#dashboardExpenseTable")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-delete-expense]");
        if (button) deleteExpense(button.dataset.deleteExpense);
    });
    document.querySelector("#dashboardReviewTable")?.addEventListener("click", async (event) => {
        const button = event.target.closest("[data-review-index]");
        if (!button) return;
        event.preventDefault();
        const review = (state.reviews || [])[Number(button.dataset.reviewIndex)];
        if (review) openReviewCustomerDetail(review);
    });
    document.querySelector(".report-period-tabs")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-period]");
        if (!button) return;
        state.reportPeriod = button.dataset.period;
        document.querySelectorAll(".report-period-tabs button").forEach((btn) => {
            btn.classList.toggle("active", btn === button);
        });
        loadDashboardData().then(() => { renderSalesReport(); renderBestSellingTable(); renderFinanceSummary(); renderTodayFinanceTracking(); });
    });
    document.querySelector("[data-finance-period-tabs]")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-finance-period]");
        if (button) loadFinanceTrackingPeriod(button.dataset.financePeriod);
    });

    try {
        await loadDashboardData();
        renderCouponAccessState();
        prefillCouponFormFromQuery();
        renderCouponTable();
        renderReviewOverviewCards();
        renderReviewTable();
        renderReviewsAnalysis();
        renderNotificationTable();
        renderExpenseTable();
        renderSalesReport();
        renderBestSellingTable();
        renderFinanceSummary();
        renderTodayFinanceTracking();
    } catch (error) {
        toast(error.message);
    }
}

initModulePage();

async function openReviewCustomerDetail(review) {
    let user = {
        id: review.user_id || "",
        name: customerNameFromReview(review),
        email: customerEmailFromReview(review),
        phone: customerPhoneFromReview(review),
        status: review.user_status || "",
    };

    if (review.user_id) {
        try {
            const data = await api("/users/" + encodeURIComponent(review.user_id));
            user = { ...user, ...(data.user || {}) };
        } catch (error) {
            console.warn("Customer lookup failed", error);
        }
    }

    const userOrders = customerOrdersForReview(user, review);
    const userReviews = customerReviewsForReview(user, review);
    showReviewCustomerModal(user, userOrders, userReviews, review);
}

function customerAvatarInitial(user, review) {
    const name = user.name || customerNameFromReview(review) || "C";
    return escapeHtml(name).charAt(0).toUpperCase() || "C";
}

function orderItemsSummary(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    if (!items.length) return "";
    const label = items.slice(0, 3).map((item) => {
        const qty = Number(item.qty || 1);
        return `${escapeHtml(item.food_name || item.name || "Item")} x${qty}`;
    }).join(", ");
    return items.length > 3 ? `${label} +${items.length - 3}` : label;
}

function locationPanelHtml(orders, review) {
    const locationOrder = orders.find((order) => order.address || orderMapUrl(order)) || {};
    const address = review.customer_address || locationOrder.address || "";
    const mapUrl = safeLink(reviewMapUrl(review) || orderMapUrl(locationOrder));
    const lat = review.delivery_latitude ?? locationOrder.delivery_latitude;
    const lng = review.delivery_longitude ?? locationOrder.delivery_longitude;
    const coordinate = lat !== undefined && lat !== null && lng !== undefined && lng !== null
        ? `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`
        : "";

    return `
        <div class="customer-detail-info-row">
            <span>Address</span>
            <strong>${escapeHtml(address || "-")}</strong>
        </div>
        <div class="customer-detail-info-row">
            <span>GPS</span>
            <strong>${escapeHtml(coordinate || "-")}</strong>
        </div>
        ${mapUrl ? `<a class="customer-detail-map" href="${mapUrl}" target="_blank" rel="noopener"><i class="fas fa-map-location-dot" aria-hidden="true"></i><span>Open Map</span></a>` : ""}
    `;
}

function orderHistoryHtml(orders) {
    if (!orders.length) {
        return `<div class="customer-detail-empty">មិនទាន់មានប្រវត្តិការកុម្ម៉ង់ទេ។</div>`;
    }

    return orders.map((order) => {
        const mapUrl = safeLink(orderMapUrl(order));
        const items = orderItemsSummary(order);
        return `
            <article class="customer-detail-list-item">
                <div>
                    <strong>${escapeHtml(order.order_code || order.id || "-")}</strong>
                    <span>${formatOrderDate(order.created_at)} · ${escapeHtml(order.order_type || "Order")}</span>
                    ${items ? `<small>${items}</small>` : ""}
                    ${order.address ? `<small>${escapeHtml(order.address)}</small>` : ""}
                </div>
                <div class="customer-detail-list-side">
                    <b>${money(order.total)}</b>
                    <span class="badge ${statusClass(order.status)}">${escapeHtml(reviewStatusLabel(order.status))}</span>
                    ${mapUrl ? `<a href="${mapUrl}" target="_blank" rel="noopener">Map</a>` : ""}
                </div>
            </article>
        `;
    }).join("");
}

function customerReviewsHtml(reviews) {
    if (!reviews.length) {
        return `<div class="customer-detail-empty">មិនទាន់មាន rating ពីអតិថិជននេះទេ។</div>`;
    }

    return reviews.map((review) => `
        <article class="customer-detail-list-item">
            <div>
                <strong>${escapeHtml(review.food_name || "-")}</strong>
                <span>${formatOrderDate(review.created_at)}</span>
                <small>${escapeHtml(review.comment || "-")}</small>
            </div>
            <div class="customer-detail-list-side">
                ${starsHtml(review.rating)}
                <b>${clampRating(review.rating)}/5</b>
            </div>
        </article>
    `).join("");
}

function showReviewCustomerModal(user, orders, reviews, sourceReview) {
    document.querySelector(".customer-detail-overlay")?.remove();

    const customerName = user.name || customerNameFromReview(sourceReview);
    const customerEmail = user.email || customerEmailFromReview(sourceReview);
    const customerPhone = user.phone || customerPhoneFromReview(sourceReview);
    const totalSpent = orders.length
        ? orders.reduce((sum, order) => sum + Number(order.total || 0), 0)
        : Number(sourceReview.customer_total_spent || 0);
    const orderCount = orders.length || Number(sourceReview.customer_order_count || 0);
    const averageRating = averageReviewRating(reviews.length ? reviews : [sourceReview]);

    const modal = document.createElement("div");
    modal.className = "customer-detail-overlay";
    modal.innerHTML = `
        <section class="customer-detail-modal" role="dialog" aria-modal="true" aria-labelledby="customerDetailTitle">
            <header class="customer-detail-header">
                <div class="customer-detail-avatar">${customerAvatarInitial(user, sourceReview)}</div>
                <div>
                    <span class="customer-detail-kicker">Customer Profile</span>
                    <h2 id="customerDetailTitle">${escapeHtml(customerName || "អតិថិជន")}</h2>
                    <p>${escapeHtml(customerEmail || customerPhone || "No contact")}</p>
                </div>
                <button class="customer-detail-close" type="button" aria-label="Close customer detail">
                    <i class="fas fa-xmark" aria-hidden="true"></i>
                </button>
            </header>

            <div class="customer-detail-stats">
                <div><span>Orders</span><strong>${numberLabel(orderCount)}</strong></div>
                <div><span>Total Spent</span><strong>${money(totalSpent)}</strong></div>
                <div><span>Avg Rating</span><strong>${averageRating ? averageRating.toFixed(1) : "0.0"}</strong></div>
            </div>

            <div class="customer-detail-grid">
                <section class="customer-detail-panel">
                    <h3>ព័ត៌មានអតិថិជន</h3>
                    <div class="customer-detail-info-row"><span>Name</span><strong>${escapeHtml(customerName || "-")}</strong></div>
                    <div class="customer-detail-info-row"><span>Email</span><strong>${escapeHtml(customerEmail || "-")}</strong></div>
                    <div class="customer-detail-info-row"><span>Phone</span><strong>${escapeHtml(customerPhone || "-")}</strong></div>
                    <div class="customer-detail-info-row"><span>Status</span><strong>${escapeHtml(user.status || sourceReview.user_status || "-")}</strong></div>
                </section>
                <section class="customer-detail-panel">
                    <h3>ទីតាំង</h3>
                    ${locationPanelHtml(orders, sourceReview)}
                </section>
            </div>

            <section class="customer-detail-panel">
                <div class="customer-detail-panel-head">
                    <h3>Order History</h3>
                    <span>${numberLabel(orderCount)} orders</span>
                </div>
                <div class="customer-detail-list">${orderHistoryHtml(orders)}</div>
            </section>

            <section class="customer-detail-panel">
                <div class="customer-detail-panel-head">
                    <h3>Ratings</h3>
                    <span>${numberLabel(reviews.length || 1)} reviews</span>
                </div>
                <div class="customer-detail-list">${customerReviewsHtml(reviews.length ? reviews : [sourceReview])}</div>
            </section>
        </section>
    `;

    const closeOnEscape = (event) => {
        if (event.key === "Escape") close();
    };
    const close = () => {
        modal.remove();
        document.removeEventListener("keydown", closeOnEscape);
    };
    modal.querySelector(".customer-detail-close")?.addEventListener("click", close);
    modal.addEventListener("click", (event) => {
        if (event.target === modal) close();
    });
    document.addEventListener("keydown", closeOnEscape);

    document.body.appendChild(modal);
}

function renderReviewsAnalysis() {
    const bestSellingNode = document.querySelector("#bestSellingReviewSectionTable");
    const popularNode = document.querySelector("#popularFoodsReviewSectionTable");
    
    if (bestSellingNode) {
        const best = state.bestSelling || [];
        if (!best.length) {
            bestSellingNode.innerHTML = `<div class="empty">មិនមានទិន្នន័យលក់ដាច់ទេ</div>`;
        } else {
            bestSellingNode.innerHTML = `
                <table>
                    <thead><tr><th>ឈ្មោះមុខម្ហូប</th><th>ចំនួនលក់</th><th>ចំណូលសរុប</th></tr></thead>
                    <tbody>
                        ${best.slice(0, 5).map(item => `
                            <tr>
                                <td><strong>${escapeHtml(item.food_name)}</strong><br><span style="font-size:12px; color:#888;">${escapeHtml(item.category_name || "ម្ហូប")}</span></td>
                                <td>${numberLabel(item.total_qty)} ដង</td>
                                <td>${money(item.total_revenue)}</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            `;
        }
    }
    
    if (popularNode) {
        const popular = [...state.foods]
            .filter(f => f.status === "Active" || f.status === "active" || !f.status)
            .sort((a, b) => {
                const scoreA = Number(a.rating || 5) * Number(a.review_count || 0);
                const scoreB = Number(b.rating || 5) * Number(b.review_count || 0);
                if (scoreB !== scoreA) return scoreB - scoreA;
                return Number(b.rating || 5) - Number(a.rating || 5);
            })
            .slice(0, 5);
            
        if (!popular.length) {
            popularNode.innerHTML = `<div class="empty">មិនមានទិន្នន័យមុខម្ហូបពេញនិយមទេ</div>`;
        } else {
            popularNode.innerHTML = `
                <table>
                    <thead><tr><th>ឈ្មោះមុខម្ហូប</th><th>ពិន្ទុ Rating</th><th>ការផ្ដល់មតិ</th></tr></thead>
                    <tbody>
                        ${popular.map(item => `
                            <tr>
                                <td><strong>${escapeHtml(item.name)}</strong><br><span style="font-size:12px; color:#888;">${escapeHtml(item.category_name || "ម្ហូប")}</span></td>
                                <td><span class="badge" style="background:#10b981; color:#fff;">${Number(item.rating || 5).toFixed(1)} ★</span></td>
                                <td>${numberLabel(item.review_count || 0)} មតិយោបល់</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            `;
        }
    }
}
