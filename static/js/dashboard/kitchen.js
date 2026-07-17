/**
 * Kitchen & Delivery board module — Kanban-style order tracking.
 */
function nextStatus(status) {
    return {
        Pending: "Preparing",
        Preparing: "Ready",
        Ready: "Delivering",
        Delivering: "Completed",
    }[status];
}

function renderKitchenBoard() {
    const board = document.querySelector("#dashboardKitchenBoard");
    const lanes = ["Pending", "Preparing", "Ready", "Delivering"];
    board.innerHTML = lanes.map((lane) => {
        const orders = state.orders.filter((order) => order.status === lane);
        return `
            <section class="lane">
                <h3>${lane} <span class="badge">${orders.length}</span></h3>
                ${orders.length ? orders.map((order) => renderTicket(order)).join("") : `<div class="empty">No ${lane.toLowerCase()} orders.</div>`}
            </section>
        `;
    }).join("");
}

function renderTicket(order) {
    const next = nextStatus(order.status);
    const items = (order.items || []).map((item) => `${item.qty}x ${item.food_name}`).join("<br>");
    return `
        <article class="ticket">
            <div class="ticket-head">
                <div>
                    <h3>${order.order_code}</h3>
                    <p>${order.customer_name} - ${money(order.total)}</p>
                </div>
                <span class="badge ${statusClass(order.status)}">${order.status}</span>
            </div>
            <p class="ticket-items">${items || "No items"}</p>
            <p>${order.order_type}${order.address ? ` - ${order.address}` : ""}</p>
            <div class="ticket-actions">
                ${next ? `<button class="status-btn" type="button" data-move-order="${order.id}" data-next="${next}">→ ${next}</button>` : ""}
                <button class="status-btn secondary" type="button" data-move-order="${order.id}" data-next="Cancelled">Cancel</button>
            </div>
        </article>
    `;
}

async function updateOrderStatus(orderId, status) {
    try {
        await api(`/orders/${orderId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status }),
        });
        await loadDashboardData();
        renderKitchenBoard();
        toast(`Order moved to ${status}`);
    } catch (error) {
        toast(error.message);
    }
}

function wireKitchenEvents() {
    document.querySelector("#dashboardKitchenBoard").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-move-order]");
        if (button) updateOrderStatus(button.dataset.moveOrder, button.dataset.next);
    });
    document.querySelector("#refreshKitchenBoardBtn")?.addEventListener("click", async () => {
        await loadDashboardData();
        renderKitchenBoard();
        toast("Kitchen board refreshed");
    });
}

async function initKitchen() {
    if (!checkAccess()) return;
    wireKitchenEvents();
    try {
        await loadDashboardData();
        renderKitchenBoard();
    } catch (error) {
        toast(error.message);
    }
}

initKitchen();