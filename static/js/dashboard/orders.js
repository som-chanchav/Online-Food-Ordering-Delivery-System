/**
 * Orders management module — list, filter, update status.
 */
const ordersState = {
    statusFilter: "",
};

const ORDER_STATUSES = ["Pending", "Confirmed", "Preparing", "Ready", "Out for Delivery", "Arrived", "Delivered", "Delivery Failed", "Cancelled"];

const STATUS_LABELS = {
    Pending: "រង់ចាំ",
    Confirmed: "បានបញ្ជាក់",
    Preparing: "កំពុងរៀបចំ",
    Ready: "រួចរាល់",
    "Out for Delivery": "កំពុងដឹក",
    Delivered: "បានដឹកជូន",
    Cancelled: "បានលុប",
    Paid: "បានបង់",
    Failed: "បរាជ័យ",
};

function statusLabel(status) {
    if (status === "Arrived") return "ដល់ទីតាំង";
    if (status === "Delivery Failed") return "ដឹកបរាជ័យ";
    return STATUS_LABELS[status] || status || "-";
}

function restaurantNextStatus(status) {
    return {
        Pending: "Preparing",
        Confirmed: "Preparing",
        Preparing: "Ready",
    }[status] || "";
}

function filteredOrders() {
    if (!ordersState.statusFilter) return state.orders;
    return state.orders.filter((order) => order.status === ordersState.statusFilter);
}

function renderOrderTable() {
    const node = document.querySelector("#dashboardOrderTable");
    const orders = filteredOrders();
    if (!orders.length) {
        node.innerHTML = `<div class="empty">រកមិនឃើញ Order តាម filter នេះទេ។</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>លេខ Order</th>
                    <th>អតិថិជន</th>
                    <th>សរុប</th>
                    <th>បង់ប្រាក់</th>
                    <th>ស្ថានភាព</th>
                    <th>បន្ទាប់</th>
                </tr>
            </thead>
            <tbody>
                ${orders.map((order) => {
                    let next = "";
                    let nextLabel = "";
                    const cancelRequested = false;
                    
                    if (order.status === "Pending" || order.status === "Confirmed") {
                        next = "Preparing";
                        nextLabel = "ចាប់ផ្តើមរៀបចំ";
                    } else if (order.status === "Preparing") {
                        next = "Ready";
                        nextLabel = "រួចរាល់";
                    } else if (order.status === "Ready" && String(order.order_type || "").toLowerCase() === "delivery") {
                        next = "Out for Delivery";
                        nextLabel = "បញ្ជូនអ្នកដឹក";
                    }

                    return `
                    <tr>
                        <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${escapeHtml(order.order_type || "-")}</span></td>
                        <td>${escapeHtml(order.customer_name || "-")}<br><span>${escapeHtml(order.phone || "")}</span></td>
                        <td>${money(order.total)}</td>
                        <td>${escapeHtml(order.payment_method || "Cash")}<br><span>${statusLabel(order.payment_status || "Pending")}</span></td>
                        <td>
                            <span class="badge ${statusClass(order.status)}">${statusLabel(order.status)}</span>
                            ${cancelRequested ? `<br><span class="badge cancelled">Cancel request</span>` : ""}
                        </td>
                        <td>
                            <div class="row-actions">
                                ${cancelRequested
                                    ? `<button class="status-btn secondary" type="button" data-direct-status="${escapeHtml(order.id)}" data-next-status="Cancelled">Approve Cancel</button>`
                                    : next
                                    ? `<button class="status-btn" type="button" data-direct-status="${escapeHtml(order.id)}" data-next-status="${next}">${nextLabel}</button>`
                                    : `<span class="muted-cell">-</span>`
                                }
                                <button class="ghost-btn" type="button" data-view-order="${escapeHtml(order.id)}">Details</button>
                            </div>
                        </td>
                    </tr>`;
                }).join("")}
            </tbody>
        </table>
    `;
}

async function updateOrderStatus(orderId, status) {
    try {
        await api(`/orders/${orderId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status }),
        });
        await refreshOrdersTable();
        toast(`បានប្ដូរ Order ទៅ ${statusLabel(status)}`);
    } catch (error) {
        toast(error.message);
    }
}

function formatAuditDate(value) {
    if (!value) return "-";
    const date = new Date(String(value).replace(" ", "T"));
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString("en-US", {
        month: "short",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
    });
}

function orderItemsHtml(order) {
    const items = order.items || [];
    if (!items.length) return `<div class="empty">No items recorded.</div>`;
    return `
        <table>
            <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Subtotal</th></tr></thead>
            <tbody>
                ${items.map((item) => `
                    <tr>
                        <td><strong>${escapeHtml(item.food_name || "Item")}</strong></td>
                        <td>${numberLabel(item.qty || 0)}</td>
                        <td>${money(item.price || item.base_price || 0)}</td>
                        <td>${money(item.subtotal || 0)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function orderAuditHtml(order) {
    const logs = order.audit_logs || [];
    if (!logs.length) return `<div class="empty">No activity history yet.</div>`;
    return `
        <div class="order-audit-list">
            ${logs.map((log) => `
                <article class="order-audit-item">
                    <div>
                        <strong>${escapeHtml(log.message || log.action || "Activity")}</strong>
                        <span>${escapeHtml(log.actor_role || "System")}${log.actor_name ? ` - ${escapeHtml(log.actor_name)}` : ""}</span>
                    </div>
                    <time>${formatAuditDate(log.created_at)}</time>
                </article>
            `).join("")}
        </div>
    `;
}

function renderOrderDetail(order) {
    return `
        <div class="order-detail-modal">
            <div class="section-head" style="margin-bottom:14px;">
                <div>
                    <h2>Order ${escapeHtml(order.order_code || order.id || "")}</h2>
                    <p class="section-note">${escapeHtml(order.customer_name || "Customer")} - ${escapeHtml(order.phone || order.customer_phone || "-")}</p>
                </div>
                <span class="badge ${statusClass(order.status)}">${statusLabel(order.status)}</span>
            </div>
            <div class="finance-summary-grid" style="margin-bottom:14px;">
                <article><span>Total</span><strong>${money(order.total)}</strong></article>
                <article><span>Payment</span><strong>${escapeHtml(order.payment_status || "Pending")}</strong></article>
                <article><span>Type</span><strong>${escapeHtml(order.order_type || "-")}</strong></article>
            </div>
            <section class="overview-panel" style="margin-bottom:14px;">
                <div class="overview-panel-head"><h2>Items</h2></div>
                ${orderItemsHtml(order)}
            </section>
            <section class="overview-panel">
                <div class="overview-panel-head"><h2>Activity History</h2></div>
                ${orderAuditHtml(order)}
            </section>
        </div>
    `;
}

async function openOrderDetail(orderId) {
    const modal = document.querySelector("#orderDetailModal");
    const content = document.querySelector("#orderDetailContent");
    if (!modal || !content) return;
    try {
        const data = await api(`/orders/${orderId}`, { cache: "no-store" });
        content.innerHTML = renderOrderDetail(data.order || {});
        modal.hidden = false;
    } catch (error) {
        toast(error.message);
    }
}

function closeOrderDetailModal() {
    const modal = document.querySelector("#orderDetailModal");
    if (modal) modal.hidden = true;
}

async function refreshOrdersTable({ notify = false, message = "" } = {}) {
    await loadDashboardData();
    renderOrderTable();
    if (notify) toast(message || "Order បាន update ថ្មី");
}

function wireOrdersEvents() {
    document.querySelector(".order-filter-tabs")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-status]");
        if (!button) return;
        ordersState.statusFilter = button.dataset.status || "";
        document.querySelectorAll(".order-filter-tabs button[data-status]").forEach((item) => {
            item.classList.toggle("active", item === button);
        });
        renderOrderTable();
    });
    document.querySelector("#dashboardOrderTable").addEventListener("click", (event) => {
        const viewButton = event.target.closest("button[data-view-order]");
        if (viewButton) {
            openOrderDetail(viewButton.dataset.viewOrder);
            return;
        }
        const button = event.target.closest("button[data-direct-status]");
        if (!button) return;
        updateOrderStatus(button.dataset.directStatus, button.dataset.nextStatus);
    });
    document.querySelector("#orderDetailModal")?.addEventListener("click", (event) => {
        if (event.target.matches("[data-close-modal]") || event.target.id === "orderDetailModal") {
            closeOrderDetailModal();
        }
    });
    document.querySelector("#refreshOrdersBtn")?.addEventListener("click", async () => {
        await refreshOrdersTable();
        toast("បាន Refresh Order");
    });
}

async function initOrders() {
    if (!checkAccess()) return;
    wireOrdersEvents();
    try {
        await refreshOrdersTable();
    } catch (error) {
        toast(error.message);
    }
}

window.addEventListener("dashboard:orders-changed", (event) => {
    refreshOrdersTable({
        notify: true,
        message: event.detail?.message || "មាន Order update ថ្មី",
    }).catch((error) => console.warn("Live order refresh failed:", error));
});

window.refreshOrdersTable = refreshOrdersTable;

initOrders();
