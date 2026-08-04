(function () {
const API = "/api";

let failureOrders = [];
let activeFilter = "all";
let searchQuery = "";

const FILTER_LABELS = {
    all: "All",
    active: "Need action",
    customer: "Customer issue",
    ops: "Ops issue",
    resolved: "Resolved",
};

const HANDLED_ADMIN_STATUSES = new Set([
    "reviewed",
    "refund",
    "refunded",
    "no refund",
    "enable cod",
    "cod enabled",
    "reset failed count",
    "cancel order",
    "cancelled",
    "order cancelled",
    "continue delivery",
    "remake food",
    "change driver",
]);

const DANGEROUS_ACTIONS = new Set(["refund", "no_refund", "cancel_order"]);

const ACTION_GROUPS = [
    {
        label: "Next step",
        actions: [
            { action: "continue_delivery", label: "Continue", icon: "fa-route", tone: "primary" },
            { action: "reviewed", label: "Reviewed", icon: "fa-check", tone: "policy" },
        ],
    },
    {
        label: "Kitchen / driver",
        actions: [
            { action: "remake_food", label: "Remake food", icon: "fa-utensils", tone: "ops" },
            { action: "change_driver", label: "Change driver", icon: "fa-motorcycle", tone: "ops" },
        ],
    },
    {
        label: "Refund / close",
        actions: [
            { action: "refund", label: "Refund", icon: "fa-money-bill-transfer", tone: "danger" },
            { action: "no_refund", label: "No refund", icon: "fa-ban", tone: "danger" },
            { action: "cancel_order", label: "Cancel order", icon: "fa-circle-xmark", tone: "danger" },
        ],
    },
    {
        label: "Customer policy",
        actions: [
            { action: "reset_failed_count", label: "Reset count", icon: "fa-arrow-rotate-left", tone: "policy" },
            { action: "enable_cod", label: "Enable COD", icon: "fa-wallet", tone: "policy" },
        ],
    },
];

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
    const token = localStorage.getItem("of_access_token");
    const response = await fetch(`${API}${path}`, {
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
        ...options,
    });
    const text = await response.text();
    let data = {};
    try {
        data = text ? JSON.parse(text) : {};
    } catch (error) {
        throw new Error(`API returned non-JSON for ${path}`);
    }
    if (!response.ok || data.success === false) {
        throw new Error(data.error || data.detail || "Request failed");
    }
    return data;
}

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getOrderId(order) {
    return order.id || order._id || "";
}

function isActiveFailure(order) {
    if (String(order.status || "").toLowerCase() !== "delivery failed") {
        return false;
    }
    const adminStatus = String(order.delivery_failure_admin_status || "").trim().toLowerCase();
    const adminAction = String(order.delivery_failure_admin_action || "").trim().toLowerCase().replace(/[-_]+/g, " ");
    const handledAction = String(order.delivery_failure_admin_action_at || "").trim() && HANDLED_ADMIN_STATUSES.has(adminStatus);
    return !HANDLED_ADMIN_STATUSES.has(adminStatus) && !HANDLED_ADMIN_STATUSES.has(adminAction) && !handledAction;
}

function isCustomerIssue(order) {
    return order.delivery_failed_customer_fault !== false;
}

function issueLabel(order) {
    return isCustomerIssue(order) ? "Customer handoff issue" : "Driver / restaurant issue";
}

function issueClass(order) {
    return isCustomerIssue(order) ? "customer" : "ops";
}

function failureStatusLabel(order) {
    const adminStatus = String(order.delivery_failure_admin_status || "").trim();
    if (!isActiveFailure(order)) return `Resolved: ${adminStatus || order.status || "-"}`;
    return adminStatus || "Review required";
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
    return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

function showToast(message) {
    const toast = document.querySelector("#toast");
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add("show");
    window.setTimeout(() => toast.classList.remove("show"), 2600);
}

function setTableState(message, icon = "fa-circle-info") {
    const node = document.querySelector("#deliveryFailureTable");
    if (!node) return;
    node.innerHTML = `
        <div class="failure-state">
            <i class="fas ${escapeHtml(icon)}" aria-hidden="true"></i>
            ${escapeHtml(message)}
        </div>
    `;
}

function contactLogsHtml(order) {
    const logs = Array.isArray(order.delivery_contact_logs) ? order.delivery_contact_logs : [];
    if (!logs.length) {
        return `<span class="failure-muted">No call/chat log yet</span>`;
    }
    return `
        <ul class="failure-log-list">
            ${logs.slice(-3).map((log) => `
                <li>
                    <i class="fas fa-message" aria-hidden="true"></i>
                    ${escapeHtml(log.action || "-")} · ${formatDateTime(log.created_at)}
                    ${log.note ? `<br><span class="failure-muted">${escapeHtml(log.note)}</span>` : ""}
                </li>
            `).join("")}
        </ul>
    `;
}

function evidenceHtml(order) {
    const note = order.delivery_failed_note || order.delivery_issue_note || "";
    return `
        <div class="failure-cell-stack">
            ${order.delivery_photo_url ? `
                <a class="failure-evidence-link" href="${escapeHtml(order.delivery_photo_url)}" target="_blank" rel="noopener">
                    <i class="fas fa-image" aria-hidden="true"></i>
                    View evidence
                </a>
            ` : `<span class="failure-muted">No photo evidence</span>`}
            ${note ? `<span class="failure-muted">${escapeHtml(note)}</span>` : ""}
        </div>
    `;
}

function actionButton(order, config) {
    return `
        <button
            class="failure-action-btn ${escapeHtml(config.tone || "")}"
            type="button"
            data-failure-action="${escapeHtml(config.action)}"
            data-order-id="${escapeHtml(getOrderId(order))}">
            <i class="fas ${escapeHtml(config.icon || "fa-check")}" aria-hidden="true"></i>
            ${escapeHtml(config.label)}
        </button>
    `;
}

function activeActionsHtml(order) {
    return `
        <div class="failure-action-stack">
            <div class="failure-decision">
                <strong>${escapeHtml(failureStatusLabel(order))}</strong>
                <div class="failure-muted">${escapeHtml(order.delivery_failure_admin_note || "Choose the next operational decision.")}</div>
            </div>
            ${ACTION_GROUPS.map((group) => `
                <div class="failure-action-group">
                    <span>${escapeHtml(group.label)}</span>
                    <div class="failure-action-row">
                        ${group.actions.map((config) => actionButton(order, config)).join("")}
                    </div>
                </div>
            `).join("")}
            <a class="failure-action-btn" href="/dashboard/orders">
                <i class="fas fa-up-right-from-square" aria-hidden="true"></i>
                Open orders
            </a>
        </div>
    `;
}

function resolvedActionsHtml(order) {
    return `
        <div class="failure-resolved-box">
            <span><i class="fas fa-circle-check" aria-hidden="true"></i> ${escapeHtml(failureStatusLabel(order))}</span>
            <small>${escapeHtml(order.delivery_failure_admin_note || "No active admin action required.")}</small>
        </div>
    `;
}

function renderSummary(orders) {
    const node = document.querySelector("#deliveryFailureSummary");
    if (!node) return;

    const total = orders.length;
    const needsAction = orders.filter(isActiveFailure).length;
    const codBlocked = orders.filter((order) => Number(order.customer_failed_delivery_count || 0) >= 3).length;
    const contactAttempts = orders.reduce((sum, order) => {
        return sum + Number(order.driver_call_count || 0) + Number(order.driver_chat_count || 0);
    }, 0);

    node.innerHTML = `
        <article class="failure-summary-card">
            <div>
                <span>Total failed deliveries</span>
                <strong>${total}</strong>
                <small>All records in the system</small>
            </div>
            <div class="failure-summary-icon"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i></div>
        </article>
        <article class="failure-summary-card" data-tone="orange">
            <div>
                <span>Need admin action</span>
                <strong>${needsAction}</strong>
                <small>Delivery Failed status</small>
            </div>
            <div class="failure-summary-icon"><i class="fas fa-clipboard-check" aria-hidden="true"></i></div>
        </article>
        <article class="failure-summary-card" data-tone="blue">
            <div>
                <span>Contact attempts</span>
                <strong>${contactAttempts}</strong>
                <small>Calls and chat records</small>
            </div>
            <div class="failure-summary-icon"><i class="fas fa-comments" aria-hidden="true"></i></div>
        </article>
        <article class="failure-summary-card" data-tone="green">
            <div>
                <span>COD restricted</span>
                <strong>${codBlocked}</strong>
                <small>Customers with 3+ failed handoffs</small>
            </div>
            <div class="failure-summary-icon"><i class="fas fa-wallet" aria-hidden="true"></i></div>
        </article>
    `;
}

function orderSearchText(order) {
    return [
        order.order_code,
        order.id,
        order._id,
        order.customer_name,
        order.customer_phone,
        order.phone,
        order.restaurant_name,
        order.driver_name,
        order.driver_email,
        order.driver_id,
        order.delivery_failed_reason,
        order.delivery_failed_note,
        order.delivery_failure_admin_status,
    ].filter(Boolean).join(" ").toLowerCase();
}

function filteredOrders() {
    const query = searchQuery.trim().toLowerCase();
    return failureOrders.filter((order) => {
        if (query && !orderSearchText(order).includes(query)) return false;
        if (activeFilter === "active") return isActiveFailure(order);
        if (activeFilter === "resolved") return !isActiveFailure(order);
        if (activeFilter === "customer") return isCustomerIssue(order);
        if (activeFilter === "ops") return !isCustomerIssue(order);
        return true;
    });
}

function updateFilterButtons() {
    document.querySelectorAll("[data-failure-filter]").forEach((button) => {
        const filter = button.dataset.failureFilter || "all";
        button.classList.toggle("active", filter === activeFilter);
        if (FILTER_LABELS[filter]) {
            button.textContent = FILTER_LABELS[filter];
        }
    });
}

function renderTable() {
    const node = document.querySelector("#deliveryFailureTable");
    if (!node) return;

    const orders = filteredOrders();
    updateFilterButtons();

    if (!failureOrders.length) {
        setTableState("No delivery failures recorded.", "fa-circle-check");
        return;
    }
    if (!orders.length) {
        setTableState("No records match this search or filter.", "fa-magnifying-glass");
        return;
    }

    node.innerHTML = `
        <div class="failure-table-wrap">
            <table>
                <thead>
                    <tr>
                        <th>Order</th>
                        <th>Customer</th>
                        <th>Driver</th>
                        <th>Issue / evidence</th>
                        <th>Wait & contact</th>
                        <th>Failed count</th>
                        <th>Admin decision</th>
                    </tr>
                </thead>
                <tbody>
                    ${orders.map((order) => {
                        const failedCount = Number(order.customer_failed_delivery_count || 0);
                        const active = isActiveFailure(order);
                        return `
                            <tr>
                                <td>
                                    <div class="failure-cell-stack">
                                        <span class="failure-pill ${active ? "active" : "resolved"}">${active ? "Need action" : "Resolved"}</span>
                                        <span class="failure-order-code">${escapeHtml(order.order_code || getOrderId(order) || "-")}</span>
                                        <span class="failure-muted">${formatDateTime(order.delivery_failed_at)}</span>
                                        <span class="failure-muted">${escapeHtml(order.restaurant_name || "storfoode Restaurant")}</span>
                                    </div>
                                </td>
                                <td>
                                    <div class="failure-cell-stack failure-person">
                                        <strong>${escapeHtml(order.customer_name || "-")}</strong>
                                        <span class="failure-muted">${escapeHtml(order.customer_phone || order.phone || "No phone")}</span>
                                        <span class="failure-muted">${escapeHtml(order.address || order.delivery_address || "")}</span>
                                    </div>
                                </td>
                                <td>
                                    <div class="failure-cell-stack failure-person">
                                        <strong>${escapeHtml(order.driver_name || order.driver_email || order.driver_id || "-")}</strong>
                                        <span class="failure-muted">${escapeHtml(order.driver_phone || "")}</span>
                                    </div>
                                </td>
                                <td>
                                    <div class="failure-cell-stack">
                                        <span class="failure-pill ${issueClass(order)}">${issueLabel(order)}</span>
                                        <span class="failure-issue-title">${escapeHtml(order.delivery_failed_reason || "-")}</span>
                                        ${evidenceHtml(order)}
                                    </div>
                                </td>
                                <td>
                                    <div class="failure-cell-stack">
                                        <span><strong>Arrived:</strong> ${formatDateTime(order.arrival_time)}</span>
                                        <span><strong>Wait:</strong> ${waitLabel(order.waiting_duration_seconds)}</span>
                                        <span class="failure-muted">${Number(order.driver_call_count || 0)} calls · ${Number(order.driver_chat_count || 0)} chats</span>
                                        ${contactLogsHtml(order)}
                                    </div>
                                </td>
                                <td>
                                    <div class="failure-cell-stack">
                                        <span class="failure-pill ${failedCount >= 3 ? "count-risk" : "count-ok"}">${failedCount}</span>
                                        <span class="failure-muted">${failedCount >= 3 ? "COD should be restricted" : "Below restriction threshold"}</span>
                                    </div>
                                </td>
                                <td>${active ? activeActionsHtml(order) : resolvedActionsHtml(order)}</td>
                            </tr>
                        `;
                    }).join("")}
                </tbody>
            </table>
        </div>
    `;
}

async function loadDeliveryFailures() {
    setTableState("Loading delivery failure records...", "fa-spinner fa-spin");
    const refreshButton = document.querySelector("#deliveryFailureRefresh");
    if (refreshButton) refreshButton.disabled = true;
    try {
        const data = await api("/orders/delivery-failures");
        failureOrders = Array.isArray(data.orders) ? data.orders : [];
        renderSummary(failureOrders);
        renderTable();
    } finally {
        if (refreshButton) refreshButton.disabled = false;
    }
}

async function handleFailureAction(button) {
    const orderId = button.dataset.orderId || "";
    const action = button.dataset.failureAction || "";
    if (!orderId || !action) return;
    if (DANGEROUS_ACTIONS.has(action)) {
        const confirmed = window.confirm("This action affects money/order closure. Continue?");
        if (!confirmed) return;
    }
    const note = window.prompt("Admin note / កំណត់ចំណាំ", "");
    if (note === null) return;
    button.disabled = true;
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/delivery-failure-action`, {
            method: "PATCH",
            body: JSON.stringify({ action, note }),
        });
        showToast("Delivery failure action saved.");
        await loadDeliveryFailures();
    } catch (error) {
        window.alert(error.message || "Could not save admin action");
        button.disabled = false;
    }
}

function bindEvents() {
    document.querySelector("#deliveryFailureSearch")?.addEventListener("input", (event) => {
        searchQuery = event.target.value || "";
        renderTable();
    });
    document.querySelectorAll("[data-failure-filter]").forEach((button) => {
        button.addEventListener("click", () => {
            activeFilter = button.dataset.failureFilter || "all";
            renderTable();
        });
    });
    document.querySelector("#deliveryFailureRefresh")?.addEventListener("click", () => {
        loadDeliveryFailures().catch((error) => setTableState(error.message || "Could not load delivery failures.", "fa-circle-exclamation"));
    });
    document.addEventListener("click", (event) => {
        const button = event.target.closest("[data-failure-action]");
        if (button) handleFailureAction(button);
    });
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
    bindEvents();
    try {
        await loadDeliveryFailures();
    } catch (error) {
        setTableState(error.message || "Could not load delivery failures.", "fa-circle-exclamation");
    }
});
})();
