/**
 * Shared dashboard utilities - loaded by every dashboard page.
 */
const API = "/api";

if (localStorage.getItem("dashboard-theme") === "dark") {
    document.documentElement.classList.add("dark-mode");
}

const state = {
    user: JSON.parse(localStorage.getItem("of_user") || "null"),
    categories: [], foods: [], orders: [], coupons: [], banners: [], reviews: [],
    notifications: [], expenses: [], restaurants: [], drivers: [], payoutRequests: [],
    sales: [], bestSelling: [], finance: null, reportOverview: null, settings: null, reportPeriod: "daily", financeTrackingPeriod: "today",
};

let dashboardRealtimeTimer = null;
let dashboardRealtimePrimed = false;
let dashboardRealtimeLastTotal = 0;
let dashboardBellRingTimer = null;
let dashboardBellRingingUntil = 0;
let dashboardNotificationAudioContext = null;
let dashboardNotificationAudioUnlocked = false;

function unlockDashboardNotificationAudio() {
    dashboardNotificationAudioUnlocked = true;
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (AudioContextCtor && !dashboardNotificationAudioContext) dashboardNotificationAudioContext = new AudioContextCtor();
        if (dashboardNotificationAudioContext?.state === "suspended") dashboardNotificationAudioContext.resume().catch(() => {});
        window.speechSynthesis?.getVoices?.();
    } catch (error) {
        console.warn("Dashboard audio unlock failed:", error);
    }
}

["pointerdown", "keydown", "touchstart"].forEach((eventName) => {
    window.addEventListener(eventName, unlockDashboardNotificationAudio, { once: true, passive: true });
});

function preloadDashboardNotificationAudio() {
    [
        "/static/audio/restaurant-new-order-km.ogg?v=ratan-male-2",
        "/static/audio/restaurant-no-delivery-km.ogg?v=ratan-male-2",
        "/static/audio/delivery-order-ready-km.ogg?v=ratan-male-2",
        "/static/audio/notification.ogg",
    ].forEach((src) => {
        const audio = new Audio(src);
        audio.preload = "auto";
        audio.load();
    });
}

document.addEventListener("DOMContentLoaded", preloadDashboardNotificationAudio);

function normalizeRole(role) {
    return String(role || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function dashboardRouteForUser(user = state.user) {
    const role = normalizeRole(user?.role_name);
    if (role === "admin") return "/dashboard";
    if (role === "restaurant") return "/restaurant/dashboard";
    if (role === "customer") return "/customer/dashboard";
    if (role === "delivery staff" || role === "delivery") return "/delivery/orders";
    return "/";
}

function isProtectedDashboardPath(path = window.location.pathname) {
    const cleanPath = cleanDashboardPath(path);
    return cleanPath === "/dashboard"
        || cleanPath.startsWith("/dashboard/")
        || cleanPath === "/restaurant"
        || cleanPath.startsWith("/restaurant/")
        || cleanPath === "/delivery"
        || cleanPath.startsWith("/delivery/");
}

function ensureDashboardLogin() {
    if (state.user || !isProtectedDashboardPath()) return true;
    window.location.replace(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    return false;
}

function checkAccess(requiredRoles = []) {
    if (!state.user) { window.location.href = "/login"; return false; }
    if (!enforceDashboardRouteSeparation()) return false;
    const allowedRoles = requiredRoles.map(normalizeRole);
    if (allowedRoles.length && !allowedRoles.includes(normalizeRole(state.user.role_name))) {
        window.location.href = dashboardRouteForUser(state.user);
        return false;
    }
    return true;
}

async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = localStorage.getItem("of_access_token");
    if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
    const user = state.user || JSON.parse(localStorage.getItem("of_user") || "null");
    if (user?.role_name && !headers["X-User-Role"]) headers["X-User-Role"] = user.role_name;
    if ((user?.id || user?._id) && !headers["X-User-Id"]) headers["X-User-Id"] = user.id || user._id;
    Object.keys(headers).forEach((key) => {
        if (headers[key] === undefined || headers[key] === null) delete headers[key];
    });
    if (options.body && !(options.body instanceof FormData)) { headers["Content-Type"] = "application/json"; }
    const response = await fetch(`${API}${path}`, { ...options, headers });
    const text = await response.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch (error) { throw new Error(`API error for ${path}`); }
    if (!response.ok || data.success === false) { throw new Error(data.error || data.detail || "Request failed"); }
    return data;
}

async function downloadAuthorizedFile(path, filename) {
    const headers = {};
    const token = localStorage.getItem("of_access_token");
    if (token) headers.Authorization = `Bearer ${token}`;
    const user = state.user || JSON.parse(localStorage.getItem("of_user") || "null");
    if (user?.role_name) headers["X-User-Role"] = user.role_name;
    if (user?.id || user?._id) headers["X-User-Id"] = user.id || user._id;

    const response = await fetch(`${API}${path}`, { headers });
    if (!response.ok) {
        let message = "Download failed";
        try {
            const data = await response.json();
            message = data.error || data.detail || message;
        } catch (error) {}
        throw new Error(message);
    }

    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function bindAuthorizedDownload(link, path, filename) {
    if (!link) return;
    link.href = `${API}${path}`;
    link.setAttribute("download", filename);
    link.onclick = async (event) => {
        event.preventDefault();
        try {
            await downloadAuthorizedFile(path, filename);
        } catch (error) {
            toast(error.message);
        }
    };
}

function toast(message) {
    const node = document.querySelector("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 3000);
}

function money(value) { return `$${Number(value || 0).toFixed(2)}`; }
function numberLabel(value) { return Number(value || 0).toLocaleString(); }
function formatOrderDate(value) {
    if (!value) return "-";
    const date = new Date(value);
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
function statusClass(status) { return String(status || "").toLowerCase().replace(/\s+/g, "-"); }
function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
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

const ADMIN_TO_RESTAURANT_ROUTES = {
    "/dashboard/foods/categories": "/restaurant/menu/categories",
    "/dashboard/foods/insert": "/restaurant/menu/insert",
    "/dashboard/foods/update": "/restaurant/menu/update",
    "/dashboard/foods": "/restaurant/menu",
    "/dashboard/orders": "/restaurant/orders",
    "/dashboard/buyer-history": "/restaurant/buyer-history",
    "/dashboard/pending-orders": "/restaurant/pending-orders",
    "/dashboard/coupons/create": "/restaurant/coupons",
    "/dashboard/coupons/update": "/restaurant/coupons",
    "/dashboard/coupons": "/restaurant/coupons",
    "/dashboard/reviews/feedback": "/restaurant/reviews/feedback",
    "/dashboard/reviews/complaints": "/restaurant/reviews/complaints",
    "/dashboard/reviews/delivery": "/restaurant/reviews/delivery",
    "/dashboard/reviews/restaurant": "/restaurant/reviews/restaurant",
    "/dashboard/reviews/food": "/restaurant/reviews/food",
    "/dashboard/reviews": "/restaurant/reviews",
    "/dashboard/reports": "/restaurant/reports",
    "/dashboard/finance-tracking": "/restaurant/finance-tracking",
    "/dashboard/food-analysis": "/restaurant/food-analysis",
};

const RESTAURANT_TO_ADMIN_ROUTES = {
    "/restaurant/menu/categories": "/dashboard/foods/categories",
    "/restaurant/menu/insert": "/dashboard/foods/insert",
    "/restaurant/menu/update": "/dashboard/foods/update",
    "/restaurant/menu": "/dashboard/foods",
    "/restaurant/orders": "/dashboard/orders",
    "/restaurant/buyer-history": "/dashboard/buyer-history",
    "/restaurant/pending-orders": "/dashboard/pending-orders",
    "/restaurant/coupons": "/dashboard/coupons",
    "/restaurant/reviews/feedback": "/dashboard/reviews/feedback",
    "/restaurant/reviews/complaints": "/dashboard/reviews/complaints",
    "/restaurant/reviews/delivery": "/dashboard/reviews/delivery",
    "/restaurant/reviews/restaurant": "/dashboard/reviews/restaurant",
    "/restaurant/reviews/food": "/dashboard/reviews/food",
    "/restaurant/reviews": "/dashboard/reviews",
    "/restaurant/reports": "/dashboard/reports",
    "/restaurant/finance-tracking": "/dashboard/finance-tracking",
    "/restaurant/food-analysis": "/dashboard/food-analysis",
};

function cleanDashboardPath(path = window.location.pathname) {
    return path.replace(/\/$/, "") || "/";
}

function mapDashboardRoute(routeMap, path = window.location.pathname, search = window.location.search, hash = window.location.hash) {
    const cleanPath = cleanDashboardPath(path);
    const match = Object.entries(routeMap)
        .sort((left, right) => right[0].length - left[0].length)
        .find(([source]) => cleanPath === source || cleanPath.startsWith(`${source}/`));
    if (!match) return "";
    const [source, target] = match;
    const suffix = cleanPath.slice(source.length);
    return `${target}${suffix}${search || ""}${hash || ""}`;
}

function dashboardPathForCurrentRole(href) {
    const role = dashboardUserRole();
    const url = new URL(href, window.location.origin);
    if (role === "restaurant") {
        return mapDashboardRoute(ADMIN_TO_RESTAURANT_ROUTES, url.pathname, url.search, url.hash) || href;
    }
    if (role === "admin") {
        return mapDashboardRoute(RESTAURANT_TO_ADMIN_ROUTES, url.pathname, url.search, url.hash) || href;
    }
    return href;
}

function enforceDashboardRouteSeparation() {
    const role = dashboardUserRole();
    if (!role) return true;

    const path = cleanDashboardPath();
    let target = "";
    if (role === "restaurant") {
        target = mapDashboardRoute(ADMIN_TO_RESTAURANT_ROUTES);
        if (!target && (path === "/dashboard" || path.startsWith("/dashboard/"))) {
            target = `/restaurant/dashboard${window.location.search || ""}${window.location.hash || ""}`;
        }
    } else if (role === "admin") {
        target = mapDashboardRoute(RESTAURANT_TO_ADMIN_ROUTES);
        if (!target && (path === "/restaurant" || path.startsWith("/restaurant/"))) {
            target = `/dashboard${window.location.search || ""}${window.location.hash || ""}`;
        }
    } else if (role === "delivery" || role === "delivery staff") {
        if (path === "/dashboard" || path.startsWith("/dashboard/") || path === "/restaurant" || path.startsWith("/restaurant/")) {
            target = `/delivery/orders${window.location.search || ""}${window.location.hash || ""}`;
        }
    } else if (role === "customer") {
        if (path === "/dashboard" || path.startsWith("/dashboard/") || path === "/restaurant" || path.startsWith("/restaurant/") || path === "/delivery" || path.startsWith("/delivery/")) {
            target = `/customer/dashboard${window.location.search || ""}${window.location.hash || ""}`;
        }
    }

    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (target && target !== current) {
        window.location.replace(target);
        return false;
    }
    return true;
}

function rewriteDashboardLinksForRole(root = document) {
    if (dashboardUserRole() !== "restaurant") return;
    root.querySelectorAll('a[href^="/dashboard/"]').forEach((link) => {
        const currentHref = link.getAttribute("href");
        const nextHref = dashboardPathForCurrentRole(currentHref);
        if (nextHref && nextHref !== currentHref) {
            link.setAttribute("href", nextHref);
        }
    });
}

function bindDashboardRouteLinks() {
    if (document.documentElement.dataset.dashboardRouteLinksBound === "true") return;
    document.documentElement.dataset.dashboardRouteLinksBound = "true";
    document.addEventListener("click", (event) => {
        const link = event.target.closest('a[href^="/dashboard/"]');
        if (!link || dashboardUserRole() !== "restaurant") return;
        const target = dashboardPathForCurrentRole(link.getAttribute("href"));
        if (!target || target === link.getAttribute("href")) return;
        event.preventDefault();
        window.location.href = target;
    });
}

const dashboardNavigation = [
    { label: "ផ្ទាំងគ្រប់គ្រង", href: "/dashboard", icon: "fa-gauge-high", paths: ["/dashboard"] },
    { label: "របាយការណ៍វិភាគមុខម្ហូប", href: "/dashboard/food-analysis", icon: "fa-chart-pie", paths: ["/dashboard/food-analysis"] },
    { label: "របាយការណ៍លក់", href: "/dashboard/reports", icon: "fa-chart-line", paths: ["/dashboard/reports"] },
    { label: "ចំណូល និងចំណាយ", href: "/dashboard/finance-tracking", icon: "fa-scale-balanced", paths: ["/dashboard/finance-tracking"] },
    { label: "ប្រភេទអាហារ", href: "/dashboard/foods/categories", icon: "fa-tags", paths: ["/dashboard/foods/categories"] },
    { label: "ផលិតផល", href: "/dashboard/foods", icon: "fa-cube", paths: ["/dashboard/foods", "/dashboard/foods/insert", "/dashboard/foods/update"] },
    { label: "ការបញ្ជាទិញ", href: "/dashboard/orders", icon: "fa-clipboard-list", paths: ["/dashboard/orders"] },
    { label: "ដកលុយអ្នកដឹក", href: "/dashboard/cashouts", icon: "fa-money-bill-transfer", paths: ["/dashboard/cashouts"] },
    { label: "Delivery Failures", href: "/dashboard/delivery-failures", icon: "fa-triangle-exclamation", paths: ["/dashboard/delivery-failures"] },
    { label: "Promo Code / Coupon", href: "/dashboard/coupons", icon: "fa-ticket", paths: ["/dashboard/coupons", "/dashboard/coupons/create", "/dashboard/coupons/update"] },
    { label: "Banner / Slider", href: "/dashboard/banners", icon: "fa-images", paths: ["/dashboard/banners"] },
    {
        label: "គ្រប់គ្រងអតិថិជន",
        icon: "fa-users",
        paths: [
            "/dashboard/reviews",
            "/dashboard/buyer-history",
            "/dashboard/pending-orders"
        ],
        children: [
            { label: "ប្រវត្តិអ្នកទីញទាំងអស់", href: "/dashboard/buyer-history", icon: "fa-history", paths: ["/dashboard/buyer-history"] },
            { label: "ប្រវត្តិកំពុងបញ្ជាទិញ", href: "/dashboard/pending-orders", icon: "fa-spinner", paths: ["/dashboard/pending-orders"] },
            { label: "Review អតិថិជន", href: "/dashboard/reviews", icon: "fa-star", paths: ["/dashboard/reviews"] }
        ]
    },
    {
        label: "គ្រប់គ្រងអ្នកប្រើប្រាស់ផ្សេងៗ",
        icon: "fa-users-cog",
        paths: [
            "/dashboard/users/staff",
            "/dashboard/users/delivery",
            "/dashboard/users/restaurants",
        ],
        children: [
            { label: "បុគ្គលិក", href: "/dashboard/users/staff", icon: "fa-user-tie", paths: ["/dashboard/users/staff"] },
            { label: "អ្នកដឹកជញ្ជូន", href: "/dashboard/users/delivery", icon: "fa-motorcycle", paths: ["/dashboard/users/delivery"] },
            { label: "ម្ចាស់ភោជនីយដ្ឋាន", href: "/dashboard/users/restaurants", icon: "fa-store", paths: ["/dashboard/users/restaurants"] },
        ],
    },
    {
        label: "Review & Feedback",
        icon: "fa-star-half-alt",
        paths: [
            "/dashboard/reviews/food",
            "/dashboard/reviews/restaurant",
            "/dashboard/reviews/delivery",
            "/dashboard/reviews/feedback",
            "/dashboard/reviews/complaints",
        ],
        children: [
            { label: "ការវាយតម្លៃម្ហូប", href: "/dashboard/reviews/food", icon: "fa-star", paths: ["/dashboard/reviews/food"] },
            { label: "ការវាយតម្លៃភោជនីយដ្ឋាន", href: "/dashboard/reviews/restaurant", icon: "fa-store", paths: ["/dashboard/reviews/restaurant"] },
            { label: "ការវាយតម្លៃអ្នកដឹកជញ្ជូន", href: "/dashboard/reviews/delivery", icon: "fa-truck-fast", paths: ["/dashboard/reviews/delivery"] },
            { label: "មតិរបស់អតិថិជន", href: "/dashboard/reviews/feedback", icon: "fa-comment-dots", paths: ["/dashboard/reviews/feedback"] },
            { label: "បណ្ដឹងរបស់អតិថិជន", href: "/dashboard/reviews/complaints", icon: "fa-triangle-exclamation", paths: ["/dashboard/reviews/complaints"] },
        ],
    },
    {
        label: "សកម្មភាពបុគ្គលិក",
        icon: "fa-clipboard-user",
        paths: [
            "/dashboard/staff/login-history",
            "/dashboard/staff/activity-history",
            "/dashboard/staff/working-hours",
            "/dashboard/staff/status",
        ],
        children: [
            { label: "ប្រវត្តិ Login", href: "/dashboard/staff/login-history", icon: "fa-sign-in-alt", paths: ["/dashboard/staff/login-history"] },
            { label: "ប្រវត្តិ Insert / Update / Delete", href: "/dashboard/staff/activity-history", icon: "fa-history", paths: ["/dashboard/staff/activity-history"] },
            { label: "ម៉ោងធ្វើការ", href: "/dashboard/staff/working-hours", icon: "fa-clock", paths: ["/dashboard/staff/working-hours"] },
            { label: "ស្ថានភាព Active / Inactive", href: "/dashboard/staff/status", icon: "fa-toggle-on", paths: ["/dashboard/staff/status"] },
        ],
    },
    { label: "មើលគេហទំព័រ", href: "/", icon: "fa-house" },
    { label: "ចាកចេញ", href: "#", icon: "fa-right-from-bracket", action: "logout" },
];

const restaurantNavigation = [
    { label: "ផ្ទាំងហាង", href: "/restaurant/dashboard", icon: "fa-gauge-high", paths: ["/restaurant/dashboard"] },
    { label: "គ្រប់គ្រង Menu", href: "/restaurant/menu", icon: "fa-burger", paths: ["/restaurant/menu", "/restaurant/menu/insert", "/restaurant/menu/update"] },
    { label: "ប្រភេទម្ហូប", href: "/restaurant/menu/categories", icon: "fa-tags", paths: ["/restaurant/menu/categories"] },
    { label: "Order ការបញ្ជាទិញ", href: "/restaurant/orders", icon: "fa-clipboard-list", paths: ["/restaurant/orders"] },
    {
        label: "របាយការណ៍ហាង",
        icon: "fa-chart-line",
        paths: [
            "/restaurant/reports",
            "/restaurant/food-analysis"
        ],
        children: [
            { label: "របាយការណ៍លក់", href: "/restaurant/reports", icon: "fa-chart-bar", paths: ["/restaurant/reports"] },
            { label: "របាយការណ៍វិភាគមុខម្ហូប", href: "/restaurant/food-analysis", icon: "fa-chart-pie", paths: ["/restaurant/food-analysis"] }
        ]
    },
    {
        label: "គ្រប់គ្រងអតិថិជន",
        icon: "fa-users",
        paths: [
            "/restaurant/reviews",
            "/restaurant/buyer-history",
            "/restaurant/pending-orders"
        ],
        children: [
            { label: "ប្រវត្តិអ្នកទីញទាំងអស់", href: "/restaurant/buyer-history", icon: "fa-history", paths: ["/restaurant/buyer-history"] },
            { label: "ប្រវត្តិកំពុងបញ្ជាទិញ", href: "/restaurant/pending-orders", icon: "fa-spinner", paths: ["/restaurant/pending-orders"] },
            { label: "Review អតិថិជន", href: "/restaurant/reviews", icon: "fa-star", paths: ["/restaurant/reviews"] }
        ]
    },
    { label: "Promo Code", href: "/restaurant/coupons", icon: "fa-ticket", paths: ["/restaurant/coupons"] },
    {
        label: "Review & Feedback",
        icon: "fa-star-half-alt",
        paths: [
            "/restaurant/reviews/food",
            "/restaurant/reviews/restaurant",
            "/restaurant/reviews/delivery",
            "/restaurant/reviews/feedback",
            "/restaurant/reviews/complaints",
        ],
        children: [
            { label: "ការវាយតម្លៃម្ហូប", href: "/restaurant/reviews/food", icon: "fa-star", paths: ["/restaurant/reviews/food"] },
            { label: "ការវាយតម្លៃភោជនីយដ្ឋាន", href: "/restaurant/reviews/restaurant", icon: "fa-store", paths: ["/restaurant/reviews/restaurant"] },
            { label: "ការវាយតម្លៃអ្នកដឹកជញ្ជូន", href: "/restaurant/reviews/delivery", icon: "fa-truck-fast", paths: ["/restaurant/reviews/delivery"] },
            { label: "មតិរបស់អតិថិជន", href: "/restaurant/reviews/feedback", icon: "fa-comment-dots", paths: ["/restaurant/reviews/feedback"] },
            { label: "បណ្ដឹងរបស់អតិថិជន", href: "/restaurant/reviews/complaints", icon: "fa-triangle-exclamation", paths: ["/restaurant/reviews/complaints"] },
        ],
    },
    { label: "បង្កើតរបាយការណ៍", href: "/restaurant/reports", icon: "fa-chart-line", paths: ["/restaurant/reports"] },
    { label: "ចំណូល និងចំណាយ", href: "/restaurant/finance-tracking", icon: "fa-scale-balanced", paths: ["/restaurant/finance-tracking"] },
    { label: "វិភាគមុខម្ហូប", href: "/restaurant/food-analysis", icon: "fa-chart-pie", paths: ["/restaurant/food-analysis"] },
    { label: "មើលគេហទំព័រ", href: "/", icon: "fa-house" },
    { label: "ចាកចេញ", href: "#", icon: "fa-right-from-bracket", action: "logout" },
];

function dashboardUserRole() {
    return normalizeRole(state.user?.role_name);
}

function isRestaurantModulePath() {
    const path = window.location.pathname.replace(/\/$/, "") || "/";
    return [
        "/restaurant/dashboard",
        "/restaurant/menu",
        "/restaurant/menu/insert",
        "/restaurant/menu/update",
        "/restaurant/menu/categories",
        "/restaurant/orders",
        "/restaurant/coupons",
        "/restaurant/reviews",
        "/restaurant/reports",
        "/restaurant/finance-tracking",
        "/restaurant/food-analysis",
    ].some((modulePath) => path === modulePath || path.startsWith(`${modulePath}/`));
}

function isRestaurantDashboardContext() {
    return isRestaurantModulePath() || dashboardUserRole() === "restaurant";
}

function dashboardNavigationForUser() {
    return isRestaurantDashboardContext() ? restaurantNavigation : dashboardNavigation;
}

function applyDashboardRoleContext() {
    document.body.classList.toggle("restaurant-dashboard-context", isRestaurantDashboardContext());
    if (isRestaurantDashboardContext()) {
        document.body.classList.add("dashboard-body");
        document.body.dataset.roleDashboard = "Restaurant";
        document.title = document.title
            .replace("GROUP3 Admin", "storfoode Restaurant")
            .replace("Admin", "Restaurant");
    }
}

function alignRestaurantModuleShell() {
    if (!isRestaurantDashboardContext()) return;

    const shell = document.querySelector(".role-shell");
    if (!shell) return;

    document.body.classList.add("dashboard-body");
    shell.classList.add("dashboard-shell", "sidebar-open");

    const sidebar = shell.querySelector(".role-sidebar");
    sidebar?.classList.add("dashboard-sidebar");

    const brand = sidebar?.querySelector(".role-brand");
    brand?.classList.add("brand");

    const nav = sidebar?.querySelector(".role-nav");
    if (nav) {
        nav.classList.remove("role-nav");
        nav.classList.add("nav-tabs", "dashboard-tabs", "dashboard-nav-tree");
    }

    const footer = sidebar?.querySelector(".role-sidebar-footer");
    if (footer) footer.hidden = true;

    const main = shell.querySelector(".role-main");
    main?.classList.add("dashboard-main");

    const header = main?.querySelector(".role-header");
    header?.classList.add("dashboard-header");
    header?.querySelector(".role-kicker")?.classList.add("dashboard-kicker");
}

function isDashboardNavItemActive(item, currentPath) {
    return (item.paths || []).some((path) => {
        const cleanPath = path.split("#")[0];
        return currentPath === path || currentPath === cleanPath;
    });
}

function isDashboardNavGroupActive(item, currentPath) {
    return isDashboardNavItemActive(item, currentPath)
        || (item.children || []).some((child) => isDashboardNavItemActive(child, currentPath));
}

function dashboardNavGroupId(title) {
    return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function dashboardNavItemHtml(item, active, isRoleSidebar, extraClass = "") {
    if (isRoleSidebar) {
        const activeClass = active ? "active" : "";
        const content = `<i class="fas ${item.icon}" aria-hidden="true"></i> ${escapeHtml(item.label)}`;
        if (!item.href) return `<a href="#" class="disabled ${extraClass}">${content}</a>`;
        if (item.action) return `<a class="${extraClass}" href="${item.href}" data-dashboard-action="${item.action}">${content}</a>`;
        return `<a class="${activeClass} ${extraClass}" href="${item.href}">${content}</a>`;
    }

    const activeClass = active ? " active" : "";
    const className = `nav-tab${activeClass}${extraClass ? ` ${extraClass}` : ""}`;
    const content = `
        <span class="nav-icon"><i class="fas ${item.icon}" aria-hidden="true"></i></span>
        <span class="nav-label">${escapeHtml(item.label)}</span>
        <span class="nav-arrow"><i class="fas fa-chevron-right" aria-hidden="true"></i></span>
    `;
    if (!item.href) return `<span class="${className} dashboard-nav-disabled">${content}</span>`;
    if (item.action) return `<a class="${className}" href="${item.href}" data-dashboard-action="${item.action}">${content}</a>`;
    return `<a class="${className}" href="${item.href}"${active ? ' aria-current="page"' : ""}>${content}</a>`;
}

function dashboardNavGroupHtml(item, currentPath, isRoleSidebar) {
    const groupActive = isDashboardNavGroupActive(item, currentPath);
    const groupId = `dashboard-nav-group-${dashboardNavGroupId(item.label) || "group"}`;
    const childrenHtml = (item.children || []).map((child) => {
        const active = isDashboardNavItemActive(child, currentPath);
        return dashboardNavItemHtml(child, active, isRoleSidebar);
    }).join("");

    if (isRoleSidebar) {
        return `
            <div class="nav-group${groupActive ? " open" : ""}">
                <div class="nav-group-header" role="button" tabindex="0" aria-expanded="${groupActive}" aria-controls="${groupId}">
                    <span><i class="fas ${item.icon}" aria-hidden="true"></i> ${escapeHtml(item.label)}</span>
                    <i class="fas fa-chevron-down toggle-icon" aria-hidden="true"></i>
                </div>
                <div id="${groupId}" class="nav-group-items">${childrenHtml}</div>
            </div>
        `;
    }

    return `
        <div class="dashboard-nav-group${groupActive ? " open" : ""}">
            <button class="dashboard-nav-group-toggle" type="button" aria-expanded="${groupActive}" aria-controls="${groupId}">
                <span class="dashboard-nav-group-label">
                    <span class="nav-icon"><i class="fas ${item.icon}" aria-hidden="true"></i></span>
                    <span>${escapeHtml(item.label)}</span>
                </span>
                <span class="dashboard-nav-caret"><i class="fas fa-chevron-right" aria-hidden="true"></i></span>
            </button>
            <div id="${groupId}" class="dashboard-nav-items">
                <div class="dashboard-nav-items-inner">${childrenHtml}</div>
            </div>
        </div>
    `;
}

function renderDashboardBrand() {
    const brand = document.querySelector(".dashboard-sidebar .brand");
    if (!brand) return;
    if (isRestaurantDashboardContext()) {
        brand.innerHTML = `
            <div class="brand-logo">
                <i class="fas fa-store" aria-hidden="true"></i>
            </div>
            <div class="brand-text">
                <strong>storfoode</strong>
                <small>ផ្ទាំងភោជនីយដ្ឋាន</small>
            </div>
        `;
        return;
    }
    brand.innerHTML = `
        <div class="brand-logo">
            <span aria-hidden="true">G3</span>
        </div>
        <div class="brand-text">
            <strong>GROUP3 Admin</strong>
            <small>ផ្ទាំងរដ្ឋបាល</small>
        </div>
    `;
}

function ensureAdminRoleNavCouponLink(nav, currentPath) {
    if (!nav || dashboardUserRole() !== "admin" || isRestaurantDashboardContext()) return;

    const existingFailureLink = nav.querySelector('a[href="/dashboard/delivery-failures"]');
    if (existingFailureLink) {
        existingFailureLink.classList.toggle("active", currentPath.startsWith("/dashboard/delivery-failures"));
    } else {
        const failureLink = document.createElement("a");
        failureLink.href = "/dashboard/delivery-failures";
        failureLink.innerHTML = '<i class="fas fa-triangle-exclamation" aria-hidden="true"></i> Delivery Failures';
        if (currentPath.startsWith("/dashboard/delivery-failures")) failureLink.classList.add("active");
        const ordersLink = nav.querySelector('a[href="/dashboard/orders"]');
        if (ordersLink) {
            ordersLink.insertAdjacentElement("afterend", failureLink);
        } else {
            nav.appendChild(failureLink);
        }
    }

    const existingCouponLink = nav.querySelector('a[href^="/dashboard/coupons"]');
    if (existingCouponLink) {
        existingCouponLink.classList.toggle("active", currentPath.startsWith("/dashboard/coupons"));
    } else {
        const couponLink = document.createElement("a");
        couponLink.href = "/dashboard/coupons";
        couponLink.innerHTML = '<i class="fas fa-ticket" aria-hidden="true"></i> Promo Code / Coupon';
        if (currentPath.startsWith("/dashboard/coupons")) couponLink.classList.add("active");

        const ordersLink = nav.querySelector('a[href="/dashboard/orders"]');
        if (ordersLink) {
            ordersLink.insertAdjacentElement("afterend", couponLink);
        } else {
            nav.appendChild(couponLink);
        }
    }

    const existingBannerLink = nav.querySelector('a[href="/dashboard/banners"]');
    if (existingBannerLink) {
        existingBannerLink.classList.toggle("active", currentPath.startsWith("/dashboard/banners"));
    } else {
        const bannerLink = document.createElement("a");
        bannerLink.href = "/dashboard/banners";
        bannerLink.innerHTML = '<i class="fas fa-images" aria-hidden="true"></i> Banner / Slider';
        if (currentPath.startsWith("/dashboard/banners")) bannerLink.classList.add("active");

        const couponLink = nav.querySelector('a[href^="/dashboard/coupons"]');
        if (couponLink) {
            couponLink.insertAdjacentElement("afterend", bannerLink);
        } else {
            nav.appendChild(bannerLink);
        }
    }

    const existingSettingsLink = nav.querySelector('a[href="/dashboard/settings"]');
    existingSettingsLink?.remove();
}

function renderDashboardSidebar(activeSection = "") {
    const nav = document.querySelector(".dashboard-sidebar .dashboard-tabs") || document.querySelector(".role-sidebar .role-nav");
    if (!nav) return;

    const currentPath = window.location.pathname.replace(/\/$/, "") || "/dashboard";
    const navigation = dashboardNavigationForUser();
    const isRoleSidebar = nav.classList.contains("role-nav");
    
    // If it's a role sidebar and user is restaurant, we must change the brand
    if (isRoleSidebar && isRestaurantDashboardContext()) {
        const brand = document.querySelector(".role-sidebar .role-brand");
        if (brand) {
            brand.innerHTML = `
                <div style="font-size: 24px; color: #3b82f6;"><i class="fas fa-store" aria-hidden="true"></i></div>
                <div>
                    <strong>storfoode</strong>
                    <small>ផ្ទាំងភោជនីយដ្ឋាន</small>
                </div>
            `;
        }
        const headerPill = document.querySelector(".role-header .role-user-pill");
        if(headerPill) {
            headerPill.innerHTML = `<i class="fas fa-store" aria-hidden="true"></i><span>Restaurant</span>`;
        }
        const kicker = document.querySelector(".role-header .role-kicker");
        if(kicker) {
            kicker.textContent = "storfoode Restaurant";
        }
        const pDesc = document.querySelector(".role-header p");
        if(pDesc && pDesc.textContent.includes("Admin")) {
            pDesc.textContent = pDesc.textContent
                .replace(/ពីផ្ទាំង\s*Admin\s*តែមួយ/g, "សម្រាប់ភោជនីយដ្ឋានរបស់អ្នក")
                .replace(/សម្រាប់ផ្ទាំង\s*Admin/g, "សម្រាប់ភោជនីយដ្ឋានរបស់អ្នក")
                .replace(/ពីផ្ទាំង\s*Admin/g, "សម្រាប់ភោជនីយដ្ឋានរបស់អ្នក")
                .replace(/\bAdmin\b/g, "Restaurant");
        }
    }

    const itemsHtml = navigation.map((item) => {
        const active = !item.action && (isDashboardNavItemActive(item, currentPath) || (activeSection && item.label.toLowerCase() === activeSection));
        if (item.children?.length) return dashboardNavGroupHtml(item, currentPath, isRoleSidebar);
        return dashboardNavItemHtml(item, active, isRoleSidebar);
    }).join("");

    if (!isRoleSidebar) {
        nav.classList.add("dashboard-nav-tree");
    }
    nav.setAttribute("aria-label", "ម៉ឺនុយផ្ទាំងគ្រប់គ្រង");
    
    // Add logout button for role-nav at the bottom if needed (handled by role-sidebar-footer usually, but let's be safe)
    nav.innerHTML = itemsHtml;
    nav.dataset.dashboardRendered = "true";
    
    nav.querySelector('[data-dashboard-action="logout"]')?.addEventListener("click", (event) => {
        event.preventDefault();
        logout();
    });

    nav.querySelectorAll(".dashboard-nav-group-toggle, .nav-group-header").forEach((toggle) => {
        toggle.dataset.dashboardGroupToggleBound = "true";
        toggle.addEventListener("click", () => {
            const group = toggle.closest(".dashboard-nav-group, .nav-group");
            if (!group) return;
            group.classList.toggle("open");
            toggle.setAttribute("aria-expanded", String(group.classList.contains("open")));
        });
        toggle.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            toggle.click();
        });
    });
}

function initSidebar(activeSection = "") {
    renderDashboardSidebar(activeSection);
}

function setupDashboardChrome() {
    const shell = document.querySelector(".dashboard-shell") || document.querySelector(".role-shell");
    const header = document.querySelector(".dashboard-header") || document.querySelector(".role-header");
    if (!shell || !header || shell.dataset.dashboardChrome === "ready") return;

    shell.dataset.dashboardChrome = "ready";
    applyDashboardRoleContext();
    alignRestaurantModuleShell();

    if (!document.querySelector('link[href*="font-awesome"]')) {
        const iconStyles = document.createElement("link");
        iconStyles.rel = "stylesheet";
        iconStyles.href = "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css";
        document.head.appendChild(iconStyles);
    }

    renderDashboardBrand();

    if (!shell.querySelector(".sidebar-scrim")) {
        shell.insertAdjacentHTML("afterbegin", `<button class="sidebar-scrim" type="button" aria-label="Close menu"></button>`);
    }

    if (!header.querySelector(".dashboard-menu-toggle")) {
        header.insertAdjacentHTML("afterbegin", `
            <button class="dashboard-menu-toggle" type="button" aria-label="Toggle menu">
                <span><i class="fas fa-bars" aria-hidden="true"></i></span>
                <strong>Menu</strong>
            </button>
        `);
    }

    const toggle = header.querySelector(".dashboard-menu-toggle");
    const scrim = shell.querySelector(".sidebar-scrim");
    const mobileQuery = window.matchMedia("(max-width: 1099px)");

    function setSidebarOpen(open) {
        shell.classList.toggle("sidebar-open", open);
        shell.classList.toggle("sidebar-collapsed", !open);
        toggle?.setAttribute("aria-expanded", String(open));
    }

    function syncDefaultState() {
        setSidebarOpen(!mobileQuery.matches);
    }

    toggle?.addEventListener("click", () => {
        setSidebarOpen(shell.classList.contains("sidebar-collapsed"));
    });
    scrim?.addEventListener("click", () => setSidebarOpen(false));

    if (typeof mobileQuery.addEventListener === "function") {
        mobileQuery.addEventListener("change", syncDefaultState);
    } else if (typeof mobileQuery.addListener === "function") {
        mobileQuery.addListener(syncDefaultState);
    }

    syncDefaultState();
}

function dashboardAlertDate(value) {
    if (!value) return null;
    const date = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? null : date;
}

function isDashboardAlertRecent(value, hours = 24) {
    const date = dashboardAlertDate(value);
    if (!date) return false;
    return Date.now() - date.getTime() <= hours * 60 * 60 * 1000;
}

function dashboardReviewType(review) {
    return String(review?.review_type || "food").trim().toLowerCase();
}

function dashboardNotificationUserId() {
    return state.user?.id || state.user?._id || state.user?.user_id || "";
}

function dashboardStoredNotificationTime(notification) {
    return notification?.created_at || notification?.updated_at;
}

function isDashboardStoredNotificationUnread(notification) {
    const value = notification?.is_read;
    return value === undefined || value === null || value === false || value === 0 || value === "0";
}

function dashboardBellIsRinging() {
    return Date.now() < dashboardBellRingingUntil;
}

function clearDashboardBellRingClass() {
    document.querySelectorAll(".dashboard-notification-widget .dashboard-bell-button.is-ringing").forEach((button) => {
        button.classList.remove("is-ringing");
    });
}

function playDashboardNotificationRing() {
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!dashboardNotificationAudioContext) dashboardNotificationAudioContext = new AudioContextCtor();

        const context = dashboardNotificationAudioContext;
        const play = () => {
            [880, 1174.66].forEach((frequency, index) => {
                const startAt = context.currentTime + 0.02 + index * 0.11;
                const oscillator = context.createOscillator();
                const gain = context.createGain();

                oscillator.type = "sine";
                oscillator.frequency.setValueAtTime(frequency, startAt);
                gain.gain.setValueAtTime(0.001, startAt);
                gain.gain.exponentialRampToValueAtTime(0.11, startAt + 0.025);
                gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.28);

                oscillator.connect(gain);
                gain.connect(context.destination);
                oscillator.start(startAt);
                oscillator.stop(startAt + 0.3);
            });
        };

        if (context.state === "suspended") {
            context.resume().then(() => {
                if (context.state === "running") play();
            }).catch(() => {});
            return;
        }

        play();
    } catch (error) {
        console.warn("Dashboard notification sound unavailable:", error);
    }
}

function triggerDashboardNotificationRing() {
    dashboardBellRingingUntil = Date.now() + 1600;
    window.clearTimeout(dashboardBellRingTimer);
    dashboardBellRingTimer = window.setTimeout(() => {
        dashboardBellRingingUntil = 0;
        clearDashboardBellRingClass();
    }, 1700);
    playDashboardNotificationRing();
}

function triggerDashboardNotificationVisual() {
    dashboardBellRingingUntil = Date.now() + 1600;
    window.clearTimeout(dashboardBellRingTimer);
    dashboardBellRingTimer = window.setTimeout(() => {
        dashboardBellRingingUntil = 0;
        clearDashboardBellRingClass();
    }, 1700);
}

function playDashboardKhmerVoice({ file, text, rate = 0.78 } = {}) {
    const playFallbackBeep = () => {
        playDashboardNotificationRing();
    };

    const playBrowserSpeechIfAvailable = () => {
        playFallbackBeep();
    };

    const playFile = () => {
        let didFallback = false;
        const fallback = () => {
            if (didFallback) return;
            didFallback = true;
            playBrowserSpeechIfAvailable();
        };
        const audio = new Audio(file);
        audio.preload = "auto";
        audio.playbackRate = 0.9;
        audio.addEventListener("error", fallback, { once: true });
        audio.play().catch(fallback);
    };

    if (!file || !window.fetch) {
        playBrowserSpeechIfAvailable();
        return;
    }

    fetch(file, { method: "HEAD", cache: "no-store" })
        .then((response) => {
            if (response.ok) playFile();
            else playBrowserSpeechIfAvailable();
        })
        .catch(playBrowserSpeechIfAvailable);
}

function dashboardKhmerVoiceConfig(data = {}) {
    const role = dashboardWebSocketRole();
    const type = String(data.type || "").trim();
    const status = String(data.status || "").trim().toLowerCase();

    if ((role === "restaurant" || role === "admin") && type === "new_order") {
        return {
            file: "/static/audio/restaurant-new-order-km.ogg?v=ratan-male-2",
            text: "មានការបញ្ជាទិញថ្មី!",
            rate: 0.76,
        };
    }
    if ((role === "restaurant" || role === "admin") && type === "delivery_unclaimed") {
        return {
            file: "/static/audio/restaurant-no-delivery-km.ogg?v=ratan-male-2",
            text: "មិនទាន់មានអ្នកដឹកទទួល Order ទេ! សូមពិនិត្យមើល។",
            rate: 0.74,
        };
    }
    if (role === "delivery" && type === "order_updated" && status === "out for delivery") {
        return {
            file: "/static/audio/delivery-order-ready-km.ogg?v=ratan-male-2",
            text: "មាន Order ថ្មីសម្រាប់ដឹក! សូមចូលមើល។",
            rate: 0.76,
        };
    }
    return null;
}

function dashboardNotificationSoundAllowed(data = {}) {
    const wantsSound = data.sound === true || data.sound === "true" || data.sound === 1;
    if (!wantsSound) return false;

    const role = dashboardWebSocketRole();
    const type = String(data.type || "").trim();
    const status = String(data.status || "").trim().toLowerCase();

    if (role === "restaurant" || role === "admin") {
        return type === "new_order" || type === "delivery_unclaimed";
    }
    if (role === "delivery") {
        return type === "order_updated" && status === "out for delivery";
    }
    return false;
}

function triggerDashboardNotificationRingFor(data = {}) {
    if (!dashboardNotificationSoundAllowed(data)) return;
    triggerDashboardNotificationVisual();
    const voice = dashboardKhmerVoiceConfig(data);
    if (voice) playDashboardKhmerVoice(voice);
}

function dashboardNotificationSeenKey() {
    const userKey = state.user?.id || state.user?.email || state.user?.name || "user";
    return `of_dashboard_alert_seen_${dashboardUserRole() || "dashboard"}_${userKey}`;
}

function dashboardNotificationLastSeen() {
    const raw = localStorage.getItem(dashboardNotificationSeenKey());
    const date = raw ? new Date(raw) : new Date(0);
    return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function isDashboardAlertUnseen(value) {
    const date = dashboardAlertDate(value);
    return Boolean(date && date > dashboardNotificationLastSeen());
}

function markDashboardNotificationsSeen() {
    localStorage.setItem(dashboardNotificationSeenKey(), new Date().toISOString());
    state.notifications = state.notifications.map((notification) => ({ ...notification, is_read: 1 }));
    dashboardRealtimeLastTotal = 0;
}

async function markDashboardNotificationsReadServerSide() {
    const userId = dashboardNotificationUserId();
    if (!userId) return;
    try {
        await api(`/notifications/read-all?user_id=${encodeURIComponent(userId)}`, { method: "PATCH" });
    } catch (error) {
        console.warn("Could not mark dashboard notifications read", error);
    }
}

function dashboardNotificationHref(path) {
    return dashboardPathForCurrentRole(path);
}

function dashboardNotificationSummary() {
    const pendingOrders = state.orders.filter((order) => String(order.status || "").toLowerCase() === "pending");
    const recentOrders = state.orders.filter((order) => isDashboardAlertRecent(order.created_at, 24));
    const recentReviews = state.reviews.filter((review) => isDashboardAlertRecent(review.created_at, 24));
    const feedbackReviews = state.reviews.filter((review) => ["feedback", "complaint"].includes(dashboardReviewType(review)));
    const unseenOrders = state.orders.filter((order) => isDashboardAlertUnseen(order.created_at));
    const unseenReviews = state.reviews.filter((review) => isDashboardAlertUnseen(review.created_at));
    const unseenNotifications = state.notifications.filter((notification) => (
        isDashboardStoredNotificationUnread(notification)
        && isDashboardAlertUnseen(dashboardStoredNotificationTime(notification))
    ));

    return {
        pendingOrders,
        recentOrders,
        recentReviews,
        feedbackReviews,
        unseenOrders,
        unseenReviews,
        unseenNotifications,
        total: unseenOrders.length + unseenReviews.length + unseenNotifications.length,
    };
}

function dashboardEventTimestamp(value) {
    const date = dashboardAlertDate(value);
    return date ? date.getTime() : 0;
}

function dashboardNotificationTypeHref(type) {
    if (type === "review-food") return dashboardNotificationHref("/dashboard/reviews/food");
    if (type === "review-restaurant") return dashboardNotificationHref("/dashboard/reviews/restaurant");
    if (type === "review-delivery") return dashboardNotificationHref("/dashboard/reviews/delivery");
    if (type === "review-complaint") return dashboardNotificationHref("/dashboard/reviews/complaints");
    if (type === "review-feedback") return dashboardNotificationHref("/dashboard/reviews/feedback");
    if (type === "notification") return dashboardNotificationHref("/dashboard/notifications");
    return dashboardNotificationHref("/dashboard/orders");
}

function dashboardNotificationEvents(limit = 6) {
    const orderEvents = state.orders.map((order) => ({
        id: `order-${order.id || order._id || order.order_code}`,
        type: "order",
        icon: "fa-cart-shopping",
        title: `Order ${order.order_code || order.id || ""}`.trim(),
        message: `${order.customer_name || "Customer"} - ${order.status || "Pending"} - ${money(order.total)}`,
        created_at: order.created_at || order.updated_at,
        href: dashboardNotificationTypeHref("order"),
        is_unseen: isDashboardAlertUnseen(order.created_at || order.updated_at),
    }));

    const reviewEvents = state.reviews.map((review) => {
        const type = dashboardReviewType(review);
        const title = type === "complaint" ? "Complaint ថ្មី" : type === "feedback" ? "Feedback ថ្មី" : "Review ថ្មី";
        return {
            id: `review-${review.id || review._id || review.created_at}`,
            type: `review-${type}`,
            icon: type === "complaint" ? "fa-triangle-exclamation" : "fa-comment-dots",
            title,
            message: `${review.customer_name || review.user_name || "Customer"} - ${review.rating || 0}/5 - ${review.comment || ""}`.trim(),
            created_at: review.created_at,
            href: dashboardNotificationTypeHref(`review-${type}`),
            is_unseen: isDashboardAlertUnseen(review.created_at),
        };
    });

    const storedEvents = state.notifications.map((notification) => ({
        id: `notification-${notification.id || notification._id || notification.created_at}`,
        type: "notification",
        icon: "fa-bell",
        title: notification.title || "Notification",
        message: `${notification.order_code ? `${notification.order_code} - ` : ""}${notification.message || ""}`,
        created_at: dashboardStoredNotificationTime(notification),
        href: dashboardNotificationTypeHref("notification"),
        is_unseen: isDashboardStoredNotificationUnread(notification) && isDashboardAlertUnseen(dashboardStoredNotificationTime(notification)),
    }));

    return [...orderEvents, ...reviewEvents, ...storedEvents]
        .filter((event) => event.title || event.message)
        .sort((left, right) => dashboardEventTimestamp(right.created_at) - dashboardEventTimestamp(left.created_at))
        .slice(0, limit);
}

function dashboardNotificationEventRows() {
    const events = dashboardNotificationEvents(6);
    if (!events.length) {
        return `<div class="dashboard-bell-empty">មិនទាន់មានការជូនដំណឹងទេ</div>`;
    }
    return events.map((event) => `
        <a class="dashboard-bell-row dashboard-bell-event${event.is_unseen ? " is-new" : ""}" href="${event.href}">
            <i class="fas ${event.icon}" aria-hidden="true"></i>
            <span>
                <strong>${escapeHtml(event.title)}</strong>
                <small>${escapeHtml(event.message || "-")}</small>
            </span>
        </a>
    `).join("");
}

function renderDashboardNotificationBell() {
    const header = document.querySelector(".role-header, .dashboard-header");
    if (!header || !["admin", "restaurant"].includes(dashboardUserRole())) return;

    let actions = header.querySelector(".dashboard-header-actions");
    if (!actions) {
        actions = document.createElement("div");
        actions.className = "dashboard-header-actions";
        const pill = header.querySelector(".role-user-pill");
        header.appendChild(actions);
        
        const themeBtn = document.createElement("button");
        themeBtn.className = "dashboard-theme-toggle";
        themeBtn.type = "button";
        themeBtn.innerHTML = document.documentElement.classList.contains("dark-mode") ? `<i class="fas fa-sun"></i>` : `<i class="fas fa-moon"></i>`;
        themeBtn.onclick = () => {
            document.documentElement.classList.toggle("dark-mode");
            const isDark = document.documentElement.classList.contains("dark-mode");
            localStorage.setItem("dashboard-theme", isDark ? "dark" : "light");
            themeBtn.innerHTML = isDark ? `<i class="fas fa-sun"></i>` : `<i class="fas fa-moon"></i>`;
        };
        actions.appendChild(themeBtn);
        
        if (pill) actions.appendChild(pill);
    }

    let widget = actions.querySelector(".dashboard-notification-widget");
    if (!widget) {
        widget = document.createElement("div");
        widget.className = "dashboard-notification-widget";
        actions.insertBefore(widget, actions.firstChild);
    }

    const summary = dashboardNotificationSummary();
    const badge = summary.total > 99 ? "99+" : String(summary.total);
    const orderHref = dashboardNotificationHref("/dashboard/orders");
    const reviewHref = dashboardNotificationHref("/dashboard/reviews/feedback");

    widget.innerHTML = `
        <button class="dashboard-bell-button${summary.total ? " has-new" : ""}${dashboardBellIsRinging() ? " is-ringing" : ""}" type="button" aria-expanded="false" aria-label="Notifications">
            <i class="fas fa-bell" aria-hidden="true"></i>
            <span class="dashboard-bell-badge"${summary.total ? "" : " hidden"}>${escapeHtml(badge)}</span>
        </button>
        <div class="dashboard-bell-panel" hidden>
            <div class="dashboard-bell-head">
                <strong>ជូនដំណឹង</strong>
                <span>${numberLabel(summary.total)} ថ្មី</span>
            </div>
            <a class="dashboard-bell-row" href="${orderHref}">
                <i class="fas fa-cart-shopping" aria-hidden="true"></i>
                <span><strong>ការទិញ / Order</strong><small>${numberLabel(summary.unseenOrders.length)} មិនទាន់មើល · ${numberLabel(summary.pendingOrders.length)} pending</small></span>
            </a>
            <a class="dashboard-bell-row" href="${reviewHref}">
                <i class="fas fa-comment-dots" aria-hidden="true"></i>
                <span><strong>ការផ្តល់មតិ</strong><small>${numberLabel(summary.unseenReviews.length)} មិនទាន់មើល · ${numberLabel(summary.feedbackReviews.length)} feedback/complaint</small></span>
            </a>
            <div class="dashboard-bell-section-label">សកម្មភាពថ្មីៗ</div>
            ${dashboardNotificationEventRows()}
            <a class="dashboard-bell-row dashboard-bell-all" href="${dashboardNotificationHref("/dashboard/notifications")}">
                <i class="fas fa-list" aria-hidden="true"></i>
                <span><strong>មើលការជូនដំណឹងទាំងអស់</strong><small>Order, review, feedback និង complaint</small></span>
            </a>
        </div>
    `;

    const button = widget.querySelector(".dashboard-bell-button");
    const panel = widget.querySelector(".dashboard-bell-panel");
    button?.addEventListener("click", (event) => {
        event.stopPropagation();
        const shouldOpen = Boolean(panel?.hidden);
        if (shouldOpen) {
            markDashboardNotificationsSeen();
            markDashboardNotificationsReadServerSide();
            renderDashboardNotificationBell();
            const nextWidget = actions.querySelector(".dashboard-notification-widget");
            const nextPanel = nextWidget?.querySelector(".dashboard-bell-panel");
            const nextButton = nextWidget?.querySelector(".dashboard-bell-button");
            if (nextPanel) nextPanel.hidden = false;
            nextButton?.setAttribute("aria-expanded", "true");
            return;
        }
        if (panel) panel.hidden = true;
        button.setAttribute("aria-expanded", "false");
    });
}

function dashboardRealtimeToast(summary, previousTotal) {
    if (summary.total <= previousTotal) return;
    const newOrders = summary.unseenOrders.length;
    const newReviews = summary.unseenReviews.length;
    const newNotifications = summary.unseenNotifications?.length || 0;
    if (newOrders && newReviews) {
        toast(`មាន Order និងមតិថ្មី: ${newOrders + newReviews}`);
    } else if (newOrders) {
        toast(`មាន Order ថ្មី ${newOrders}`);
    } else if (newReviews) {
        toast(`មានមតិថ្មី ${newReviews}`);
    } else if (newNotifications) {
        toast(`New notifications ${newNotifications}`);
    }
}

function syncDashboardRealtimeAlerts({ notify = false } = {}) {
    if (!["admin", "restaurant"].includes(dashboardUserRole())) return;
    const summary = dashboardNotificationSummary();
    const hasNewAlerts = notify && dashboardRealtimePrimed && summary.total > dashboardRealtimeLastTotal;
    if (hasNewAlerts) {
        dashboardRealtimeToast(summary, dashboardRealtimeLastTotal);
    }
    dashboardRealtimeLastTotal = summary.total;
    dashboardRealtimePrimed = true;
    renderDashboardNotificationBell();
}

async function refreshDashboardRealtimeAlerts() {
    try {
        const [orders, reviews, notifications] = await Promise.all([
            api("/orders").catch(() => ({ orders: state.orders })),
            api("/reviews").catch(() => ({ reviews: state.reviews })),
            api("/notifications").catch(() => ({ notifications: state.notifications })),
        ]);
        state.orders = orders.orders || [];
        state.reviews = reviews.reviews || [];
        state.notifications = notifications.notifications || [];
        syncDashboardRealtimeAlerts({ notify: true });
        if (typeof renderDashboardOverview === "function" && document.body?.dataset.roleDashboard === "Admin") {
            renderDashboardOverview();
        }
    } catch (error) {
        console.warn("Realtime dashboard alert refresh failed:", error);
    }
}

function startDashboardRealtimeAlerts() {
    if (!["admin", "restaurant"].includes(dashboardUserRole())) return;
    if (dashboardRealtimeTimer) return;
    dashboardRealtimeTimer = window.setInterval(refreshDashboardRealtimeAlerts, 5000);
}

document.addEventListener("click", (event) => {
    document.querySelectorAll(".dashboard-notification-widget").forEach((widget) => {
        if (widget.contains(event.target)) return;
        const panel = widget.querySelector(".dashboard-bell-panel");
        const button = widget.querySelector(".dashboard-bell-button");
        if (panel) panel.hidden = true;
        button?.setAttribute("aria-expanded", "false");
    });
});

async function loadDashboardData() {
    const promises = [
        api("/categories").catch(() => ({ categories: [] })),
        api("/foods").catch(() => ({ foods: [] })),
        api("/orders").catch(() => ({ orders: [] })),
        api(dashboardUserRole() === "admin" ? "/coupons?include_inactive=true" : "/coupons").catch(() => ({ coupons: [] })),
        api("/reviews").catch(() => ({ reviews: [] })),
        api("/notifications").catch(() => ({ notifications: [] })),
        api("/expenses").catch(() => ({ expenses: [] })),
        api("/restaurants").catch(() => ({ restaurants: [] })),
        api("/drivers").catch(() => ({ drivers: [] })),
        api(`/reports/sales?period=${state.reportPeriod}`).catch(() => ({ sales: [] })),
        api("/reports/best-selling").catch(() => ({ best_selling: [] })),
        api(`/reports/finance?period=${encodeURIComponent(state.financeTrackingPeriod || "today")}`).catch(() => ({ finance: null })),
        api("/reports/overview").catch(() => ({ overview: null })),
        api("/settings/public").catch(() => ({ settings: null })),
        ["admin", "restaurant", "restaurant owner"].includes(dashboardUserRole())
            ? api("/users/driver/cashout-requests").catch(() => ({ requests: [] }))
            : Promise.resolve({ requests: [] }),
    ];
    const [categories, foods, orders, coupons, reviews, notifications, expenses, restaurants, drivers, sales, bestSelling, finance, reportOverview, settings, payoutRequests] = await Promise.all(promises);
    state.categories = categories.categories || [];
    state.foods = foods.foods || [];
    state.orders = orders.orders || [];
    state.coupons = coupons.coupons || [];
    state.reviews = reviews.reviews || [];
    state.notifications = notifications.notifications || [];
    state.expenses = expenses.expenses || [];
    state.restaurants = restaurants.restaurants || [];
    state.drivers = drivers.drivers || [];
    state.sales = sales.sales || [];
    state.bestSelling = bestSelling.best_selling || [];
    state.finance = finance.finance || null;
    state.reportOverview = reportOverview.overview || null;
    state.settings = settings.settings || null;
    state.payoutRequests = payoutRequests.requests || [];
    syncDashboardRealtimeAlerts();
    startDashboardRealtimeAlerts();
}

function logout() {
    state.user = null;
    localStorage.removeItem("of_user");
    localStorage.removeItem("of_access_token");
    window.location.href = "/login";
}

function bindDashboardLogoutButton() {
    document.querySelectorAll("#logoutBtn, [data-dashboard-action='logout']").forEach((logoutBtn) => {
        if (logoutBtn.dataset.dashboardLogoutBound === "true") return;
        logoutBtn.dataset.dashboardLogoutBound = "true";
        logoutBtn.addEventListener("click", (event) => {
            event.preventDefault();
            logout();
        });
    });
}

function bootstrapDashboardChrome() {
    if (!ensureDashboardLogin()) return;
    if (!enforceDashboardRouteSeparation()) return;
    applyDashboardRoleContext();
    alignRestaurantModuleShell();
    setupDashboardChrome();
    renderDashboardBrand();
    renderDashboardSidebar();
    rewriteDashboardLinksForRole();
    bindDashboardRouteLinks();
    bindDashboardLogoutButton();
}

bootstrapDashboardChrome();
document.addEventListener("DOMContentLoaded", bootstrapDashboardChrome);

function initializeAdminNavGroups() {
    const navGroups = document.querySelectorAll('.nav-group');
    const currentPath = window.location.pathname.replace(/\/$/, "") || "/dashboard";
    const isAdminDashboardHome = currentPath === "/dashboard";

    navGroups.forEach(group => {
        if (group.closest(".role-nav, .dashboard-tabs")?.dataset.dashboardRendered === "true") return;

        const links = Array.from(group.querySelectorAll('a[href]'));
        const hasActiveLink = group.querySelector('a.active') || links.some((link) => {
            const href = (link.getAttribute('href') || "").replace(/\/$/, "");
            return href && (href === currentPath || currentPath.startsWith(`${href}/`));
        });

        if (isAdminDashboardHome || hasActiveLink) {
            group.classList.add('open');
        }

        const header = group.querySelector('.nav-group-header');
        if (header) {
            if (header.dataset.dashboardGroupToggleBound === "true") return;
            header.dataset.dashboardGroupToggleBound = "true";
            header.setAttribute("role", "button");
            header.setAttribute("tabindex", "0");
            header.setAttribute("aria-expanded", String(group.classList.contains("open")));

            const syncExpanded = () => {
                header.setAttribute("aria-expanded", String(group.classList.contains("open")));
            };

            header.addEventListener('click', () => {
                group.classList.toggle('open');
                syncExpanded();
            });

            header.addEventListener('keydown', (event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                group.classList.toggle('open');
                syncExpanded();
            });
        }
    });
}

document.addEventListener('DOMContentLoaded', initializeAdminNavGroups);


function dashboardWebSocketRole() {
    const role = dashboardUserRole();
    if (role === "admin") return "admin";
    if (role === "restaurant") return "restaurant";
    if (role === "delivery" || role === "delivery staff") return "delivery";
    return role || "dashboard";
}

function setupWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
        role: dashboardWebSocketRole(),
        user_id: dashboardNotificationUserId(),
        name: state.user?.name || "",
    });
    params.set('token', localStorage.getItem('of_access_token') || '');
    const wsUrl = protocol + '//' + window.location.host + '/ws?' + params.toString();
    let ws = new WebSocket(wsUrl);

    ws.onmessage = function(event) {
        try {
            const data = JSON.parse(event.data);
            if (data.type === "connected") return;
            if (data.type === "new_review") {
                triggerDashboardNotificationRingFor(data);
                toast(data.message || "មាន Review ថ្មីពីអតិថិជន");
                refreshDashboardRealtimeAlerts();
                window.dispatchEvent(new CustomEvent("dashboard:new-review", { detail: data }));
                return;
            }
            if (data.type === 'new_order') {
                triggerDashboardNotificationRingFor(data);
                toast(data.message || ('New Order Received: ' + (data.order_code || '')));
                if (typeof loadOrders === 'function') loadOrders();
                if (typeof loadDashboardRealtime === 'function') loadDashboardRealtime();
                refreshDashboardRealtimeAlerts();
                window.dispatchEvent(new CustomEvent("dashboard:orders-changed", { detail: data }));
            } else if (data.type === 'order_updated') {
                toast(data.message || ('Order Updated: ' + data.status));
                if (typeof loadOrders === 'function') loadOrders();
                if (typeof loadDashboardRealtime === 'function') loadDashboardRealtime();
                refreshDashboardRealtimeAlerts();
                window.dispatchEvent(new CustomEvent("dashboard:orders-changed", { detail: data }));
            } else if (data.event === "notification") {
                triggerDashboardNotificationRingFor(data);
                toast(data.message || data.title || "មានការជូនដំណឹងថ្មី");
                refreshDashboardRealtimeAlerts();
                if (data.type === "new_review") {
                    window.dispatchEvent(new CustomEvent("dashboard:new-review", { detail: data }));
                    return;
                }
                if ([
                    "delivery_accepted",
                    "delivery_unclaimed",
                    "payment_updated",
                    "delivery_photo_uploaded",
                    "order_cancelled",
                ].includes(data.type)) {
                    window.dispatchEvent(new CustomEvent("dashboard:orders-changed", { detail: data }));
                }
            }
        } catch (e) {
            console.error('WS message error', e);
        }
    };

    ws.onclose = function() {
        // Reconnect after 3 seconds
        setTimeout(setupWebSocket, 3000);
    };
}

function playNotificationSound() {
    const audio = new Audio('/static/audio/notification.ogg');
    audio.play().catch(e => console.log('Audio play failed: ', e));
}

document.addEventListener('DOMContentLoaded', () => {
    if (isProtectedDashboardPath()) {
        setupWebSocket();
    }
});

