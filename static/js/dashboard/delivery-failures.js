(function () {
const API = "/api";

function currentUser() {
    try {
        return JSON.parse(localStorage.getItem("of_user") || "null");
    } catch (error) {
        return null;
    }
}

function normalizeRole(role) {
    return String(role || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function requireAdmin() {
    const user = currentUser();
    if (!user) {
        window.location.href = "/login";
        return false;
    }
    if (normalizeRole(user.role_name) !== "admin") {
        window.location.href = "/dashboard";
        return false;
    }
    return true;
}

async function api(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
        headers: { "Content-Type": "application/json", ...(options.headers || {}) },
        ...options,
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : {};
    if (!response.ok || data.success === false) {
        throw new Error(data.error || data.detail || "Request failed");
    }
    return data;
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function formatDateTime(value) {
    if (!value) return "-";
    const date = new Date(String(value).replace(" ", "T"));
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return date.toLocaleString([], {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

function waitLabel(seconds) {
    const value = Math.max(Number(seconds || 0), 0);
    const mins = Math.floor(value / 60);
    const secs = Math.floor(value % 60);
    return `${mins}m ${secs}s`;
}

function contactLogsHtml(order) {
    const logs = Array.isArray(order.delivery_contact_logs) ? order.delivery_contact_logs : [];
    if (!logs.length) return "<span>-</span>";
    return `
        <ul class="failure-log-list">
            ${logs.slice(-4).map((log) => `
                <li>${escapeHtml(log.action || "-")} · ${formatDateTime(log.created_at)}${log.note ? ` · ${escapeHtml(log.note)}` : ""}</li>
            `).join("")}
        </ul>
    `;
}

function failureStatusLabel(order) {
    return order.delivery_failure_admin_status || "Review required";
}

function actionButton(order, action, label, danger = false) {
    return `<button class="role-status-btn ${danger ? "danger" : "secondary"}" type="button" data-failure-action="${escapeHtml(action)}" data-order-id="${escapeHtml(order.id || order._id || "")}">${escapeHtml(label)}</button>`;
}

function renderSummary(orders) {
    const node = document.querySelector("#deliveryFailureSummary");
    if (!node) return;
    const total = orders.length;
    const codBlocked = orders.filter((order) => Number(order.customer_failed_delivery_count || 0) >= 3).length;
    const calls = orders.reduce((sum, order) => sum + Number(order.driver_call_count || 0), 0);
    const chats = orders.reduce((sum, order) => sum + Number(order.driver_chat_count || 0), 0);
    node.innerHTML = `
        <article class="failure-summary-card"><span>Total Failed Deliveries</span><strong>${total}</strong></article>
        <article class="failure-summary-card"><span>COD Restricted Customers</span><strong>${codBlocked}</strong></article>
        <article class="failure-summary-card"><span>Contact Attempts</span><strong>${calls + chats}</strong></article>
    `;
}

function renderTable(orders) {
    const node = document.querySelector("#deliveryFailureTable");
    if (!node) return;
    if (!orders.length) {
        node.innerHTML = `<div class="role-empty">No delivery failures recorded.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Order ID</th>
                    <th>Customer</th>
                    <th>Restaurant</th>
                    <th>Driver</th>
                    <th>Reason</th>
                    <th>Arrival / Wait</th>
                    <th>Phone / Chat</th>
                    <th>Chat Logs</th>
                    <th>Failed Count</th>
                    <th>Admin Action</th>
                </tr>
            </thead>
            <tbody>
                ${orders.map((order) => `
                    <tr>
                        <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${formatDateTime(order.delivery_failed_at)}</span></td>
                        <td>${escapeHtml(order.customer_name || "-")}<br><span>${escapeHtml(order.customer_phone || order.phone || "")}</span></td>
                        <td>${escapeHtml(order.restaurant_name || "storfoode Restaurant")}</td>
                        <td>${escapeHtml(order.driver_name || order.driver_email || order.driver_id || "-")}</td>
                        <td>
                            <strong>${escapeHtml(order.delivery_failed_reason || "-")}</strong><br>
                            <span>${escapeHtml(order.delivery_failed_note || "")}</span>
                            ${order.delivery_photo_url ? `<br><a class="role-status-btn secondary" href="${escapeHtml(order.delivery_photo_url)}" target="_blank" rel="noopener">Evidence</a>` : ""}
                        </td>
                        <td>${formatDateTime(order.arrival_time)}<br><span>${waitLabel(order.waiting_duration_seconds)}</span></td>
                        <td>${Number(order.driver_call_count || 0)} calls<br>${Number(order.driver_chat_count || 0)} chats</td>
                        <td>${contactLogsHtml(order)}</td>
                        <td><span class="role-badge cancelled">${Number(order.customer_failed_delivery_count || 0)}</span></td>
                        <td>
                            <div class="failure-action-note">
                                <strong>${escapeHtml(failureStatusLabel(order))}</strong>
                                <span>${escapeHtml(order.delivery_failure_admin_note || "COD auto-disabled when failed count reaches 3.")}</span>
                                <div class="failure-action-buttons">
                                    ${actionButton(order, "reviewed", "Reviewed")}
                                    ${actionButton(order, "refund", "Refund")}
                                    ${actionButton(order, "no_refund", "No Refund", true)}
                                    ${actionButton(order, "reset_failed_count", "Reset Count")}
                                    ${actionButton(order, "enable_cod", "Enable COD")}
                                </div>
                                <a class="role-status-btn secondary" href="/dashboard/orders">Open Orders</a>
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

async function loadDeliveryFailures() {
    const data = await api("/orders/delivery-failures");
    const orders = data.orders || [];
    renderSummary(orders);
    renderTable(orders);
}

async function handleFailureAction(button) {
    const orderId = button.dataset.orderId || "";
    const action = button.dataset.failureAction || "";
    if (!orderId || !action) return;
    const note = window.prompt("Admin note", "") || "";
    button.disabled = true;
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/delivery-failure-action`, {
            method: "PATCH",
            body: JSON.stringify({ action, note }),
        });
        await loadDeliveryFailures();
    } catch (error) {
        window.alert(error.message || "Could not save admin action");
        button.disabled = false;
    }
}

document.addEventListener("DOMContentLoaded", async () => {
    if (!requireAdmin()) return;
    window.setupDashboardChrome?.();
    window.initSidebar?.();
    document.getElementById("roleLogout")?.addEventListener("click", (event) => {
        event.preventDefault();
        localStorage.removeItem("of_user");
        document.cookie = "token=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
        window.location.href = "/login";
    });
    try {
        await loadDeliveryFailures();
    } catch (error) {
        const node = document.querySelector("#deliveryFailureTable");
        if (node) node.innerHTML = `<div class="role-empty">${escapeHtml(error.message)}</div>`;
    }
    document.addEventListener("click", (event) => {
        const button = event.target.closest("[data-failure-action]");
        if (button) handleFailureAction(button);
    });
});
})();
