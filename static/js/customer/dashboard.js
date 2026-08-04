const API = "/api";
const ORDER_STATUSES = ["Pending", "Preparing", "Ready", "Delivering", "Completed", "Cancelled"];
const DASHBOARD_ROLES = new Set(["Admin"]);

const state = {
    user: JSON.parse(localStorage.getItem("of_user") || "null"),
    categories: [],
    foods: [],
    orders: [],
    sales: [],
    coupons: [],
    reviews: [],
    notifications: [],
    expenses: [],
    bestSelling: [],
    finance: null,
    foodSearch: "",
    orderStatus: "",
    reportPeriod: "daily",
    posCart: [],
    posSearch: "",
    posCategory: "all",
    posReceipt: null,
};

function hasDashboardAccess(user) {
    return DASHBOARD_ROLES.has(user?.role_name);
}

const sections = {
    overview: document.querySelector("#overviewSection"),
    scope: document.querySelector("#scopeSection"),
    pos: document.querySelector("#posSection"),
    menu: document.querySelector("#menuSection"),
    orders: document.querySelector("#ordersSection"),
    customers: document.querySelector("#customersSection"),
    kitchen: document.querySelector("#kitchenSection"),
    coupons: document.querySelector("#couponsSection"),
    reviews: document.querySelector("#reviewsSection"),
    notifications: document.querySelector("#notificationsSection"),
    expenses: document.querySelector("#expensesSection"),
    reports: document.querySelector("#reportsSection"),
};

function money(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function numberLabel(value) {
    return Number(value || 0).toLocaleString();
}

function dateKey(value) {
    return String(value || "").slice(0, 10);
}

function todayKey() {
    return new Date().toISOString().slice(0, 10);
}

function formatShortDate(value) {
    const key = dateKey(value);
    if (!key) return "-";
    return new Date(`${key}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "2-digit" });
}

function formatOrderDate(value) {
    const key = dateKey(value);
    if (!key) return "-";
    return new Date(`${key}T00:00:00`).toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
}

function isActiveOrder(order) {
    return order.status !== "Cancelled";
}

function customerKey(order) {
    if (order.user_id) return `user:${order.user_id}`;
    if (order.phone) return `phone:${order.phone}`;
    return order.customer_name ? `name:${order.customer_name}` : "";
}

function dashboardMetrics() {
    const activeOrders = state.orders.filter(isActiveOrder);
    const today = todayKey();
    const todayOrders = activeOrders.filter((order) => dateKey(order.created_at) === today);
    const todayRevenue = todayOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
    const totalRevenue = activeOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
    const totalCustomers = new Set(activeOrders.map(customerKey).filter(Boolean)).size;
    const activeFoodCount = state.foods.filter((food) => food.status === "Active").length;
    const lowStockCount = state.foods.filter((food) => food.status === "Active" && Number(food.stock || 0) <= 5).length;
    const deliveryOrders = activeOrders.filter((order) => order.order_type === "Delivery").length;
    const pickupOrders = activeOrders.filter((order) => order.order_type === "Pickup").length;
    const dineInOrders = activeOrders.filter((order) => order.order_type === "Dine In").length;
    const activeKitchenOrders = activeOrders.filter((order) => ["Pending", "Preparing", "Ready", "Delivering"].includes(order.status)).length;
    const completedOrders = activeOrders.filter((order) => order.status === "Completed").length;
    const paidOrders = activeOrders.filter((order) => String(order.payment_status || "").toLowerCase() === "paid").length;

    return {
        activeOrders,
        todayOrders,
        todayRevenue,
        totalRevenue,
        totalCustomers,
        activeFoodCount,
        lowStockCount,
        deliveryOrders,
        pickupOrders,
        dineInOrders,
        activeKitchenOrders,
        completedOrders,
        paidOrders,
    };
}

function fallbackImage(name) {
    const encoded = encodeURIComponent(name || "Food");
    return `https://placehold.co/600x450/e7efe8/1d252c?text=${encoded}`;
}

function originalPrice(food) {
    const price = Number(food.price || 0);
    const original = Number(food.original_price || 0);
    return original > price ? original : price;
}

function discountPercent(food) {
    const discount = Number(food.discount_percent || 0);
    if (discount > 0) return Math.round(discount);
    const price = Number(food.price || 0);
    const original = Number(food.original_price || 0);
    return original > price ? Math.round((1 - price / original) * 100) : 0;
}

function toast(message) {
    const node = document.querySelector("#toast");
    node.textContent = message;
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 2600);
}

async function api(path, options = {}) {
    const url = `${API}${path}`;
    const token = localStorage.getItem("of_access_token");
    const response = await fetch(url, {
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.headers || {}) },
        ...options,
    });
    const text = await response.text();
    let data;
    try {
        data = text ? JSON.parse(text) : {};
    } catch (error) {
        const type = response.headers.get("content-type") || "unknown";
        throw new Error(`API returned non-JSON for ${path} (${response.status} ${type}) from ${url}.`);
    }
    if (!response.ok || data.success === false) {
        throw new Error(data.error || "Request failed");
    }
    return data;
}

function statusClass(status) {
    return String(status || "").toLowerCase().replace(/\s+/g, "-");
}

function showSection(name) {
    Object.entries(sections).forEach(([sectionName, node]) => {
        if (node) node.classList.toggle("active", sectionName === name);
    });
    document.querySelectorAll(".dashboard-tabs .nav-tab").forEach((button) => {
        button.classList.toggle("active", button.dataset.section === name);
    });
}

function sidebarShell() {
    return document.querySelector(".dashboard-shell");
}

function setSidebar(open) {
    const shell = sidebarShell();
    const toggle = document.querySelector("#sidebarToggle");
    if (!shell) return;
    shell.classList.toggle("sidebar-collapsed", !open);
    shell.classList.toggle("sidebar-open", open);
    if (toggle) toggle.setAttribute("aria-expanded", String(open));
}

function toggleSidebar() {
    const shell = sidebarShell();
    setSidebar(shell?.classList.contains("sidebar-collapsed"));
}

async function loadDashboard() {
    const [categories, foods, orders, sales, coupons, reviews, notifications, expenses, bestSelling, finance] = await Promise.all([
        api("/categories?include_inactive=true"),
        api("/foods?include_inactive=true"),
        api("/orders"),
        api(`/reports/sales?period=${state.reportPeriod}`),
        api("/coupons?include_inactive=true"),
        api("/reviews"),
        api("/notifications"),
        api("/expenses"),
        api("/reports/best-selling"),
        api("/reports/finance"),
    ]);
    state.categories = categories.categories;
    state.foods = foods.foods;
    state.orders = orders.orders;
    state.sales = sales.sales;
    state.coupons = coupons.coupons;
    state.reviews = reviews.reviews;
    state.notifications = notifications.notifications;
    state.expenses = expenses.expenses;
    state.bestSelling = bestSelling.best_selling;
    state.finance = finance.finance;
    renderAll();
}

function renderAll() {
    renderOverviewHero();
    renderOverviewCards();
    renderSystemModules();
    renderOrderPipeline();
    renderSevenDaySalesChart();
    renderTrafficSources();
    renderNewOrdersTable();
    renderPosCategories();
    renderPosFoodGrid();
    renderPosCart();
    renderCategoryOptions();
    renderCategoryTable();
    renderFoodTable();
    renderOrderTable();
    renderCustomerTable();
    renderKitchenBoard();
    renderCouponTable();
    renderReviewTable();
    renderNotificationTable();
    renderExpenseTable();
    renderSalesReport();
    renderBestSellingTable();
    renderFinanceSummary();
}

function renderOverviewHero() {
    const node = document.querySelector("#overviewHeroStats");
    if (!node) return;
    const metrics = dashboardMetrics();
    const stats = [
        { label: "ការបញ្ជាទិញសកម្ម", value: numberLabel(metrics.activeKitchenOrders) },
        { label: "បញ្ជាទិញរួចរាល់", value: numberLabel(metrics.completedOrders) },
        { label: "ប្រាក់ចំណូលសរុប", value: money(metrics.totalRevenue) },
    ];
    node.innerHTML = stats.map((stat) => `
        <div class="overview-hero-stat">
            <strong>${stat.value}</strong>
            <span>${stat.label}</span>
        </div>
    `).join("");
}

function renderSystemModules() {
    const node = document.querySelector(".system-module-grid");
    if (!node) return;
    const modules = [
        { label: "POS Counter", section: "pos", icon: "🧾" },
        { label: "Orders", section: "orders", icon: "📦" },
        { label: "Kitchen & Delivery", section: "kitchen", icon: "🍳" },
        { label: "Foods", section: "menu", icon: "🍔" },
        { label: "Customers", section: "customers", icon: "👥" },
        { label: "Coupons", section: "coupons", icon: "🎟️" },
        { label: "Reviews", section: "reviews", icon: "⭐" },
        { label: "Notifications", section: "notifications", icon: "🔔" },
        { label: "Expenses", section: "expenses", icon: "💰" },
        { label: "Reports", section: "reports", icon: "📊" },
        { label: "Objectives", section: "scope", icon: "🎯" },
    ];
    node.innerHTML = modules.map((module) => `
        <button class="system-module-card" type="button" data-jump="${module.section}">
            <span class="system-module-icon">${module.icon}</span>
            <strong>${module.label}</strong>
        </button>
    `).join("");
}

function renderOrderPipeline() {
    const node = document.querySelector(".order-pipeline");
    if (!node) return;
    const metrics = dashboardMetrics();
    const stages = [
        { label: "Pending", value: state.orders.filter((o) => o.status === "Pending").length, color: "pending" },
        { label: "Preparing", value: state.orders.filter((o) => o.status === "Preparing").length, color: "preparing" },
        { label: "Ready", value: state.orders.filter((o) => o.status === "Ready").length, color: "ready" },
        { label: "Delivering", value: state.orders.filter((o) => o.status === "Delivering").length, color: "delivering" },
        { label: "Completed", value: metrics.completedOrders, color: "completed" },
        { label: "Cancelled", value: state.orders.filter((o) => o.status === "Cancelled").length, color: "cancelled" },
    ];
    node.innerHTML = stages.map((stage) => `
        <article class="pipeline-stage ${stage.color}">
            <span>${stage.label}</span>
            <strong>${numberLabel(stage.value)}</strong>
        </article>
    `).join("");
}

function renderOverviewCards() {
    const activeOrders = state.orders.filter(isActiveOrder);
    const today = todayKey();
    const todayOrders = activeOrders.filter((order) => dateKey(order.created_at) === today);
    const todayRevenue = todayOrders.reduce((sum, order) => sum + Number(order.total || 0), 0);
    const totalCustomers = new Set(activeOrders.map(customerKey).filter(Boolean)).size;
    const activeFoodCount = state.foods.filter((food) => food.status === "Active").length;
    const cards = [
        { label: "អតិថិជនសរុប", value: numberLabel(totalCustomers), color: "blue" },
        { label: "មុខម្ហូបសកម្ម", value: numberLabel(activeFoodCount), color: "green" },
        { label: "ការបញ្ជាទិញថ្ងៃនេះ", value: numberLabel(todayOrders.length), color: "cyan" },
        { label: "ប្រាក់ចំណូលថ្ងៃនេះ", value: money(todayRevenue), color: "yellow" },
    ];

    document.querySelector(".overview-card-grid").innerHTML = cards.map((card) => `
        <article class="overview-stat-card ${card.color}">
            <span>${card.label}</span>
            <strong>${card.value}</strong>
        </article>
    `).join("");
}

function sevenDaySalesRows() {
    const rows = [...state.sales]
        .sort((left, right) => left.day.localeCompare(right.day))
        .slice(-7)
        .map((row) => ({
            day: row.day,
            orders: Number(row.orders || 0),
            revenue: Number(row.revenue || 0),
        }));

    if (!rows.length) {
        const today = new Date(`${todayKey()}T00:00:00`);
        return Array.from({ length: 7 }, (_, index) => {
            const day = new Date(today);
            day.setDate(today.getDate() - (6 - index));
            return { day: day.toISOString().slice(0, 10), orders: 0, revenue: 0 };
        });
    }

    while (rows.length < 7) {
        const firstDay = new Date(`${rows[0].day}T00:00:00`);
        firstDay.setDate(firstDay.getDate() - 1);
        rows.unshift({ day: firstDay.toISOString().slice(0, 10), orders: 0, revenue: 0 });
    }
    return rows;
}

function renderSevenDaySalesChart() {
    const node = document.querySelector(".sales-chart-panel");
    const rows = sevenDaySalesRows();
    const width = 720;
    const height = 250;
    const padX = 34;
    const padY = 26;
    const maxRevenue = Math.max(...rows.map((row) => row.revenue), 0.01);
    const step = (width - padX * 2) / (rows.length - 1);
    const points = rows.map((row, index) => {
        const x = padX + index * step;
        const y = height - padY - (row.revenue / maxRevenue) * (height - padY * 2);
        return { x, y, row };
    });
    const linePoints = points.map((point) => `${point.x},${point.y}`).join(" ");
    const areaPoints = `${padX},${height - padY} ${linePoints} ${width - padX},${height - padY}`;
    const totalRevenue = rows.reduce((sum, row) => sum + row.revenue, 0);

    node.innerHTML = `
        <div class="sales-chart-total">
            <span>Total 7 days</span>
            <strong>${money(totalRevenue)}</strong>
        </div>
        <svg class="sales-line-chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-label="7 day sales chart">
            <polygon class="sales-area" points="${areaPoints}"></polygon>
            <polyline class="sales-line" pathLength="1" points="${linePoints}"></polyline>
            ${points.map((point, index) => `
                <circle class="sales-dot" style="--i:${index}" cx="${point.x}" cy="${point.y}" r="5"></circle>
            `).join("")}
        </svg>
        <div class="sales-chart-axis">
            ${rows.map((row) => `
                <span>
                    <strong>${money(row.revenue)}</strong>
                    <em>${formatShortDate(row.day)}</em>
                </span>
            `).join("")}
        </div>
    `;
}

function renderTrafficSources() {
    const node = document.querySelector(".traffic-source-panel");
    const activeOrders = state.orders.filter(isActiveOrder);
    const baseSources = [
        { label: "Delivery", value: activeOrders.filter((order) => order.order_type === "Delivery").length, color: "#4285f4" },
        { label: "Pickup", value: activeOrders.filter((order) => order.order_type === "Pickup").length, color: "#2dcc89" },
        { label: "Dine In", value: activeOrders.filter((order) => order.order_type === "Dine In").length, color: "#f5a313" },
    ];
    const knownSourceTotal = baseSources.reduce((sum, source) => sum + source.value, 0);
    const otherSource = {
        label: "Other",
        value: Math.max(activeOrders.length - knownSourceTotal, 0),
        color: "#8b55e8",
    };
    const sources = otherSource.value > 0 ? [...baseSources, otherSource] : baseSources;
    const total = sources.reduce((sum, source) => sum + source.value, 0);
    let offset = 0;
    const gradient = total
        ? sources.map((source) => {
            const start = offset;
            const end = offset + (source.value / total) * 360;
            offset = end;
            return `${source.color} ${start}deg ${end}deg`;
        }).join(", ")
        : "#e7ece9 0deg 360deg";

    node.innerHTML = `
        <div class="traffic-donut-wrap">
            <div class="traffic-donut" style="background: conic-gradient(${gradient});">
                <div>
                    <strong>${numberLabel(total)}</strong>
                    <span>Orders</span>
                </div>
            </div>
        </div>
        <div class="traffic-legend">
            ${sources.map((source) => `
                <span>
                    <i style="background:${source.color}"></i>
                    ${source.label}
                    <strong>${numberLabel(source.value)}</strong>
                </span>
            `).join("")}
        </div>
    `;
}

function renderNewOrdersTable() {
    const node = document.querySelector(".new-orders-table");
    const orders = state.orders.slice(0, 6);
    if (!orders.length) {
        node.innerHTML = `<div class="empty">No new orders yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>ល.រ</th>
                    <th>អតិថិជន</th>
                    <th>ទឹកប្រាក់សរុប</th>
                    <th>ស្ថានភាព</th>
                    <th>កាលបរិច្ឆេទ</th>
                </tr>
            </thead>
            <tbody>
                ${orders.map((order) => `
                    <tr>
                        <td>${order.id}</td>
                        <td><strong>${order.customer_name}</strong><br><span>${order.order_code}</span></td>
                        <td>${money(order.total)}</td>
                        <td><span class="badge ${statusClass(order.status)}">${order.status}</span></td>
                        <td>${formatOrderDate(order.created_at)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderRecentOrders() {
    const recent = state.orders.slice(0, 5);
    const node = document.querySelector("#recentOrders");
    if (!recent.length) {
        node.innerHTML = `<div class="empty">No orders yet.</div>`;
        return;
    }
    node.innerHTML = recent.map((order) => `
        <article class="order-card">
            <div class="order-head">
                <div>
                    <h3>${order.order_code}</h3>
                    <p>${order.customer_name} - ${order.phone}</p>
                </div>
                <span class="badge ${statusClass(order.status)}">${order.status}</span>
            </div>
            <div class="food-meta">
                <span>${order.order_type}</span>
                <strong>${money(order.total)}</strong>
            </div>
        </article>
    `).join("");
}

function renderLowStock() {
    const node = document.querySelector("#lowStockList");
    const foods = state.foods
        .filter((food) => food.status === "Active" && Number(food.stock) <= 5)
        .sort((left, right) => left.stock - right.stock);
    if (!foods.length) {
        node.innerHTML = `<div class="empty">All active food has healthy stock.</div>`;
        return;
    }
    node.innerHTML = foods.map((food) => `
        <div class="compact-row">
            <div>
                <strong>${food.name}</strong>
                <span>${food.category_name}</span>
            </div>
            <span class="badge pending">${food.stock} left</span>
        </div>
    `).join("");
}

function activeFoods() {
    return state.foods.filter((food) => food.status === "Active" && Number(food.stock) > 0);
}

function posCartCount() {
    return state.posCart.reduce((sum, item) => sum + item.qty, 0);
}

function posCartTotal() {
    return state.posCart.reduce((sum, item) => sum + item.qty * item.price, 0);
}

function renderPosCategories() {
    const node = document.querySelector("#posCategoryFilters");
    const activeCategories = state.categories.filter((category) => category.status !== "Inactive");
    const categories = [{ id: "all", name: "All" }, ...activeCategories];
    node.innerHTML = categories.map((category) => `
        <button type="button" class="${String(category.id) === String(state.posCategory) ? "active" : ""}"
            data-pos-category="${category.id}">
            <span class="category-chip-icon">${category.name.slice(0, 2).toUpperCase()}</span>
            <span>${category.name}</span>
        </button>
    `).join("");
}

function renderPosFoodGrid() {
    const node = document.querySelector("#posFoodGrid");
    const needle = state.posSearch.toLowerCase();
    const foods = activeFoods().filter((food) => {
        const matchesCategory = state.posCategory === "all" || String(food.category_id) === String(state.posCategory);
        const haystack = `${food.name} ${food.description || ""} ${food.category_name || ""}`.toLowerCase();
        return matchesCategory && haystack.includes(needle);
    });

    if (!foods.length) {
        node.innerHTML = `<div class="empty">No active menu items match this POS filter.</div>`;
        return;
    }

    node.innerHTML = foods.map((food) => {
        const discount = discountPercent(food);
        return `
            <article class="pos-food-card">
                <img src="${food.image || fallbackImage(food.name)}" alt="${food.name}" loading="lazy"
                    onerror="this.src='${fallbackImage(food.name)}'">
                <div>
                    <span>${food.category_name || "Menu"}</span>
                    <h3>${food.name}</h3>
                    <div class="food-meta">
                        <div class="dashboard-price-stack">
                            ${discount ? `<span>${money(originalPrice(food))}</span>` : ""}
                            <strong>${money(food.price)}</strong>
                        </div>
                        <small>${discount ? `${discount}% off` : `${food.stock} left`}</small>
                    </div>
                    <button class="status-btn" type="button" data-pos-add="${food.id}">Add item</button>
                </div>
            </article>
        `;
    }).join("");
}

function renderPosCart() {
    const count = posCartCount();
    const total = posCartTotal();
    document.querySelector("#posItemCount").textContent = `${count} item${count === 1 ? "" : "s"}`;
    document.querySelector("#posTotalItems").textContent = count;
    document.querySelector("#posTotal").textContent = money(total);
    document.querySelector("#posReceiptCode").textContent = state.posReceipt
        ? `Last receipt ${state.posReceipt}`
        : "New POS ticket";

    const node = document.querySelector("#posCartItems");
    if (!state.posCart.length) {
        node.innerHTML = `<div class="empty">Tap a menu item to start a POS sale.</div>`;
        return;
    }

    node.innerHTML = state.posCart.map((item) => `
        <article class="pos-cart-row">
            <div>
                <strong>${item.food_name}</strong>
                <span>${money(item.price)} x ${item.qty}</span>
            </div>
            <div class="qty-control">
                <button class="qty-btn" type="button" title="Decrease" data-pos-dec="${item.food_id}">-</button>
                <strong>${item.qty}</strong>
                <button class="qty-btn" type="button" title="Increase" data-pos-inc="${item.food_id}">+</button>
            </div>
            <strong>${money(item.price * item.qty)}</strong>
        </article>
    `).join("");
}

function addPosItem(foodId) {
    const food = state.foods.find((item) => item.id === Number(foodId));
    if (!food || food.status !== "Active") return;
    const existing = state.posCart.find((item) => item.food_id === food.id);
    const nextQty = existing ? existing.qty + 1 : 1;
    if (nextQty > Number(food.stock)) {
        toast("Stock limit reached for this item");
        return;
    }
    if (existing) {
        existing.qty = nextQty;
    } else {
        state.posCart.push({
            food_id: food.id,
            food_name: food.name,
            price: Number(food.price),
            stock: Number(food.stock),
            qty: 1,
        });
    }
    state.posReceipt = null;
    renderPosCart();
}

function updatePosQty(foodId, delta) {
    const item = state.posCart.find((cartItem) => cartItem.food_id === Number(foodId));
    if (!item) return;
    const nextQty = item.qty + delta;
    if (nextQty < 1) {
        state.posCart = state.posCart.filter((cartItem) => cartItem.food_id !== Number(foodId));
    } else if (nextQty <= item.stock) {
        item.qty = nextQty;
    } else {
        toast("Stock limit reached");
    }
    renderPosCart();
}

function clearPosCart() {
    state.posCart = [];
    state.posReceipt = null;
    renderPosCart();
}

async function checkoutPos(event) {
    event.preventDefault();
    if (!state.posCart.length) {
        toast("Add menu items before completing the POS sale");
        return;
    }

    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    try {
        const data = await api("/orders", {
            method: "POST",
            body: JSON.stringify({
                customer_name: form.get("customer_name") || "",
                phone: form.get("phone") || "",
                address: form.get("address") || "",
                order_type: form.get("order_type") || "",
                payment_method: form.get("payment_method") || "",
                payment_status: "Paid",
                items: state.posCart.map((item) => ({ food_id: item.food_id, qty: item.qty })),
            }),
        });
        state.posCart = [];
        state.posReceipt = data.order.order_code;
        formNode.reset();
        await loadDashboard();
        toast(`POS receipt ${data.order.order_code} created`);
    } catch (error) {
        toast(error.message);
    }
}

function renderCategoryOptions() {
    const select = document.querySelector("#dashboardFoodForm select[name='category_id']");
    const active = state.categories.filter((category) => category.status !== "Inactive");
    select.innerHTML = active.map((category) => `<option value="${category.id}">${category.name}</option>`).join("");
}

function renderCategoryTable() {
    const node = document.querySelector("#dashboardCategoryTable");
    if (!state.categories.length) {
        node.innerHTML = `<div class="empty">No categories.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${state.categories.map((category) => `
                    <tr>
                        <td>
                            <strong>${category.name}</strong><br>
                            <span>${category.description || ""}</span>
                        </td>
                        <td><span class="badge">${category.status}</span></td>
                        <td>
                            <button class="ghost-btn" type="button" data-toggle-category="${category.id}">
                                ${category.status === "Active" ? "Disable" : "Enable"}
                            </button>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderFoodTable() {
    const node = document.querySelector("#dashboardFoodTable");
    const needle = state.foodSearch.toLowerCase();
    const foods = state.foods.filter((food) => {
        const haystack = `${food.name} ${food.description || ""} ${food.category_name || ""}`.toLowerCase();
        return haystack.includes(needle);
    });
    if (!foods.length) {
        node.innerHTML = `<div class="empty">No food items found.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Food</th>
                    <th>Category</th>
                    <th>Price</th>
                    <th>Stock</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${foods.map((food) => {
                    const discount = discountPercent(food);
                    return `
                    <tr>
                        <td><strong>${food.name}</strong><br><span>${food.detail || food.description || ""}</span></td>
                        <td>${food.category_name || "-"}</td>
                        <td>
                            <div class="dashboard-price-stack">
                                ${discount ? `<span>${money(originalPrice(food))}</span>` : ""}
                                <strong>${money(food.price)}</strong>
                                ${discount ? `<em>${discount}% off</em>` : ""}
                            </div>
                        </td>
                        <td>${food.stock}</td>
                        <td><span class="badge">${food.status}</span></td>
                        <td>
                            <div class="row-actions">
                                <button class="ghost-btn" type="button" data-toggle-food="${food.id}">
                                    ${food.status === "Active" ? "Disable" : "Enable"}
                                </button>
                            </div>
                        </td>
                    </tr>
                `;
                }).join("")}
            </tbody>
        </table>
    `;
}

function filteredOrders() {
    if (!state.orderStatus) return state.orders;
    return state.orders.filter((order) => order.status === state.orderStatus);
}

function renderOrderTable() {
    const node = document.querySelector("#dashboardOrderTable");
    const orders = filteredOrders();
    if (!orders.length) {
        node.innerHTML = `<div class="empty">No orders match this filter.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Total</th>
                    <th>Payment</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${orders.map((order) => `
                    <tr>
                        <td><strong>${order.order_code}</strong><br><span>${order.order_type}</span></td>
                        <td>${order.customer_name}<br><span>${order.phone}</span></td>
                        <td>${money(order.total)}</td>
                        <td>${order.payment_method || "Cash"}<br><span>${order.payment_status || "Pending"}</span></td>
                        <td><span class="badge ${statusClass(order.status)}">${order.status}</span></td>
                        <td>
                            <div class="row-actions">
                                <select class="status-select" data-order-select="${order.id}">
                                    ${ORDER_STATUSES.map((status) => `
                                        <option ${status === order.status ? "selected" : ""}>${status}</option>
                                    `).join("")}
                                </select>
                                <button class="status-btn" type="button" data-save-status="${order.id}">Save</button>
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function customerRows() {
    const map = new Map();
    state.orders.forEach((order) => {
        const key = customerKey(order) || `order:${order.id}`;
        const existing = map.get(key) || {
            name: order.customer_name || "Customer",
            phone: order.phone || "-",
            orders: 0,
            total: 0,
            latest: order.created_at,
        };
        existing.orders += 1;
        existing.total += Number(order.total || 0);
        if (String(order.created_at || "") > String(existing.latest || "")) {
            existing.latest = order.created_at;
        }
        map.set(key, existing);
    });
    return [...map.values()].sort((left, right) => String(right.latest || "").localeCompare(String(left.latest || "")));
}

function renderCustomerTable() {
    const node = document.querySelector("#dashboardCustomerTable");
    if (!node) return;
    const customers = customerRows();
    if (!customers.length) {
        node.innerHTML = `<div class="empty">No customers from orders yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Customer</th>
                    <th>Phone</th>
                    <th>Orders</th>
                    <th>Total spent</th>
                    <th>Latest order</th>
                </tr>
            </thead>
            <tbody>
                ${customers.map((customer) => `
                    <tr>
                        <td><strong>${customer.name}</strong></td>
                        <td>${customer.phone}</td>
                        <td>${numberLabel(customer.orders)}</td>
                        <td>${money(customer.total)}</td>
                        <td>${formatOrderDate(customer.latest)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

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
                <h3>${lane}</h3>
                ${orders.length ? orders.map((order) => renderTicket(order)).join("") : `<div class="empty">No ${lane.toLowerCase()} orders.</div>`}
            </section>
        `;
    }).join("");
}

function renderTicket(order) {
    const next = nextStatus(order.status);
    return `
        <article class="ticket">
            <div class="ticket-head">
                <div>
                    <h3>${order.order_code}</h3>
                    <p>${order.customer_name} - ${money(order.total)}</p>
                </div>
                <span class="badge ${statusClass(order.status)}">${order.status}</span>
            </div>
            <p>${order.order_type}${order.delivery_status ? ` - ${order.delivery_status}` : ""}</p>
            <div class="ticket-actions">
                ${next ? `<button class="status-btn" type="button" data-move-order="${order.id}" data-next="${next}">${next}</button>` : ""}
                <button class="status-btn secondary" type="button" data-move-order="${order.id}" data-next="Cancelled">Cancel</button>
            </div>
        </article>
    `;
}

function renderSalesReport() {
    const node = document.querySelector("#salesReportTable");
    if (!state.sales.length) {
        node.innerHTML = `<div class="empty">No sales report data yet.</div>`;
        return;
    }
    const periodLabel = state.reportPeriod === "yearly" ? "Year" : state.reportPeriod === "monthly" ? "Month" : "Date";
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>${periodLabel}</th>
                    <th>Orders</th>
                    <th>Revenue</th>
                </tr>
            </thead>
            <tbody>
                ${state.sales.map((row) => `
                    <tr>
                        <td>${row.day}</td>
                        <td>${row.orders}</td>
                        <td>${money(row.revenue)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderBestSellingTable() {
    const node = document.querySelector("#bestSellingTable");
    if (!node) return;
    if (!state.bestSelling.length) {
        node.innerHTML = `<div class="empty">No best-selling data yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Food</th>
                    <th>Qty Sold</th>
                    <th>Revenue</th>
                    <th>Orders</th>
                </tr>
            </thead>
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
    if (!state.finance) {
        node.innerHTML = `<div class="empty">No finance data yet.</div>`;
        return;
    }
    const f = state.finance;
    const profitClass = f.net_profit >= 0 ? "finance-positive" : "finance-negative";
    node.innerHTML = `
        <div class="finance-summary-grid">
            <div class="finance-stat-card revenue">
                <span>Total Revenue</span>
                <strong>${money(f.total_revenue)}</strong>
            </div>
            <div class="finance-stat-card expense">
                <span>Total Expenses</span>
                <strong>${money(f.total_expenses)}</strong>
            </div>
            <div class="finance-stat-card ${profitClass}">
                <span>Net Profit</span>
                <strong>${money(f.net_profit)}</strong>
            </div>
        </div>
        <div class="finance-expense-breakdown">
            <h4>Expense by Category</h4>
            ${f.expense_by_category.length ? `
                <ul class="finance-expense-list">
                    ${f.expense_by_category.map((cat) => `
                        <li>
                            <span>${cat.category}</span>
                            <strong>${money(cat.total)}</strong>
                        </li>
                    `).join("")}
                </ul>
            ` : `<div class="empty">No expense categories.</div>`}
        </div>
        <div class="finance-recent-expenses">
            <h4>Recent Expenses</h4>
            ${f.recent_expenses.length ? `
                <table>
                    <thead>
                        <tr><th>Title</th><th>Category</th><th>Amount</th></tr>
                    </thead>
                    <tbody>
                        ${f.recent_expenses.map((exp) => `
                            <tr>
                                <td><strong>${exp.title}</strong></td>
                                <td>${exp.category}</td>
                                <td>${money(exp.amount)}</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            ` : `<div class="empty">No recent expenses.</div>`}
        </div>
    `;
}

function renderCouponTable() {
    const node = document.querySelector("#dashboardCouponTable");
    if (!node) return;
    if (!state.coupons.length) {
        node.innerHTML = `<div class="empty">No coupons yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Code</th>
                    <th>Type</th>
                    <th>Value</th>
                    <th>Min Order</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${state.coupons.map((coupon) => `
                    <tr>
                        <td><strong>${coupon.code}</strong><br><span>${coupon.description || ""}</span></td>
                        <td>${coupon.discount_type}</td>
                        <td>${coupon.discount_type === "Percent" ? `${coupon.discount_value}%` : money(coupon.discount_value)}</td>
                        <td>${money(coupon.min_order)}</td>
                        <td><span class="badge ${coupon.status === "Active" ? "" : "cancelled"}">${coupon.status}</span></td>
                        <td>
                            <div class="row-actions">
                                <button class="ghost-btn" type="button" data-toggle-coupon="${coupon.id}">
                                    ${coupon.status === "Active" ? "Disable" : "Enable"}
                                </button>
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderReviewTable() {
    const node = document.querySelector("#dashboardReviewTable");
    if (!node) return;
    if (!state.reviews.length) {
        node.innerHTML = `<div class="empty">No reviews yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Food</th>
                    <th>Customer</th>
                    <th>Rating</th>
                    <th>Comment</th>
                    <th>Date</th>
                </tr>
            </thead>
            <tbody>
                ${state.reviews.map((review) => `
                    <tr>
                        <td><strong>${review.food_name || "-"}</strong></td>
                        <td>${review.user_name || review.user_email || "Anonymous"}</td>
                        <td><span class="badge">${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}</span></td>
                        <td>${review.comment || "-"}</td>
                        <td>${formatOrderDate(review.created_at)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderNotificationTable() {
    const node = document.querySelector("#dashboardNotificationTable");
    if (!node) return;
    if (!state.notifications.length) {
        node.innerHTML = `<div class="empty">No notifications yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Title</th>
                    <th>Message</th>
                    <th>Order</th>
                    <th>Status</th>
                    <th>Date</th>
                </tr>
            </thead>
            <tbody>
                ${state.notifications.map((notif) => `
                    <tr>
                        <td><strong>${notif.title}</strong></td>
                        <td>${notif.message}</td>
                        <td>${notif.order_code || "-"}</td>
                        <td><span class="badge ${notif.is_read ? "completed" : "pending"}">${notif.is_read ? "Read" : "Unread"}</span></td>
                        <td>${formatOrderDate(notif.created_at)}</td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderExpenseTable() {
    const node = document.querySelector("#dashboardExpenseTable");
    if (!node) return;
    if (!state.expenses.length) {
        node.innerHTML = `<div class="empty">No expenses yet.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Title</th>
                    <th>Category</th>
                    <th>Amount</th>
                    <th>Restaurant</th>
                    <th>Date</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${state.expenses.map((expense) => `
                    <tr>
                        <td><strong>${expense.title}</strong><br><span>${expense.note || ""}</span></td>
                        <td>${expense.category}</td>
                        <td>${money(expense.amount)}</td>
                        <td>${expense.restaurant_name || "-"}</td>
                        <td>${formatOrderDate(expense.expense_date)}</td>
                        <td>
                            <div class="row-actions">
                                <button class="ghost-btn" type="button" data-delete-expense="${expense.id}">Delete</button>
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

async function createCoupon(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    try {
        await api("/coupons", {
            method: "POST",
            body: JSON.stringify({
                code: form.get("code"),
                description: form.get("description"),
                discount_type: form.get("discount_type"),
                discount_value: Number(form.get("discount_value")),
                min_order: Number(form.get("min_order") || 0),
                max_discount: form.get("max_discount") ? Number(form.get("max_discount")) : null,
                start_date: form.get("start_date") || null,
                end_date: form.get("end_date") || null,
            }),
        });
        formNode.reset();
        await loadDashboard();
        toast("Coupon saved");
    } catch (error) {
        toast(error.message);
    }
}

async function toggleCoupon(couponId) {
    const coupon = state.coupons.find((item) => item.id === Number(couponId));
    if (!coupon) return;
    try {
        await api(`/coupons/${coupon.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: coupon.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadDashboard();
        toast("Coupon status updated");
    } catch (error) {
        toast(error.message);
    }
}

async function createExpense(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    try {
        await api("/expenses", {
            method: "POST",
            body: JSON.stringify({
                title: form.get("title"),
                category: form.get("category") || "General",
                amount: Number(form.get("amount")),
                note: form.get("note"),
            }),
        });
        formNode.reset();
        await loadDashboard();
        toast("Expense saved");
    } catch (error) {
        toast(error.message);
    }
}

async function deleteExpense(expenseId) {
    try {
        await api(`/expenses/${expenseId}`, { method: "DELETE" });
        await loadDashboard();
        toast("Expense deleted");
    } catch (error) {
        toast(error.message);
    }
}

async function createCategory(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    try {
        await api("/categories", {
            method: "POST",
            body: JSON.stringify({
                name: form.get("name"),
                description: form.get("description"),
            }),
        });
        formNode.reset();
        await loadDashboard();
        toast("Category saved");
    } catch (error) {
        toast(error.message);
    }
}

async function createFood(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    const originalPriceValue = form.get("original_price");
    const foodPayload = {
        category_id: Number(form.get("category_id")),
        name: form.get("name"),
        description: form.get("description"),
        price: Number(form.get("price")),
        discount_percent: Number(form.get("discount_percent") || 0),
        delivery_time: form.get("delivery_time") || "5-20 min",
        stock: Number(form.get("stock")),
        image: form.get("image"),
        detail: form.get("detail"),
    };
    if (originalPriceValue) foodPayload.original_price = Number(originalPriceValue);

    try {
        await api("/foods", {
            method: "POST",
            body: JSON.stringify(foodPayload),
        });
        formNode.reset();
        await loadDashboard();
        toast("Food saved");
    } catch (error) {
        toast(error.message);
    }
}

async function toggleFood(foodId) {
    const food = state.foods.find((item) => item.id === Number(foodId));
    if (!food) return;
    try {
        await api(`/foods/${food.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: food.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadDashboard();
        toast("Food status updated");
    } catch (error) {
        toast(error.message);
    }
}

async function toggleCategory(categoryId) {
    const category = state.categories.find((item) => item.id === Number(categoryId));
    if (!category) return;
    try {
        await api(`/categories/${category.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: category.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadDashboard();
        toast("Category status updated");
    } catch (error) {
        toast(error.message);
    }
}

async function updateOrderStatus(orderId, status) {
    try {
        await api(`/orders/${orderId}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status }),
        });
        await loadDashboard();
        toast(`Order moved to ${status}`);
    } catch (error) {
        toast(error.message);
    }
}

function wireEvents() {
    document.querySelectorAll(".dashboard-tabs .nav-tab").forEach((button) => {
        button.addEventListener("click", () => {
            showSection(button.dataset.section);
            if (window.matchMedia("(max-width: 1099px)").matches) {
                setSidebar(false);
            }
        });
    });
    document.querySelectorAll("[data-jump]").forEach((button) => {
        button.addEventListener("click", () => showSection(button.dataset.jump));
    });
    document.querySelector("#sidebarToggle")?.addEventListener("click", toggleSidebar);
    document.querySelector("#sidebarScrim")?.addEventListener("click", () => setSidebar(false));
    document.querySelector("#refreshDashboardBtn").addEventListener("click", loadDashboard);
    document.querySelector("#refreshKitchenBoardBtn")?.addEventListener("click", loadDashboard);
    document.querySelector("#dashboardCategoryForm").addEventListener("submit", createCategory);
    document.querySelector("#dashboardFoodForm").addEventListener("submit", createFood);
    document.querySelector("#posFoodSearch").addEventListener("input", (event) => {
        state.posSearch = event.target.value;
        renderPosFoodGrid();
    });
    document.querySelector("#posCategoryFilters").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-pos-category]");
        if (!button) return;
        state.posCategory = button.dataset.posCategory;
        renderPosCategories();
        renderPosFoodGrid();
    });
    document.querySelector("#posFoodGrid").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-pos-add]");
        if (button) addPosItem(button.dataset.posAdd);
    });
    document.querySelector("#posCartItems").addEventListener("click", (event) => {
        const inc = event.target.closest("button[data-pos-inc]");
        const dec = event.target.closest("button[data-pos-dec]");
        if (inc) updatePosQty(inc.dataset.posInc, 1);
        if (dec) updatePosQty(dec.dataset.posDec, -1);
    });
    document.querySelector("#posCheckoutForm").addEventListener("submit", checkoutPos);
    document.querySelector("#posClearBtn").addEventListener("click", clearPosCart);
    document.querySelector("#dashboardFoodSearch").addEventListener("input", (event) => {
        state.foodSearch = event.target.value;
        renderFoodTable();
    });
    document.querySelector("#orderStatusFilter").addEventListener("change", (event) => {
        state.orderStatus = event.target.value;
        renderOrderTable();
    });
    document.querySelector("#dashboardFoodTable").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-toggle-food]");
        if (button) toggleFood(button.dataset.toggleFood);
    });
    document.querySelector("#dashboardCategoryTable").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-toggle-category]");
        if (button) toggleCategory(button.dataset.toggleCategory);
    });
    document.querySelector("#dashboardOrderTable").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-save-status]");
        if (!button) return;
        const select = document.querySelector(`[data-order-select="${button.dataset.saveStatus}"]`);
        updateOrderStatus(button.dataset.saveStatus, select.value);
    });
    document.querySelector("#dashboardKitchenBoard").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-move-order]");
        if (button) updateOrderStatus(button.dataset.moveOrder, button.dataset.next);
    });
    document.querySelector("#dashboardCouponForm")?.addEventListener("submit", createCoupon);
    document.querySelector("#dashboardExpenseForm")?.addEventListener("submit", createExpense);
    document.querySelector("#dashboardCouponTable")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-toggle-coupon]");
        if (button) toggleCoupon(button.dataset.toggleCoupon);
    });
    document.querySelector("#dashboardExpenseTable")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-delete-expense]");
        if (button) deleteExpense(button.dataset.deleteExpense);
    });
    document.querySelector(".report-period-tabs")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-period]");
        if (!button) return;
        state.reportPeriod = button.dataset.period;
        document.querySelectorAll(".report-period-tabs button").forEach((btn) => {
            btn.classList.toggle("active", btn === button);
        });
        loadDashboard();
    });
}

async function init() {
    if (!hasDashboardAccess(state.user)) {
        window.location.href = "/login";
        return;
    }

    wireEvents();
    try {
        await loadDashboard();
    } catch (error) {
        toast(error.message);
    }
}

init();
