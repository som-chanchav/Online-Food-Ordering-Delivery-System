const API = "/api";
const TRACKING_POLL_MS = 5000;
let currentOrderId = "";
let trackingTimer = 0;
let currentOrder = null;
let chatSocket = null;
let chatHistoryLoaded = false;
let notificationTimer = 0;
let arrivalCountdownTimer = 0;
const CANCEL_LOCKED_MESSAGE_KM = "មិនអាចលុបការបញ្ជាទិញបានទៀតទេ ព្រោះភោជនីយដ្ឋានបានទទួលការបញ្ជាទិញ និងកំពុងរៀបចំម្ហូបរួចហើយ។ ប្រសិនបើមានបញ្ហា សូមទាក់ទងផ្នែកជំនួយអតិថិជន។";

function currentUser() {
    try {
        return JSON.parse(localStorage.getItem("of_user") || "null");
    } catch (error) {
        return null;
    }
}

function money(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function parseOrderDate(value) {
    if (!value) return null;
    const date = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? null : date;
}

function countdownLabel(seconds) {
    const value = Math.max(Math.ceil(Number(seconds || 0)), 0);
    const mins = Math.floor(value / 60);
    const secs = value % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function toast(message) {
    const node = document.querySelector("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 2600);
}

async function api(path) {
    const token = localStorage.getItem("of_access_token");
    const response = await fetch(`${API}${path}`, {
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const data = await response.json();
    if (!response.ok || data.success === false) {
        throw new Error(data.error || data.detail || "Request failed");
    }
    return data;
}

async function apiRequest(path, options = {}) {
    const token = localStorage.getItem("of_access_token");
    const response = await fetch(`${API}${path}`, {
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
        ...options,
    });
    const text = await response.text();
    const data = text ? JSON.parse(text) : {};
    if (!response.ok || data.success === false) {
        throw new Error(data.error || data.detail || "Request failed");
    }
    return data;
}

function normalizeStatus(status) {
    return String(status || "Pending").trim();
}

function statusLabel(status) {
    const normalized = normalizeStatus(status);
    if (normalized === "Arrived") return "ដល់ទីតាំង";
    if (normalized === "Delivery Failed") return "ដឹកជញ្ជូនបរាជ័យ";
    return {
        Pending: "ហាងបានទទួល Order",
        Confirmed: "ហាងបានទទួល Order",
        Preparing: "កំពុងរៀបចំម្ហូប",
        Ready: "ម្ហូបរួចរាល់",
        "Out for Delivery": "កំពុងដឹកជញ្ជូន",
        Delivering: "កំពុងដឹកជញ្ជូន",
        Delivered: "បានដល់ទីតាំង",
        Completed: "បានដល់ទីតាំង",
        Cancelled: "បានលុបចោល",
    }[normalized] || status || "-";
}

const TRACKING_STEPS = [
    {
        key: "received",
        title: "ហាងទទួលបាន",
        text: "Restaurant បានទទួលការបញ្ជាទិញរបស់អ្នក។",
        statuses: ["Pending", "Confirmed"],
    },
    {
        key: "preparing",
        title: "កំពុងរៀបចំ",
        text: "ហាងកំពុងរៀបចំម្ហូបរបស់អ្នក។",
        statuses: ["Preparing"],
    },
    {
        key: "ready",
        title: "រួចរាល់",
        text: "ម្ហូបរួចរាល់សម្រាប់អ្នកដឹកទៅយក។",
        statuses: ["Ready"],
    },
    {
        key: "delivery",
        title: "កំពុងដឹក",
        text: "អ្នកដឹកបានយកម្ហូប ហើយកំពុងដឹកទៅទីតាំង។",
        statuses: ["Out for Delivery", "Delivering"],
    },
    {
        key: "arrived",
        title: "ដល់ទីតាំង",
        text: "Order បានដឹកជូនដល់ទីតាំងរបស់អ្នក។",
        statuses: ["Arrived", "Delivered", "Completed"],
    },
];

function trackingStepIndex(status) {
    const normalized = normalizeStatus(status);
    if (normalized === "Cancelled") return -1;
    const found = TRACKING_STEPS.findIndex((step) => step.statuses.includes(normalized));
    return found >= 0 ? found : 0;
}

function renderTracking(order) {
    const timeline = document.querySelector("#orderTrackingTimeline");
    const current = document.querySelector("#orderTrackingCurrent");
    const liveBadge = document.querySelector("#trackingLiveBadge");
    const lastUpdated = document.querySelector("#trackingLastUpdated");
    const orderStatus = document.querySelector("#successOrderStatus");
    if (!timeline || !current) return;

    const status = normalizeStatus(order.status);
    const activeIndex = trackingStepIndex(status);
    const isCancelled = status === "Cancelled";

    if (orderStatus) orderStatus.textContent = statusLabel(status);
    current.textContent = isCancelled
        ? `Order ${order.order_code || ""} ត្រូវបានលុបចោល។`
        : `ស្ថានភាពបច្ចុប្បន្ន: ${statusLabel(status)}`;

    if (liveBadge) {
        liveBadge.textContent = isCancelled || activeIndex === TRACKING_STEPS.length - 1
            ? "Final status"
            : "Live update";
    }

    timeline.innerHTML = TRACKING_STEPS.map((step, index) => {
        let stateClass = "";
        if (isCancelled && index === 0) stateClass = "cancelled";
        else if (index < activeIndex) stateClass = "done";
        else if (index === activeIndex) stateClass = "active";
        return `
            <article class="tracking-step ${stateClass}">
                <strong>${escapeHtml(step.title)}</strong>
                <span>${escapeHtml(step.text)}</span>
            </article>
        `;
    }).join("");

    if (lastUpdated) {
        lastUpdated.textContent = `Updated: ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
    }
}

function orderItemTemplate(item) {
    return `
        <article class="success-item">
            <div>
                <strong>${escapeHtml(item.food_name || "Food item")}</strong>
                <span>${money(item.price)} x ${item.qty}</span>
            </div>
            <b>${money(item.subtotal || Number(item.price || 0) * Number(item.qty || 0))}</b>
        </article>
    `;
}

function canReviewOrder(order) {
    return ["Arrived", "Delivered", "Completed"].includes(String(order?.status || ""));
}

function canCancelOrder(order) {
    return normalizeStatus(order?.status) === "Pending";
}

function renderCancelButton(order) {
    const button = document.querySelector("#cancelOrderBtn");
    const reason = document.querySelector("#cancelPolicyReason");
    if (!button) return;

    const status = normalizeStatus(order?.status);
    const lockedStatuses = ["Confirmed", "Preparing", "Ready", "Out for Delivery", "Delivering", "Arrived"];
    const isLocked = lockedStatuses.includes(status);
    button.hidden = !canCancelOrder(order) && !isLocked;
    button.disabled = isLocked;

    if (reason) {
        reason.hidden = !isLocked;
        reason.textContent = isLocked ? CANCEL_LOCKED_MESSAGE_KM : "";
    }

    if (isLocked) {
        button.innerHTML = `<i class="fas fa-lock" aria-hidden="true"></i> មិនអាចលុបការបញ្ជាទិញ`;
    } else {
        button.innerHTML = `<i class="fas fa-ban" aria-hidden="true"></i> លុបការបញ្ជាទិញ`;
    }
}

function renderArrivalCountdown(order) {
    window.clearInterval(arrivalCountdownTimer);
    const box = document.querySelector("#arrivalCountdown");
    const timeNode = document.querySelector("#arrivalCountdownTime");
    if (!box || !timeNode) return;

    const status = normalizeStatus(order?.status);
    const deadline = parseOrderDate(order?.waiting_deadline_at);
    if (status !== "Arrived" || !deadline) {
        box.hidden = true;
        return;
    }

    const update = () => {
        const remaining = Math.max(Math.ceil((deadline.getTime() - Date.now()) / 1000), 0);
        box.hidden = false;
        timeNode.textContent = countdownLabel(remaining);
        const label = box.querySelector("span");
        if (label) {
            label.textContent = remaining > 0
                ? "Driver is waiting. Please receive your food."
                : "Waiting time ended. Driver may report delivery failed.";
        }
        if (remaining <= 0) window.clearInterval(arrivalCountdownTimer);
    };
    update();
    arrivalCountdownTimer = window.setInterval(update, 1000);
}

async function cancelCurrentOrder() {
    if (!currentOrder) {
        toast("Order មិនទាន់ load រួចទេ");
        return;
    }

    const orderId = currentOrder.id || currentOrder._id || currentOrderId;
    const status = normalizeStatus(currentOrder.status);
    if (status !== "Pending") {
        toast(CANCEL_LOCKED_MESSAGE_KM);
        renderCancelButton(currentOrder);
        return;
    }
    const isRequest = status === "Confirmed";
    const message = isRequest
        ? `ផ្ញើសំណើ cancel សម្រាប់ order ${currentOrder.order_code || orderId}?`
        : `Cancel order ${currentOrder.order_code || orderId}? Stock នឹងត្រូវបង្វិលវិញ និង refund ប្រសិនបើបានបង់ online។`;
    if (!window.confirm(message)) return;

    const button = document.querySelector("#cancelOrderBtn");
    if (button) button.disabled = true;

    try {
        const data = await apiRequest(`/orders/${encodeURIComponent(orderId)}/cancel`, { method: "PATCH" });
        if (data.order) renderOrder(data.order);
        toast(data.message || (isRequest ? "បានផ្ញើសំណើ cancel" : "បាន cancel order"));
    } catch (error) {
        toast(error.message || "មិនអាច cancel order នេះបានទេ");
        if (button) button.disabled = false;
    }
}

function ensureNotificationBell() {
    const user = currentUser();
    const header = document.querySelector(".header-right");
    if (!user?.id || !header || document.querySelector("#customerNotificationWidget")) return;
    const widget = document.createElement("div");
    widget.id = "customerNotificationWidget";
    widget.className = "customer-notification-widget";
    widget.innerHTML = `
        <button id="customerNotificationBell" class="customer-notification-bell" type="button" aria-expanded="false" aria-label="Notifications">
            <i class="fas fa-bell" aria-hidden="true"></i>
            <span id="customerNotificationCount" class="customer-notification-count" hidden>0</span>
        </button>
        <div id="customerNotificationPanel" class="customer-notification-panel" hidden>
            <div class="customer-notification-head">
                <strong>Notifications</strong>
                <button id="customerNotificationRefresh" type="button"><i class="fas fa-rotate-right" aria-hidden="true"></i></button>
            </div>
            <div id="customerNotificationList" class="customer-notification-list">
                <div class="customer-notification-empty">កំពុងទាញយក...</div>
            </div>
        </div>
    `;
    header.insertBefore(widget, header.firstChild);
    document.querySelector("#customerNotificationBell")?.addEventListener("click", toggleNotificationPanel);
    document.querySelector("#customerNotificationRefresh")?.addEventListener("click", loadNotifications);
    document.addEventListener("click", (event) => {
        if (!widget.contains(event.target)) closeNotificationPanel();
    });
    loadNotifications();
    window.clearInterval(notificationTimer);
    notificationTimer = window.setInterval(loadNotifications, 10000);
}

async function loadNotifications() {
    const user = currentUser();
    if (!user?.id) return;
    try {
        const data = await apiRequest(`/notifications?user_id=${encodeURIComponent(user.id)}`);
        const rows = data.notifications || [];
        const unread = rows.filter((item) => Number(item.is_read || 0) === 0).length;
        const badge = document.querySelector("#customerNotificationCount");
        const list = document.querySelector("#customerNotificationList");
        if (badge) {
            badge.textContent = unread;
            badge.hidden = unread === 0;
        }
        if (!list) return;
        list.innerHTML = rows.length ? rows.slice(0, 12).map((item) => `
            <a class="customer-notification-item ${Number(item.is_read || 0) === 0 ? "unread" : ""}" href="${item.order_id ? `/payment-success.html?order_id=${encodeURIComponent(item.order_id)}` : "/history.html"}">
                <span class="customer-notification-icon"><i class="fas fa-receipt" aria-hidden="true"></i></span>
                <span>
                    <strong>${escapeHtml(item.title || "Notification")}</strong>
                    <small>${escapeHtml(item.message || "")}</small>
                    <em>${escapeHtml(item.order_code || item.created_at || "")}</em>
                </span>
            </a>
        `).join("") : `<div class="customer-notification-empty">មិនទាន់មានការជូនដំណឹងទេ។</div>`;
    } catch (error) {
        console.warn("Could not load notifications", error);
    }
}

async function toggleNotificationPanel() {
    const user = currentUser();
    const panel = document.querySelector("#customerNotificationPanel");
    const button = document.querySelector("#customerNotificationBell");
    if (!user?.id || !panel || !button) return;
    const willOpen = panel.hidden;
    panel.hidden = !willOpen;
    button.setAttribute("aria-expanded", String(willOpen));
    if (!willOpen) return;
    await loadNotifications();
    document.querySelector("#customerNotificationCount").hidden = true;
    try {
        await apiRequest(`/notifications/read-all?user_id=${encodeURIComponent(user.id)}`, { method: "PATCH" });
    } catch (error) {
        console.warn("Could not mark notifications read", error);
    }
}

function closeNotificationPanel() {
    const panel = document.querySelector("#customerNotificationPanel");
    const button = document.querySelector("#customerNotificationBell");
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    button?.setAttribute("aria-expanded", "false");
}

function renderOrder(order) {
    currentOrder = order;
    const isPaid = String(order.payment_status || "").toLowerCase() === "paid";
    const isBakong = String(order.payment_method || "").toLowerCase() === "bakong";
    const successTitle = document.querySelector("#successTitle");
    const successKicker = document.querySelector("#successKicker");

    if (successTitle) successTitle.textContent = isPaid ? "Your order is paid." : "Your order is placed.";
    if (successKicker) successKicker.textContent = isPaid ? "Payment Successfully" : "Order Successfully";
    document.querySelector("#successMessage").textContent = isPaid
        ? `Order ${order.order_code} has been paid successfully. Thank you for your purchase.`
        : `Order ${order.order_code} has been placed successfully. Payment will be collected on delivery.`;
    document.querySelector("#successOrderCode").textContent = order.order_code || "-";
    document.querySelector("#successDeliveryFee").textContent = Number(order.delivery_fee || 0) > 0 ? money(order.delivery_fee) : "Free";
    const tipAmount = Number(order.tip_amount || 0);
    const tipLine = document.querySelector("#successTipLine");
    const tipNode = document.querySelector("#successTip");
    if (tipLine) tipLine.hidden = tipAmount <= 0;
    if (tipNode) tipNode.textContent = money(tipAmount);
    document.querySelector("#successSubtotal").textContent = money(order.subtotal || 0);
    document.querySelector("#successCouponCode").textContent = order.coupon_code || "-";
    document.querySelector("#successDiscount").textContent = Number(order.discount || 0) > 0 ? `-${money(order.discount)}` : "$0.00";
    const walletDiscount = Number(order.wallet_points_discount || 0) + Number(order.wallet_balance_used || 0);
    const walletLine = document.querySelector("#successWalletLine");
    const walletDiscountNode = document.querySelector("#successWalletDiscount");
    if (walletLine) walletLine.hidden = walletDiscount <= 0;
    if (walletDiscountNode) {
        const points = Number(order.wallet_points_used || 0);
        walletDiscountNode.textContent = walletDiscount > 0
            ? `-${money(walletDiscount)}${points > 0 ? ` (${points} pts)` : ""}`
            : "$0.00";
    }
    document.querySelector("#successTotal").textContent = money(order.total);
    document.querySelector("#successPaymentMethod").textContent = isBakong ? "Bakong KHQR" : (order.payment_method || "Cash");
    document.querySelector("#successOrderType").textContent = order.order_type || "Delivery";
    const tableLine = document.querySelector("#successTableLine");
    const tableNode = document.querySelector("#successTableNumber");
    if (tableLine) tableLine.hidden = !order.table_number;
    if (tableNode) tableNode.textContent = order.table_number || "-";
    const pickupLine = document.querySelector("#successPickupLine");
    const pickupNode = document.querySelector("#successPickupTime");
    if (pickupLine) pickupLine.hidden = !order.pickup_time;
    if (pickupNode) pickupNode.textContent = order.pickup_time || "-";
    renderTracking(order);
    renderArrivalCountdown(order);

    const statusBadge = document.querySelector("#paymentStatusBadge");
    statusBadge.textContent = order.payment_status || (isPaid ? "Paid" : "Pending");
    statusBadge.className = `payment-status ${isPaid ? "paid" : ""}`.trim();

    const items = order.items || [];
    const itemNode = document.querySelector("#successItems");
    itemNode.innerHTML = items.length
        ? items.map(orderItemTemplate).join("")
        : `<div class="empty">No item details found for this order.</div>`;

    const reviewButton = document.querySelector("#successReviewBtn");
    if (reviewButton) {
        reviewButton.href = `/review.html?order_id=${encodeURIComponent(order.id || order._id || "")}`;
        reviewButton.hidden = !canReviewOrder(order);
    }
    renderCancelButton(order);

    if (shouldShowChat(order)) {
        setupChat(order);
    }
}

async function fetchAndRenderOrder({ silent = false } = {}) {
    if (!currentOrderId) return;
    try {
        const data = await api(`/orders/${encodeURIComponent(currentOrderId)}`);
        renderOrder(data.order);
    } catch (error) {
        if (!silent) {
            toast(error.message);
            document.querySelector("#successMessage").textContent =
                "Payment completed. We could not load the receipt details right now.";
            document.querySelector("#successItems").innerHTML =
                `<div class="empty">Use History to review your recent orders.</div>`;
        }
    }
}

function startTrackingPoll() {
    window.clearInterval(trackingTimer);
    trackingTimer = window.setInterval(() => {
        fetchAndRenderOrder({ silent: true });
    }, TRACKING_POLL_MS);
}

async function loadPaymentSuccess() {
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order_id") || localStorage.getItem("of_last_success_order_id");

    if (!orderId) {
        document.querySelector("#successMessage").textContent =
            "Payment completed, but no order id was provided for the receipt.";
        document.querySelector("#successItems").innerHTML =
            `<div class="empty">Use History to review your recent orders.</div>`;
        document.querySelector("#orderTrackingCurrent").textContent =
            "មិនមាន order id សម្រាប់តាមដាន។";
        return;
    }

    currentOrderId = orderId;
    await fetchAndRenderOrder();
    startTrackingPoll();
}

function shouldShowChat(order) {
    if (!order) return false;
    const chatStatuses = ["Preparing", "Ready", "Out for Delivery", "Delivering"];
    return chatStatuses.includes(normalizeStatus(order.status));
}

function chatMessageHtml(msg) {
    const user = currentUser();
    const isSelf = user && String(msg.user_id) === String(user.id);
    const avatar = String(msg.user_name || "U").charAt(0).toUpperCase();
    return `
        <div class="chat-message ${isSelf ? 'is-self' : ''}">
            <div class="chat-message-avatar">${escapeHtml(avatar)}</div>
            <div class="chat-message-bubble">
                ${!isSelf ? `<strong>${escapeHtml(msg.user_name)}</strong><br>` : ''}
                ${escapeHtml(msg.message)}
            </div>
        </div>
    `;
}

function addChatMessage(msg) {
    const container = document.querySelector("#chatMessages");
    if (!container) return;
    container.insertAdjacentHTML("beforeend", chatMessageHtml(msg));
    container.scrollTop = container.scrollHeight;
}

async function loadChatHistory(orderId) {
    if (chatHistoryLoaded) return;
    try {
        const data = await api(`/chat/history/${orderId}`);
        const container = document.querySelector("#chatMessages");
        if (container) {
            container.innerHTML = (data.messages || []).map(chatMessageHtml).join("");
            container.scrollTop = container.scrollHeight;
        }
        chatHistoryLoaded = true;
    } catch (error) {
        console.warn("Could not load chat history", error);
    }
}

function setChatStatus(status, text) {
    const node = document.querySelector("#chatConnectionStatus");
    if (!node) return;
    node.className = `chat-status-badge ${status}`;
    node.textContent = text;
}

function setupChat(order) {
    const panel = document.querySelector("#chatPanel");
    if (!panel) return;
    panel.hidden = false;

    const orderId = order.id || order._id;
    if (!orderId) {
        setChatStatus("error", "Invalid Order ID");
        return;
    }

    if (chatSocket && chatSocket.readyState === WebSocket.OPEN) {
        return;
    }

    loadChatHistory(orderId);

    const user = currentUser();
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = `${protocol}//${window.location.host}/api/chat/ws/${orderId}?user_id=${user?.id || ''}`;

    chatSocket = new WebSocket(wsUrl);

    chatSocket.onopen = () => setChatStatus("connected", "Connected");
    chatSocket.onclose = () => setChatStatus("error", "Disconnected");
    chatSocket.onerror = () => setChatStatus("error", "Connection Error");

    chatSocket.onmessage = (event) => {
        try {
            const msg = JSON.parse(event.data);
            addChatMessage(msg);
        } catch (e) {
            console.error("Invalid chat message received", e);
        }
    };

    const chatForm = document.querySelector("#chatForm");
    chatForm?.addEventListener("submit", (e) => {
        e.preventDefault();
        const input = document.querySelector("#chatInput");
        const message = input.value.trim();
        if (message && chatSocket && chatSocket.readyState === WebSocket.OPEN) {
            chatSocket.send(message);
            input.value = "";
        }
    });
}

document.querySelector("#refreshTrackingBtn")?.addEventListener("click", () => {
    fetchAndRenderOrder();
});

document.querySelector("#cancelOrderBtn")?.addEventListener("click", cancelCurrentOrder);

ensureNotificationBell();
loadPaymentSuccess();
