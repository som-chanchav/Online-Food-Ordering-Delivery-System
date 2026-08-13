if (localStorage.getItem("dashboard-theme") === "dark") {
    document.documentElement.classList.add("dark-mode");
}

const API = "/api";

const state = {
    user: JSON.parse(localStorage.getItem("of_user") || "null"),
    categories: [],
    foods: [],
    orders: [],
    reviews: [],
    restaurants: [],
    drivers: [],
    notifications: [],
    bestSelling: [],
    summary: null,
    driverWallet: null,
    driverWalletTransactions: [],
    driverWithdrawalRequests: [],
    cart: JSON.parse(localStorage.getItem("of_cart") || "[]"),
    favorites: JSON.parse(localStorage.getItem("of_favorites") || "[]").map(String),
};

let roleRealtimeTimer = null;
let roleRealtimePrimed = false;
let roleRealtimeLastTotal = 0;
let roleBellRingTimer = null;
let roleBellRingingUntil = 0;
let roleNotificationAudioContext = null;
let roleNotificationAudioUnlocked = false;
let roleRealtimeSocket = null;
let roleRealtimeRefreshPromise = null;
let roleDeliveryReadySoundPrimed = false;
let roleMutedAudioChannels = new Map();
let rolePendingVoicePlayback = null;

function hideDeliveryInitialLoader() {
    const loader = document.querySelector("#deliveryInitialLoader");
    if (!loader || loader.classList.contains("is-hiding")) return;
    loader.setAttribute("aria-busy", "false");
    loader.classList.add("is-hiding");
    const removeLoader = () => loader.remove();
    loader.addEventListener("transitionend", removeLoader, { once: true });
    window.setTimeout(removeLoader, 500);
}

function respectDeliveryLoaderMotionPreference() {
    const motionPreference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!motionPreference?.matches) return;
    window.customElements?.whenDefined?.("dotlottie-wc").then(() => {
        const animation = document.querySelector("#deliveryInitialLoader .delivery-initial-loader-animation");
        animation?.pause?.();
        animation?.removeAttribute("autoplay");
        animation?.removeAttribute("loop");
    }).catch(() => {});
}

document.addEventListener("DOMContentLoaded", respectDeliveryLoaderMotionPreference);

function unlockRoleNotificationAudio() {
    roleNotificationAudioUnlocked = true;
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (AudioContextCtor && !roleNotificationAudioContext) roleNotificationAudioContext = new AudioContextCtor();
        if (roleNotificationAudioContext?.state === "suspended") roleNotificationAudioContext.resume().catch(() => {});
        window.speechSynthesis?.getVoices?.();
        flushPendingRoleVoicePlayback();
    } catch (error) {
        console.warn("Role audio unlock failed:", error);
    }
}

["pointerdown", "keydown", "touchstart"].forEach((eventName) => {
    window.addEventListener(eventName, unlockRoleNotificationAudio, { once: true, passive: true });
});

function preloadRoleNotificationAudio() {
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

document.addEventListener("DOMContentLoaded", preloadRoleNotificationAudio);

function primeRoleNotificationAudio() {
    [
        "/static/audio/restaurant-new-order-km.ogg?v=ratan-male-2",
        "/static/audio/restaurant-no-delivery-km.ogg?v=ratan-male-2",
        "/static/audio/delivery-order-ready-km.ogg?v=ratan-male-2",
    ].forEach((src) => {
        if (roleMutedAudioChannels.has(src)) return;
        const audio = new Audio(src);
        audio.preload = "auto";
        audio.loop = true;
        audio.muted = true;
        audio.volume = 0;
        audio.play().catch(() => {});
        roleMutedAudioChannels.set(src, audio);
    });
}

document.addEventListener("DOMContentLoaded", primeRoleNotificationAudio);

document.addEventListener("DOMContentLoaded", () => {
    if (localStorage.getItem("of_audio_prime_requested") === "1") {
        unlockRoleNotificationAudio();
    }
});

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

function roleAllowed(expectedRole) {
    const current = normalizeRole(state.user?.role_name);
    const expected = normalizeRole(expectedRole);
    if (expected === "admin") return current === "admin";
    if (expected === "delivery") return current === "delivery" || current === "delivery staff";
    return current === expected;
}

function checkRoleAccess(expectedRole) {
    if (!state.user) {
        window.location.href = "/login";
        return false;
    }
    if (!roleAllowed(expectedRole)) {
        window.location.href = dashboardRouteForUser(state.user);
        return false;
    }
    return true;
}

async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = localStorage.getItem("of_access_token");
    if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
    if (options.body && !(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch(`${API}${path}`, { ...options, headers });
    const text = await response.text();
    let data;
    try {
        data = text ? JSON.parse(text) : {};
    } catch (error) {
        throw new Error(`API error for ${path}`);
    }
    if (!response.ok || data.success === false) throw new Error(data.error || data.detail || "Request failed");
    return data;
}

function money(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function roundMoney(value) {
    return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

function numberLabel(value) {
    return Number(value || 0).toLocaleString();
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function roleAlertDate(value) {
    if (!value) return null;
    const date = new Date(String(value).replace(" ", "T"));
    return Number.isNaN(date.getTime()) ? null : date;
}

function isRoleAlertRecent(value, hours = 24) {
    const date = roleAlertDate(value);
    if (!date) return false;
    return Date.now() - date.getTime() <= hours * 60 * 60 * 1000;
}

function roleReviewType(review) {
    return String(review?.review_type || "food").trim().toLowerCase();
}

function roleDashboardType() {
    return document.body?.dataset?.roleDashboard || "";
}

function roleNotificationEnabled() {
    return ["Restaurant", "Delivery"].includes(roleDashboardType());
}

function roleNotificationUserId() {
    return state.user?.id || state.user?._id || state.user?.user_id || "";
}

function roleStoredNotificationTime(notification) {
    return notification?.created_at || notification?.updated_at;
}

function isRoleStoredNotificationUnread(notification) {
    const value = notification?.is_read;
    return value === undefined || value === null || value === false || value === 0 || value === "0";
}

function roleBellIsRinging() {
    return Date.now() < roleBellRingingUntil;
}

function clearRoleBellRingClass() {
    document.querySelectorAll(".dashboard-notification-widget .dashboard-bell-button.is-ringing").forEach((button) => {
        button.classList.remove("is-ringing");
    });
}

function playRoleNotificationRing() {
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!roleNotificationAudioContext) roleNotificationAudioContext = new AudioContextCtor();

        const context = roleNotificationAudioContext;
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
        console.warn("Role notification sound unavailable:", error);
    }
}

function playRoleNotificationRing() {
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!roleNotificationAudioContext) roleNotificationAudioContext = new AudioContextCtor();

        const context = roleNotificationAudioContext;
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
        console.warn("Role notification sound unavailable:", error);
    }
}

function triggerRoleNotificationRing() {
    roleBellRingingUntil = Date.now() + 1600;
    window.clearTimeout(roleBellRingTimer);
    roleBellRingTimer = window.setTimeout(() => {
        roleBellRingingUntil = 0;
        clearRoleBellRingClass();
    }, 1700);
    playRoleNotificationRing();
}

function triggerRoleNotificationVisual() {
    roleBellRingingUntil = Date.now() + 1600;
    window.clearTimeout(roleBellRingTimer);
    roleBellRingTimer = window.setTimeout(() => {
        roleBellRingingUntil = 0;
        clearRoleBellRingClass();
    }, 1700);
}

function playPrimedRoleAudio(file, fallback) {
    const channel = roleMutedAudioChannels.get(file);
    if (!channel) return false;
    try {
        channel.loop = false;
        channel.currentTime = 0;
        channel.volume = 1;
        channel.muted = false;
        const playPromise = channel.play();
        playPromise?.catch?.(() => {
            fallback?.();
        });
        window.setTimeout(() => {
            channel.muted = true;
            channel.volume = 0;
            channel.loop = true;
            channel.currentTime = 0;
            channel.play().catch(() => {});
        }, 7000);
        return true;
    } catch (error) {
        fallback?.();
        return false;
    }
}

function queueRoleVoicePlayback(voice = {}) {
    if (!voice.file) return;
    rolePendingVoicePlayback = {
        file: voice.file,
        text: voice.text || "",
        rate: voice.rate || 0.78,
    };
}

function flushPendingRoleVoicePlayback() {
    if (!rolePendingVoicePlayback) return;
    const voice = rolePendingVoicePlayback;
    rolePendingVoicePlayback = null;
    window.setTimeout(() => playRoleKhmerVoice({ ...voice, retrying: true }), 50);
}

function playRoleKhmerVoice({ file, text, rate = 0.78, retrying = false } = {}) {
    const playFallbackBeep = () => {
        playRoleNotificationRing();
    };

    const playBrowserSpeechIfAvailable = () => {
        playFallbackBeep();
    };

    const playFile = () => {
        let didFallback = false;
        const fallback = () => {
            if (didFallback) return;
            didFallback = true;
            if (!retrying) queueRoleVoicePlayback({ file, text, rate });
            playBrowserSpeechIfAvailable();
        };
        if (playPrimedRoleAudio(file, fallback)) return;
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

function roleKhmerVoiceConfig(data = {}) {
    const role = roleWebSocketRole();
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

function roleNotificationSoundAllowed(data = {}) {
    const wantsSound = data.sound === true || data.sound === "true" || data.sound === 1;
    if (!wantsSound) return false;

    const role = roleWebSocketRole();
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

function triggerRoleNotificationRingFor(data = {}) {
    if (!roleNotificationSoundAllowed(data)) return;
    triggerRoleNotificationVisual();
    const voice = roleKhmerVoiceConfig(data);
    if (voice) playRoleKhmerVoice(voice);
}

function deliveryReadySoundSeenKey() {
    const userKey = roleNotificationUserId() || state.user?.email || "delivery";
    return `of_delivery_ready_sound_seen_${userKey}`;
}

function readDeliveryReadySoundSeen() {
    try {
        return new Set(JSON.parse(localStorage.getItem(deliveryReadySoundSeenKey()) || "[]").map(String));
    } catch (error) {
        return new Set();
    }
}

function saveDeliveryReadySoundSeen(seen) {
    localStorage.setItem(deliveryReadySoundSeenKey(), JSON.stringify([...seen].slice(-80)));
}

function deliveryReadySoundOrderKey(order) {
    return String(order?.id || order?._id || order?.order_id || order?.order_code || "").trim();
}

function deliveryReadySoundCandidates() {
    if (roleWebSocketRole() !== "delivery") return [];
    return state.orders.filter((order) => (
        String(order?.status || "").trim().toLowerCase() === "out for delivery"
        && String(order?.order_type || "").trim().toLowerCase() === "delivery"
        && !deliveryIsMine(order)
    ));
}

function syncDeliveryReadySound({ notify = false } = {}) {
    if (roleWebSocketRole() !== "delivery") return;
    const seen = readDeliveryReadySoundSeen();
    const candidates = deliveryReadySoundCandidates();
    const fresh = [];

    candidates.forEach((order) => {
        const key = deliveryReadySoundOrderKey(order);
        if (!key) return;
        if (!seen.has(key)) {
            seen.add(key);
            fresh.push(order);
        }
    });

    saveDeliveryReadySoundSeen(seen);

    if (!roleDeliveryReadySoundPrimed) {
        roleDeliveryReadySoundPrimed = true;
        return;
    }

    if (notify && fresh.length) {
        const order = fresh[0];
        triggerRoleNotificationRingFor({
            type: "order_updated",
            event: "notification",
            status: "Out for Delivery",
            sound: true,
            order_id: deliveryReadySoundOrderKey(order),
            order_code: order.order_code || "",
            title: "មាន Order ថ្មីសម្រាប់ដឹក",
            message: `Order ${order.order_code || deliveryReadySoundOrderKey(order)} រួចរាល់សម្រាប់អ្នកដឹក។`,
        });
    }
}

function roleNotificationSeenKey() {
    const userKey = state.user?.id || state.user?.email || state.user?.name || "user";
    const roleKey = normalizeRole(roleDashboardType() || state.user?.role_name || "role").replace(/\s+/g, "_");
    return `of_dashboard_alert_seen_${roleKey}_${userKey}`;
}

function roleNotificationLastSeen() {
    const raw = localStorage.getItem(roleNotificationSeenKey());
    const date = raw ? new Date(raw) : new Date(0);
    return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

function isRoleAlertUnseen(value) {
    const date = roleAlertDate(value);
    return Boolean(date && date > roleNotificationLastSeen());
}

function markRoleNotificationsSeen() {
    localStorage.setItem(roleNotificationSeenKey(), new Date().toISOString());
    state.notifications = state.notifications.map((notification) => ({ ...notification, is_read: 1 }));
    roleRealtimeLastTotal = 0;
}

async function markRoleNotificationsReadServerSide() {
    const userId = roleNotificationUserId();
    if (!userId) return;
    try {
        await api(`/notifications/read-all?user_id=${encodeURIComponent(userId)}`, { method: "PATCH" });
    } catch (error) {
        console.warn("Could not mark role notifications read", error);
    }
}

function roleOrderAlertTime(order) {
    return order?.updated_at || order?.created_at;
}

function roleNotificationSummary() {
    if (roleDashboardType() === "Delivery") {
        const availableOrders = deliveryAvailableOrders();
        const deliveryOrders = deliveryAssignedOrders();
        const alertOrders = [...availableOrders, ...deliveryOrders];
        const pickupOrders = deliveryOrders.filter((order) => ["Ready", "Preparing"].includes(order.status));
        const deliveringOrders = deliveryOrders.filter((order) => ["Delivering", "Out for Delivery"].includes(order.status));
        const unseenDeliveryOrders = alertOrders.filter((order) => isRoleAlertUnseen(roleOrderAlertTime(order)));
        const unseenNotifications = state.notifications.filter((notification) => (
            isRoleStoredNotificationUnread(notification)
            && isRoleAlertUnseen(roleStoredNotificationTime(notification))
        ));

        return {
            mode: "delivery",
            availableOrders,
            deliveryOrders,
            pickupOrders,
            deliveringOrders,
            unseenDeliveryOrders,
            pendingOrders: [],
            recentOrders: [],
            recentReviews: [],
            feedbackReviews: [],
            unseenOrders: [],
            unseenReviews: [],
            unseenNotifications,
            total: unseenDeliveryOrders.length + unseenNotifications.length,
        };
    }

    const pendingOrders = state.orders.filter((order) => String(order.status || "").toLowerCase() === "pending");
    const recentOrders = state.orders.filter((order) => isRoleAlertRecent(order.created_at, 24));
    const recentReviews = state.reviews.filter((review) => isRoleAlertRecent(review.created_at, 24));
    const feedbackReviews = state.reviews.filter((review) => ["feedback", "complaint"].includes(roleReviewType(review)));
    const unseenOrders = state.orders.filter((order) => isRoleAlertUnseen(order.created_at));
    const unseenReviews = state.reviews.filter((review) => isRoleAlertUnseen(review.created_at));
    const unseenNotifications = state.notifications.filter((notification) => (
        isRoleStoredNotificationUnread(notification)
        && isRoleAlertUnseen(roleStoredNotificationTime(notification))
    ));

    return {
        mode: "restaurant",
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

function roleEventTimestamp(value) {
    const date = roleAlertDate(value);
    return date ? date.getTime() : 0;
}

function roleReviewHref(type) {
    if (type === "food") return "/restaurant/reviews/food";
    if (type === "restaurant") return "/restaurant/reviews/restaurant";
    if (type === "delivery") return "/restaurant/reviews/delivery";
    if (type === "complaint") return "/restaurant/reviews/complaints";
    return "/restaurant/reviews/feedback";
}

function roleRestaurantNotificationRowsHtml(summary) {
    return `
        <a class="dashboard-bell-row" href="/restaurant/orders">
            <i class="fas fa-cart-shopping" aria-hidden="true"></i>
            <span><strong>ការទិញ / Order</strong><small>${numberLabel(summary.unseenOrders.length)} មិនទាន់មើល · ${numberLabel(summary.pendingOrders.length)} pending</small></span>
        </a>
        <a class="dashboard-bell-row" href="/restaurant/reviews/feedback">
            <i class="fas fa-comment-dots" aria-hidden="true"></i>
            <span><strong>ការផ្តល់មតិ</strong><small>${numberLabel(summary.unseenReviews.length)} មិនទាន់មើល · ${numberLabel(summary.feedbackReviews.length)} feedback/complaint</small></span>
        </a>
    `;
}

function roleNotificationEvents(summary, limit = 6) {
    if (summary.mode === "delivery") {
        const deliveryEvents = [...summary.availableOrders, ...summary.deliveryOrders].map((order) => ({
            id: `delivery-${order.id || order._id || order.order_code}`,
            icon: deliveryIsMine(order) ? "fa-truck-fast" : "fa-hand-pointer",
            title: deliveryIsMine(order) ? `Order របស់ខ្ញុំ ${order.order_code || order.id || ""}` : `Order អាចយកបាន ${order.order_code || order.id || ""}`,
            message: `${order.customer_name || "Customer"} - ${statusLabel(order.status)} - ${money(order.total)}`,
            created_at: roleOrderAlertTime(order),
            href: deliveryIsMine(order) ? "/delivery/status" : "/delivery/orders",
            is_unseen: isRoleAlertUnseen(roleOrderAlertTime(order)),
        }));

        const storedEvents = state.notifications.map((notification) => ({
            id: `notification-${notification.id || notification._id || notification.created_at}`,
            icon: "fa-bell",
            title: notification.title || "Notification",
            message: `${notification.order_code ? `${notification.order_code} - ` : ""}${notification.message || ""}`,
            created_at: roleStoredNotificationTime(notification),
            href: "/delivery/orders",
            is_unseen: isRoleStoredNotificationUnread(notification) && isRoleAlertUnseen(roleStoredNotificationTime(notification)),
        }));

        return [...deliveryEvents, ...storedEvents]
            .sort((left, right) => roleEventTimestamp(right.created_at) - roleEventTimestamp(left.created_at))
            .slice(0, limit);
    }

    const orderEvents = state.orders.map((order) => ({
        id: `order-${order.id || order._id || order.order_code}`,
        icon: "fa-cart-shopping",
        title: `Order ${order.order_code || order.id || ""}`.trim(),
        message: `${order.customer_name || "Customer"} - ${statusLabel(order.status)} - ${money(order.total)}`,
        created_at: order.created_at || order.updated_at,
        href: "/restaurant/orders",
        is_unseen: isRoleAlertUnseen(order.created_at || order.updated_at),
    }));

    const reviewEvents = state.reviews.map((review) => {
        const type = roleReviewType(review);
        const title = type === "complaint" ? "Complaint ថ្មី" : type === "feedback" ? "Feedback ថ្មី" : "Review ថ្មី";
        return {
            id: `review-${review.id || review._id || review.created_at}`,
            icon: type === "complaint" ? "fa-triangle-exclamation" : "fa-comment-dots",
            title,
            message: `${review.customer_name || review.user_name || "Customer"} - ${review.rating || 0}/5 - ${review.comment || ""}`.trim(),
            created_at: review.created_at,
            href: roleReviewHref(type),
            is_unseen: isRoleAlertUnseen(review.created_at),
        };
    });

    const storedEvents = state.notifications.map((notification) => ({
        id: `notification-${notification.id || notification._id || notification.created_at}`,
        icon: "fa-bell",
        title: notification.title || "Notification",
        message: `${notification.order_code ? `${notification.order_code} - ` : ""}${notification.message || ""}`,
        created_at: roleStoredNotificationTime(notification),
        href: "/restaurant/orders",
        is_unseen: isRoleStoredNotificationUnread(notification) && isRoleAlertUnseen(roleStoredNotificationTime(notification)),
    }));

    return [...orderEvents, ...reviewEvents, ...storedEvents]
        .filter((event) => event.title || event.message)
        .sort((left, right) => roleEventTimestamp(right.created_at) - roleEventTimestamp(left.created_at))
        .slice(0, limit);
}

function roleNotificationEventRows(summary) {
    const events = roleNotificationEvents(summary, 6);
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

function roleNotificationRowsHtml(summary) {
    if (summary.mode !== "delivery") return "";
    return `
        <a class="dashboard-bell-row" href="/delivery/orders">
            <i class="fas fa-truck-fast" aria-hidden="true"></i>
            <span><strong>ការដឹកជញ្ជូន</strong><small>${numberLabel(summary.unseenDeliveryOrders.length)} មិនទាន់មើល · ${numberLabel(summary.availableOrders.length)} អាចយកបាន</small></span>
        </a>
        <a class="dashboard-bell-row" href="/delivery/pickup-location">
            <i class="fas fa-store" aria-hidden="true"></i>
            <span><strong>Order របស់ខ្ញុំ</strong><small>${numberLabel(summary.deliveryOrders.length)} បានយក · ${numberLabel(summary.deliveringOrders.length)} កំពុងដឹក</small></span>
        </a>
    `;
}

function renderRoleNotificationBell() {
    if (!roleNotificationEnabled()) return;
    const header = document.querySelector(".role-header, .dashboard-header");
    if (!header) return;

    let actions = header.querySelector(".dashboard-header-actions");
    if (!actions) {
        actions = document.createElement("div");
        actions.className = "dashboard-header-actions";
        const pill = header.querySelector(".role-user-pill");
        header.appendChild(actions);
        if (pill) actions.appendChild(pill);
    }

    let widget = actions.querySelector(".dashboard-notification-widget");
    if (!widget) {
        widget = document.createElement("div");
        widget.className = "dashboard-notification-widget";
        actions.insertBefore(widget, actions.firstChild);
    }

    const summary = roleNotificationSummary();
    const badge = summary.total > 99 ? "99+" : String(summary.total);
    const summaryRows = summary.mode === "delivery"
        ? roleNotificationRowsHtml(summary)
        : roleRestaurantNotificationRowsHtml(summary);
    widget.innerHTML = `
        <button class="dashboard-bell-button${summary.total ? " has-new" : ""}${roleBellIsRinging() ? " is-ringing" : ""}" type="button" aria-expanded="false" aria-label="Notifications">
            <i class="fas fa-bell" aria-hidden="true"></i>
            <span class="dashboard-bell-badge"${summary.total ? "" : " hidden"}>${escapeHtml(badge)}</span>
        </button>
        <div class="dashboard-bell-panel" hidden>
            <div class="dashboard-bell-head">
                <strong>ជូនដំណឹង</strong>
                <span>${numberLabel(summary.total)} ថ្មី</span>
            </div>
            ${summaryRows}
            <div class="dashboard-bell-section-label">សកម្មភាពថ្មីៗ</div>
            ${roleNotificationEventRows(summary)}
        </div>
    `;

    const button = widget.querySelector(".dashboard-bell-button");
    const panel = widget.querySelector(".dashboard-bell-panel");
    button?.addEventListener("click", (event) => {
        event.stopPropagation();
        const shouldOpen = Boolean(panel?.hidden);
        if (shouldOpen) {
            markRoleNotificationsSeen();
            markRoleNotificationsReadServerSide();
            renderRoleNotificationBell();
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

function roleToast(message) {
    let node = document.getElementById("toast");
    if (!node) {
        node = document.createElement("div");
        node.id = "toast";
        node.className = "toast";
        node.setAttribute("role", "status");
        node.setAttribute("aria-live", "polite");
        document.body.appendChild(node);
    }
    node.textContent = message;
    node.classList.add("show");
    window.clearTimeout(roleToast.timer);
    roleToast.timer = window.setTimeout(() => node.classList.remove("show"), 3000);
}

function roleRealtimeToast(summary, previousTotal) {
    const delta = summary.total - previousTotal;
    if (delta <= 0) return;
    if (summary.mode === "delivery") {
        const newDeliveryOrders = summary.unseenDeliveryOrders?.length || 0;
        roleToast(newDeliveryOrders ? `មានការដឹកថ្មី ${delta}` : `New notifications ${delta}`);
        return;
    }
    const newOrders = summary.unseenOrders.length;
    const newReviews = summary.unseenReviews.length;
    const newNotifications = summary.unseenNotifications?.length || 0;
    if (newOrders && newReviews) {
        roleToast(`មាន Order និងមតិថ្មី: ${newOrders + newReviews}`);
    } else if (newOrders) {
        roleToast(`មាន Order ថ្មី ${newOrders}`);
    } else if (newReviews) {
        roleToast(`មានមតិថ្មី ${newReviews}`);
    } else if (newNotifications) {
        roleToast(`New notifications ${newNotifications}`);
    }
}

function syncRoleRealtimeAlerts({ notify = false } = {}) {
    if (!roleNotificationEnabled()) return;
    const summary = roleNotificationSummary();
    const hasNewAlerts = notify && roleRealtimePrimed && summary.total > roleRealtimeLastTotal;
    if (hasNewAlerts) {
        roleRealtimeToast(summary, roleRealtimeLastTotal);
    }
    roleRealtimeLastTotal = summary.total;
    roleRealtimePrimed = true;
    renderRoleNotificationBell();
}

function deliveryFormIsActive() {
    if (roleDashboardType() !== "Delivery") return false;
    const formSelector = ".delivery-photo-form, .delivery-failure-form, .driver-cashout-form";
    const active = document.activeElement;
    if (active?.closest?.(formSelector)) return true;
    return Array.from(document.querySelectorAll(formSelector)).some((form) => {
        const textFields = Array.from(form.querySelectorAll("input[type='text'], input[type='number'], textarea"));
        const fileFields = Array.from(form.querySelectorAll("input[type='file']"));
        return Boolean(
            textFields.some((field) => String(field.value || "").trim())
            || fileFields.some((field) => field.files?.length > 0)
            || form.dataset.submitting === "1"
        );
    });
}

function renderDashboardUnlessDeliveryFormActive() {
    if (deliveryFormIsActive()) return false;
    renderDashboard();
    return true;
}

async function refreshRoleRealtimeAlerts() {
    if (!roleNotificationEnabled()) return;
    try {
        const [orders, reviews, notifications] = await Promise.all([
            api("/orders").catch(() => ({ orders: state.orders })),
            api("/reviews").catch(() => ({ reviews: state.reviews })),
            api("/notifications").catch(() => ({ notifications: state.notifications })),
        ]);
        state.orders = orders.orders || [];
        state.reviews = reviews.reviews || [];
        state.notifications = notifications.notifications || [];
        syncDeliveryReadySound({ notify: true });
        if (roleDashboardType() === "Delivery" || roleDashboardType() === "Restaurant") {
            renderDashboardUnlessDeliveryFormActive();
        }
        syncRoleRealtimeAlerts({ notify: true });
    } catch (error) {
        console.warn("Realtime role alert refresh failed:", error);
    }
}

function startRoleRealtimeAlerts() {
    if (!roleNotificationEnabled()) return;
    if (roleRealtimeTimer) return;
    const intervalMs = roleDashboardType() === "Delivery" ? 2000 : 5000;
    roleRealtimeTimer = window.setInterval(refreshRoleRealtimeAlerts, intervalMs);
}

function refreshRoleDashboardLive(message = "") {
    if (roleRealtimeRefreshPromise) return roleRealtimeRefreshPromise;
    roleRealtimeRefreshPromise = loadData()
        .then(() => {
            syncDeliveryReadySound({ notify: false });
            renderDashboardUnlessDeliveryFormActive();
            syncRoleRealtimeAlerts();
            if (message) roleToast(message);
        })
        .catch((error) => console.warn("Role live refresh failed:", error))
        .finally(() => {
            roleRealtimeRefreshPromise = null;
        });
    return roleRealtimeRefreshPromise;
}

function roleWebSocketRole() {
    const role = normalizeRole(roleDashboardType() || state.user?.role_name);
    if (role === "delivery" || role === "delivery staff") return "delivery";
    if (role === "restaurant") return "restaurant";
    return role || "dashboard";
}

function roleRealtimeMessageText(data) {
    const title = data?.title || "ជូនដំណឹងថ្មី";
    const message = data?.message || data?.order_code || "";
    return message ? `${title}: ${message}` : title;
}

function setupRoleWebSocket() {
    if (!roleNotificationEnabled() || roleRealtimeSocket) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const params = new URLSearchParams({
        role: roleWebSocketRole(),
        user_id: roleNotificationUserId(),
        name: state.user?.name || "",
    });
    params.set("token", localStorage.getItem("of_access_token") || "");
    roleRealtimeSocket = new WebSocket(`${protocol}//${window.location.host}/ws?${params.toString()}`);

    roleRealtimeSocket.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === "connected") return;
            if (data.event !== "notification" && ![
                "new_order",
                "order_updated",
                "delivery_accepted",
                "delivery_unclaimed",
                "payment_updated",
                "delivery_photo_uploaded",
                "order_cancelled",
            ].includes(data.type)) return;

            triggerRoleNotificationRingFor(data);
            refreshRoleDashboardLive(roleRealtimeMessageText(data));
        } catch (error) {
            console.error("Role WS message error", error);
        }
    };

    roleRealtimeSocket.onopen = () => {
        refreshRoleDashboardLive();
    };

    roleRealtimeSocket.onclose = () => {
        roleRealtimeSocket = null;
        window.setTimeout(setupRoleWebSocket, 3000);
    };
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

function qrImageUrl(value) {
    return `${API}/payments/qr?data=${encodeURIComponent(value)}`;
}

function dateKey(value) {
    return String(value || "").slice(0, 10);
}

function todayKey() {
    return new Date().toISOString().slice(0, 10);
}

function formatDate(value) {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function statusClass(status) {
    return String(status || "").toLowerCase().replace(/\s+/g, "-");
}

const STATUS_LABELS = {
    Pending: "រង់ចាំ",
    Confirmed: "បានបញ្ជាក់",
    Preparing: "កំពុងរៀបចំ",
    Ready: "រួចរាល់យក",
    "Ready for Delivery": "រួចរាល់សម្រាប់អ្នកដឹក",
    "Out for Delivery": "កំពុងដឹក",
    Delivering: "កំពុងដឹក",
    Arrived: "ដល់ទីតាំង",
    "Delivery Failed": "ដឹកបរាជ័យ",
    Delivered: "បានដឹកជូន",
    Completed: "បានបញ្ចប់",
    Cancelled: "បានលុប",
    Paid: "បានបង់",
    Failed: "បរាជ័យ",
};

function statusLabel(status) {
    return STATUS_LABELS[status] || status || "-";
}

function isDelivered(order) {
    return ["Delivered", "Completed"].includes(order.status);
}

function isActiveOrder(order) {
    return !["Cancelled", "Delivered", "Completed", "Delivery Failed"].includes(order.status);
}

function orderItemsLabel(order) {
    const items = order.items || [];
    if (!items.length) return "No items";
    return items.map((item) => `${item.qty}x ${escapeHtml(item.food_name || "Item")}`).join("<br>");
}

function userOrders() {
    return state.orders.filter((order) => {
        if (state.user?.id && String(order.user_id || "") === String(state.user.id)) return true;
        if (state.user?.phone && String(order.phone || "") === String(state.user.phone)) return true;
        return state.user?.name && String(order.customer_name || "").toLowerCase() === String(state.user.name).toLowerCase();
    });
}

function todayOrders(orders = state.orders) {
    const today = todayKey();
    return orders.filter((order) => dateKey(order.created_at) === today);
}

function addDays(date, amount) {
    const next = new Date(date);
    next.setDate(next.getDate() + amount);
    return next;
}

function shortDateLabel(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value || "").slice(5, 10);
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function setHeader(roleName, subtitle, title = `${roleName} Dashboard`) {
    document.querySelector("#roleUserName").textContent = state.user?.name || roleName;
    document.querySelector("#roleDashboardTitle").textContent = title;
    document.querySelector("#roleDashboardSubtitle").textContent = subtitle;
}

function renderStats(cards) {
    document.querySelector("#roleStats").innerHTML = cards.map((card) => `
        <article class="role-stat-card">
            <span>${escapeHtml(card.label)}</span>
            <strong>${escapeHtml(card.value)}</strong>
        </article>
    `).join("");
}

function clearStats() {
    const node = document.querySelector("#roleStats");
    if (node) node.innerHTML = "";
}

function renderActions(actions) {
    const node = document.querySelector("#roleQuickActions");
    if (!node) return;
    const panel = node.closest(".role-panel");
    if (panel) panel.hidden = false;
    node.innerHTML = actions.map((action) => {
        const content = `<strong>${escapeHtml(action.label)}</strong><small>${escapeHtml(action.description)}</small>`;
        return action.href
            ? `<a class="role-action" href="${action.href}">${content}</a>`
            : `<span class="role-action">${content}</span>`;
    }).join("");
}

function clearActions() {
    const node = document.querySelector("#roleQuickActions");
    if (!node) return;
    node.innerHTML = "";
    const panel = node.closest(".role-panel");
    if (panel) panel.hidden = true;
}

function table(headers, rows) {
    if (!rows.length) return `<div class="role-empty">មិនទាន់មានទិន្នន័យ។</div>`;
    return `
        <table>
            <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead>
            <tbody>${rows.join("")}</tbody>
        </table>
    `;
}

async function updateOrderStatus(orderId, status) {
    try {
        if (status === "Arrived") {
            await api(`/orders/${encodeURIComponent(orderId)}/arrived`, {
                method: "PATCH",
                body: JSON.stringify({ driver_id: deliveryCurrentDriverId() }),
            });
        } else {
            await api(`/orders/${orderId}/status`, {
                method: "PATCH",
                body: JSON.stringify({ status }),
            });
        }
        await loadData();
        syncDeliveryReadySound({ notify: false });
        renderDashboard();
    } catch (error) {
        alert(error.message);
    }
}

function restaurantNextStatus(status) {
    return {
        Pending: "Preparing",
        Confirmed: "Preparing",
        Preparing: "Ready",
    }[status];
}

function deliveryNextStatus(status) {
    return {
        Ready: "Out for Delivery",
        Delivering: "Arrived",
        "Out for Delivery": "Arrived",
        Arrived: "Delivered",
    }[status];
}

const DELIVERY_ORDER_HEADERS = ["លេខ Order", "ហាង", "ទីតាំង User", "ទំនាក់ទំនង", "ទូទាត់", "រូប/បញ្ហា", "ស្ថានភាព", "បន្ទាប់"];
const DELIVERY_AVAILABLE_HEADERS = ["លេខ Order", "ហាង", "ទីតាំង User", "ទំនាក់ទំនង", "ទូទាត់", "ស្ថានភាព", "យក"];

function orderPhone(order) {
    return order.customer_phone || order.phone || "";
}

function orderEmail(order) {
    return order.customer_email || order.email || "";
}

function orderCoordinates(order) {
    const rawLat = order.delivery_latitude;
    const rawLng = order.delivery_longitude;
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    const hasLat = rawLat !== undefined && rawLat !== null && rawLat !== "";
    const hasLng = rawLng !== undefined && rawLng !== null && rawLng !== "";
    if (!hasLat || !hasLng || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng, label: `${lat.toFixed(6)}, ${lng.toFixed(6)}` };
}

function deliveryMapUrl(order, route = false) {
    const coords = orderCoordinates(order);
    if (coords) {
        const destination = `${coords.lat.toFixed(6)},${coords.lng.toFixed(6)}`;
        return route
            ? `https://www.google.com/maps/dir/?api=1&destination=${destination}`
            : `https://www.google.com/maps?q=${destination}`;
    }
    if (order.delivery_map_url) return order.delivery_map_url;
    if (order.address) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.address)}`;
    return "";
}

function deliveryLocationText(order) {
    const coords = orderCoordinates(order);
    if (coords) return `GPS: ${coords.label}`;
    return order.address || "មិនទាន់មានអាសយដ្ឋាន";
}

function deliveryLocationHtml(order) {
    const coords = orderCoordinates(order);
    const mapUrl = deliveryMapUrl(order);
    const routeUrl = deliveryMapUrl(order, true);
    return `
        <div class="delivery-location-card">
            <strong><i class="fas fa-location-dot" aria-hidden="true"></i> ${escapeHtml(order.address || "ទីតាំងអតិថិជន")}</strong>
            <span>${coords ? `GPS: ${escapeHtml(coords.label)}` : "ប្រើអាសយដ្ឋានសម្រាប់ស្វែងរក"}</span>
            <div class="delivery-mini-map" aria-hidden="true">
                <span class="delivery-map-pin"></span>
                <span class="delivery-map-route"></span>
            </div>
            <div class="delivery-map-actions">
                ${mapUrl ? `<a href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener"><i class="fas fa-map"></i> Map</a>` : ""}
                ${routeUrl ? `<a href="${escapeHtml(routeUrl)}" target="_blank" rel="noopener"><i class="fas fa-route"></i> Route</a>` : ""}
            </div>
        </div>
    `;
}

function deliveryContactHtml(order) {
    const phone = orderPhone(order);
    const email = orderEmail(order);
    return `
        <div class="delivery-contact-card">
            <strong>${escapeHtml(order.customer_name || "អតិថិជន")}</strong>
            <span><i class="fas fa-phone" aria-hidden="true"></i> ${phone ? escapeHtml(phone) : "-"}</span>
            <span><i class="fas fa-envelope" aria-hidden="true"></i> ${email ? escapeHtml(email) : "-"}</span>
            <div class="delivery-contact-actions">
                ${phone ? `<a href="tel:${encodeURIComponent(phone)}">Call</a>` : ""}
                ${phone ? `<button type="button" data-delivery-contact="${escapeHtml(order.id)}" data-contact-action="call">Log Call</button>` : ""}
                <button type="button" data-delivery-contact="${escapeHtml(order.id)}" data-contact-action="chat">Chat</button>
                ${email ? `<a href="mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(`Order ${order.order_code || order.id}`)}">Gmail</a>` : ""}
            </div>
            <small>${Number(order.driver_call_count || 0)} calls / ${Number(order.driver_chat_count || 0)} chats</small>
        </div>
    `;
}

function deliveryPaymentHtml(order) {
    const payment = order.payment || {};
    const qr = payment.bakong_qr || "";
    const isPaid = String(order.payment_status || "").toLowerCase() === "paid";
    const amount = payment.amount || order.total || 0;
    const method = order.payment_method || "Pay on Delivery QR";
    return `
        <div class="delivery-payment-card ${isPaid ? "is-paid" : ""}">
            <strong>${isPaid ? "បានបង់រួច" : "ចាំបង់ពេលដល់"}</strong>
            <span>${escapeHtml(method)} • ${money(amount)}</span>
            ${!isPaid && qr ? `
                <img src="${escapeHtml(qrImageUrl(qr))}" alt="Delivery payment QR">
                <small>ABA / Wing / Bakong scan បាន</small>
                <div class="delivery-payment-actions">
                    <button class="role-status-btn secondary" type="button" data-check-payment="${escapeHtml(order.id)}">Check Payment</button>
                    <button class="role-status-btn" type="button" data-mark-payment-paid="${escapeHtml(order.id)}">បានបង់</button>
                </div>
            ` : ""}
            ${!isPaid && !qr ? `<small>មិនទាន់មាន QR សម្រាប់ order នេះ</small>` : ""}
        </div>
    `;
}

function deliveryPhotoHtml(order) {
    const photo = order.delivery_photo_url || "";
    return `
        <div class="delivery-photo-tool">
            ${photo ? `<a class="delivery-photo-preview" href="${escapeHtml(photo)}" target="_blank" rel="noopener"><img src="${escapeHtml(photo)}" alt="Delivery photo"></a>` : `<span class="delivery-photo-empty">មិនទាន់មានរូប</span>`}
            ${order.delivery_note ? `<small>${escapeHtml(order.delivery_note)}</small>` : ""}
            <form class="delivery-photo-form" data-delivery-photo="${escapeHtml(order.id)}">
                <input type="file" name="photo" accept="image/*" required>
                <input type="text" name="note" placeholder="បញ្ហា/ចំណាំ">
                <button class="role-status-btn secondary" type="submit">Upload</button>
            </form>
        </div>
    `;
}

async function uploadDeliveryPhoto(form) {
    const orderId = form.dataset.deliveryPhoto;
    const data = new FormData(form);
    data.append("driver_id", state.user?.id || "");
    const button = form.querySelector("button[type='submit']");
    const originalText = button?.textContent || "Upload";
    form.dataset.submitting = "1";
    if (button) {
        button.disabled = true;
        button.textContent = "Uploading...";
    }
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/delivery-photo`, {
            method: "POST",
            body: data,
        });
        await loadData();
        renderDashboard();
    } catch (error) {
        alert(error.message);
    } finally {
        delete form.dataset.submitting;
        if (button) {
            button.disabled = false;
            button.textContent = originalText;
        }
    }
}

async function checkDeliveryPayment(orderId) {
    try {
        const data = await api("/payments/bakong/check", {
            method: "POST",
            body: JSON.stringify({ order_id: orderId }),
        });
        await loadData();
        renderDashboard();
        alert(data.paid ? "បានបង់ប្រាក់រួចរាល់។" : "មិនទាន់ឃើញការទូទាត់ទេ។");
    } catch (error) {
        alert(error.message);
    }
}

async function markDeliveryPaymentPaid(orderId) {
    const confirmed = window.confirm("បញ្ជាក់ថា customer បាន scan QR និងបង់ប្រាក់រួចហើយ?");
    if (!confirmed) return;
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/payment-status`, {
            method: "PATCH",
            body: JSON.stringify({ payment_status: "Paid" }),
        });
        await loadData();
        renderDashboard();
    } catch (error) {
        alert(error.message);
    }
}

async function logDeliveryContact(orderId, action) {
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/delivery-contact-log`, {
            method: "POST",
            body: JSON.stringify({
                driver_id: deliveryCurrentDriverId(),
                action,
            }),
        });
        await loadData();
        renderDashboard();
        roleToast(action === "call" ? "បានកត់ត្រាការហៅទូរសព្ទ" : "បានកត់ត្រា Chat");
    } catch (error) {
        alert(error.message);
    }
}

async function markDeliveryFailed(form) {
    const orderId = form?.dataset?.deliveryFailed;
    if (!orderId) return;
    const reason = form.querySelector("select[name='reason']")?.value || "";
    const note = form.querySelector("input[name='note']")?.value || "";
    const confirmed = window.confirm(`Mark delivery failed?\nReason: ${reason}`);
    if (!confirmed) return;

    const button = form.querySelector("button[type='submit']");
    const originalText = button?.textContent || "Delivery Failed";
    if (button) {
        button.disabled = true;
        button.textContent = "Saving...";
    }
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/delivery-failed`, {
            method: "PATCH",
            body: JSON.stringify({
                driver_id: deliveryCurrentDriverId(),
                reason,
                note,
            }),
        });
        await loadData();
        renderDashboard();
        roleToast("Delivery failure recorded.");
    } catch (error) {
        alert(error.message);
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalText;
        }
    }
}

async function acceptDeliveryOrder(button) {
    const orderId = button?.dataset?.acceptDelivery;
    if (!orderId) return;
    const localOrder = state.orders.find((order) => String(order.id) === String(orderId) || String(order._id) === String(orderId));
    if (localOrder && !deliveryIsAvailable(localOrder)) {
        await loadData();
        renderDashboard();
        roleToast(deliveryOrderDriverId(localOrder) ? "Order នេះមានអ្នកដឹកយករួចហើយ។" : "Order នេះមិនទាន់អាចយកបានទេ។");
        return;
    }
    const originalText = button.textContent;
    button.disabled = true;
    button.textContent = "កំពុងយក...";
    try {
        await api(`/orders/${encodeURIComponent(orderId)}/accept-delivery`, {
            method: "PATCH",
            body: JSON.stringify({
                driver_id: state.user?.id || "",
                driver_name: state.user?.name || "",
                driver_email: state.user?.email || "",
            }),
        });
        await loadData();
        renderDashboard();
        roleToast("អ្នកបានយក Order នេះរួចហើយ");
    } catch (error) {
        await loadData().catch(() => {});
        renderDashboard();
        const message = String(error.message || "");
        if (message.includes("already taken")) {
            roleToast("Order នេះមានអ្នកដឹកផ្សេងចុចយកមុនហើយ។");
        } else if (message.includes("not available") || message.includes("no longer available")) {
            roleToast("Order នេះមិនអាចយកបានទៀតទេ។");
        } else {
            alert(error.message);
        }
    } finally {
        button.disabled = false;
        button.textContent = originalText;
    }
}

function deliveryRows(orders, renderRow) {
    if (!orders.length) return `<p class="delivery-focus-empty">មិនទាន់មានទិន្នន័យ។</p>`;
    return `<ul>${orders.slice(0, 4).map(renderRow).join("")}</ul>`;
}

function renderDeliveryFocusGrid(available, assigned, completed) {
    const node = document.querySelector("#deliveryFocusGrid");
    if (!node) return;
    const restaurant = state.restaurants[0] || {};
    const pickupName = restaurant.name || "ភោជនីយដ្ឋាន";
    const pickupAddress = restaurant.address || "យកម្ហូបនៅហាង";
    const earningSummary = driverCompletedEarningSummary(completed);
    node.innerHTML = `
        <article id="deliveryAssignedOrdersPanel" class="delivery-focus-card">
            <span><i class="fas fa-bolt" aria-hidden="true"></i> Order អាចយកបាន</span>
            <strong>${numberLabel(available.length)} Order</strong>
            ${deliveryRows(available, (order) => `
                <li><b>${escapeHtml(order.order_code || order.id)}</b><small>${escapeHtml(order.customer_name || "អតិថិជន")}</small></li>
            `)}
        </article>
        <article id="deliveryPickupLocationPanel" class="delivery-focus-card">
            <span><i class="fas fa-store" aria-hidden="true"></i> ទីតាំងយកម្ហូប</span>
            <strong>${escapeHtml(pickupName)}</strong>
            <p>${escapeHtml(pickupAddress)}</p>
        </article>
        <article id="deliveryCustomerLocationPanel" class="delivery-focus-card">
            <span><i class="fas fa-location-dot" aria-hidden="true"></i> ទីតាំងអតិថិជន</span>
            <strong>${numberLabel(assigned.filter((order) => order.address).length)} ទីតាំង</strong>
            ${deliveryRows(assigned, (order) => `
                <li><b>${escapeHtml(order.customer_name || "អតិថិជន")}</b><small>${escapeHtml(deliveryLocationText(order))}</small></li>
            `)}
        </article>
        <article id="deliveryStatusPanel" class="delivery-focus-card">
            <span><i class="fas fa-truck-fast" aria-hidden="true"></i> ស្ថានភាពដឹក</span>
            <strong>${numberLabel(assigned.length)} Order របស់ខ្ញុំ</strong>
            ${deliveryRows(assigned, (order) => `
                <li><b>${escapeHtml(order.order_code || order.id)}</b><small>${escapeHtml(statusLabel(order.status))}</small></li>
            `)}
        </article>
        <article id="deliveryCompletedSummaryPanel" class="delivery-focus-card">
            <span><i class="fas fa-circle-check" aria-hidden="true"></i> ដឹករួច</span>
            <strong>${numberLabel(completed.length)} Order</strong>
            <p>មើលប្រវត្តិដឹកជញ្ជូននៅខាងក្រោម។</p>
        </article>
        <article id="deliveryEarningsSummaryPanel" class="delivery-focus-card">
            <span><i class="fas fa-wallet" aria-hidden="true"></i> ចំណូល</span>
            <strong>${money(driverWalletBalance())}</strong>
            <p>គណនាពី Order ដែលបានដឹកជូនរួច។</p>
        </article>
    `;
}

const DELIVERY_PAGE_LINKS = [
    { key: "orders", href: "/delivery/orders", label: "Order បាន Assign", description: "មើល Order ដែលត្រូវទៅយក និងដឹកជូន។" },
    { key: "pickup", href: "/delivery/pickup-location", label: "ទីតាំងយកម្ហូប", description: "មើលអាសយដ្ឋានហាងសម្រាប់ទៅយកម្ហូប។" },
    { key: "customer", href: "/delivery/customer-location", label: "ទីតាំងអតិថិជន", description: "មើលអាសយដ្ឋានដឹកទៅអតិថិជន។" },
    { key: "status", href: "/delivery/status", label: "ស្ថានភាពដឹក", description: "Update បានយកម្ហូប កំពុងដឹក និងបានដឹកជូន។" },
    { key: "completed", href: "/delivery/completed", label: "ដឹករួច", description: "មើលបញ្ជី Order ដែលបានដឹកជូនរួច។" },
    { key: "earnings", href: "/delivery/earnings", label: "ចំណូល", description: "មើលចំណូលប៉ាន់ស្មានពី Order ដែលបានបញ្ចប់។" },
    { key: "history", href: "/delivery/history", label: "ប្រវត្តិដឹក", description: "មើលប្រវត្តិការដឹកជញ្ជូន។" },
];

function deliveryPageKey() {
    const path = window.location.pathname.replace(/\/$/, "");
    const item = DELIVERY_PAGE_LINKS.find((link) => link.href === path);
    return item?.key || "orders";
}

function deliveryPageActions() {
    return DELIVERY_PAGE_LINKS.filter((link) => link.key !== "dashboard").map((link) => ({
        label: link.label,
        description: link.description,
        href: link.href,
    }));
}

function markDeliveryNavigation() {
    if (document.body.dataset.roleDashboard !== "Delivery") return;
    const currentPath = window.location.pathname.replace(/\/$/, "") || "/delivery/orders";
    document.querySelectorAll(".role-nav a").forEach((link) => {
        const linkPath = new URL(link.getAttribute("href"), window.location.origin).pathname.replace(/\/$/, "");
        link.classList.toggle("active", linkPath === currentPath);
    });
}

function deliveryOrderActive(order) {
    return String(order.order_type || "").toLowerCase() === "delivery" && !["Cancelled", "Delivered", "Completed", "Delivery Failed"].includes(order.status);
}

function deliveryOrderDriverId(order) {
    return String(order.driver_id || order.delivery_driver_id || "").trim();
}

function deliveryCurrentDriverId() {
    return String(state.user?.id || state.user?._id || state.user?.user_id || "").trim();
}

function deliveryIsMine(order) {
    const driverId = deliveryCurrentDriverId();
    return Boolean(driverId && deliveryOrderDriverId(order) === driverId);
}

const DELIVERY_CLAIMABLE_STATUSES = new Set(["Pending", "Confirmed", "Preparing", "Ready", "Ready for Delivery", "Out for Delivery", "Delivering"]);

function deliveryIsAvailable(order) {
    return deliveryOrderActive(order)
        && !deliveryOrderDriverId(order)
        && DELIVERY_CLAIMABLE_STATUSES.has(String(order.status || ""));
}

function deliveryAvailableOrders() {
    return state.orders.filter(deliveryIsAvailable);
}

function deliveryAssignedOrders() {
    return state.orders.filter((order) => deliveryOrderActive(order) && deliveryIsMine(order));
}

function deliveryCompletedOrders() {
    return state.orders.filter((order) => String(order.order_type || "").toLowerCase() === "delivery" && isDelivered(order) && deliveryIsMine(order));
}

function driverWalletBalance() {
    const walletBalance = Number(state.driverWallet?.balance);
    if (Number.isFinite(walletBalance)) return Math.max(walletBalance, 0);
    return Math.max(Number(state.user?.wallet_balance || 0), 0);
}

function driverPendingWithdrawals() {
    return (state.driverWithdrawalRequests || []).filter((request) =>
        ["Pending", "Processing"].includes(String(request.status || ""))
    );
}

function driverPendingWithdrawalTotal() {
    return roundMoney(driverPendingWithdrawals().reduce((sum, request) => sum + Number(request.amount || 0), 0));
}

function driverAvailableWithdrawalBalance() {
    return roundMoney(Math.max(driverWalletBalance() - driverPendingWithdrawalTotal(), 0));
}

function driverCompletedEarningSummary(completed = deliveryCompletedOrders()) {
    return completed.reduce((summary, order) => {
        const deliveryFee = Math.max(Number(order.delivery_fee || 0), 0);
        const tipAmount = Math.max(Number(order.tip_amount || 0), 0);
        summary.deliveryFee += deliveryFee;
        summary.tips += tipAmount;
        summary.total += deliveryFee + tipAmount;
        return summary;
    }, { deliveryFee: 0, tips: 0, total: 0 });
}

function driverWalletDescriptionKhmer(item = {}) {
    const type = String(item.type || item.transaction_type || "");
    const points = Number(item.points || 0);
    const labels = {
        driver_tip: "លុយធីបពីអតិថិជន",
        driver_delivery_fee: "ថ្លៃដឹកជញ្ជូន",
        driver_withdrawal_completed: "ដកប្រាក់បានជោគជ័យ",
        points_earned: points ? `បាន ${Math.abs(points)} ពិន្ទុពីការបញ្ជាទិញ` : "បានពិន្ទុពីការបញ្ជាទិញ",
        points_redeemed: "ប្ដូរពិន្ទុទៅកាបូបប្រាក់",
        referral_points: "ពិន្ទុណែនាំមិត្តភក្ដិ",
        top_up: "បញ្ចូលលុយកាបូបប្រាក់",
        free_delivery_pass: "ទិញកញ្ចប់ដឹកជញ្ជូនឥតគិតថ្លៃ",
        wallet_payment: "ទូទាត់ដោយកាបូបប្រាក់",
        wallet_refund: "បង្វិលប្រាក់ចូលកាបូប",
    };
    return labels[type] || item.description || "កាបូបប្រាក់";
}

function driverWithdrawalStatusKhmer(status) {
    const labels = {
        Processing: "កំពុងដំណើរការ",
        Failed: "បង់ប្រាក់បរាជ័យ",
        Pending: "កំពុងរង់ចាំ",
        Completed: "បានបញ្ចប់",
        Rejected: "បានបដិសេធ",
    };
    return labels[status] || status || "-";
}

function formatKhmerDate(value) {
    if (!value) return "-";
    const date = new Date(String(value).replace(" ", "T"));
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("km-KH", { year: "numeric", month: "short", day: "numeric" });
}

function driverWalletHistoryHtml(limit = 6) {
    const transactions = (state.driverWalletTransactions || []).slice(0, limit);
    if (!transactions.length) return `<div class="role-empty">មិនទាន់មានប្រវត្តិកាបូបប្រាក់។</div>`;
    return table(["កាលបរិច្ឆេទ", "ប្រភេទ", "ចំនួន"], transactions.map((item) => {
        const amount = Number(item.amount || 0);
        const points = Number(item.points || 0);
        const value = points ? `${points > 0 ? "+" : ""}${points} ពិន្ទុ` : `${amount >= 0 ? "+" : ""}${money(amount)}`;
        return `
            <tr>
                <td>${formatKhmerDate(item.created_at)}</td>
                <td><strong>${escapeHtml(driverWalletDescriptionKhmer(item))}</strong></td>
                <td>${escapeHtml(value)}</td>
            </tr>
        `;
    }));
}

function driverCashoutFormHtml() {
    const balance = driverAvailableWithdrawalBalance();
    const disabled = balance < 5 ? "disabled" : "";
    const savedQr = String(state.savedPayoutQrUrl || "");
    return `
        <form class="driver-cashout-form" data-driver-cashout enctype="multipart/form-data">
            <div class="driver-cashout-head">
                <strong><i class="fas fa-money-bill-transfer" aria-hidden="true"></i> ស្នើសុំដកប្រាក់</strong>
                <span>អាចដកបាន ${money(balance)}</span>
            </div>
            <div class="driver-cashout-grid">
                <label>
                    ចំនួនទឹកប្រាក់
                    <input name="amount" type="number" min="5" max="${balance.toFixed(2)}" step="0.01" placeholder="យ៉ាងតិច $5.00" ${disabled} required>
                </label>
                <label>
                    ធនាគារ / កាបូបឌីជីថល
                    <select name="bank_name" ${disabled} required>
                        <option value="ABA">ABA</option>
                        <option value="ACLEDA">ACLEDA</option>
                        <option value="Bakong">Bakong</option>
                        <option value="Wing">Wing</option>
                        <option value="Other">Other</option>
                    </select>
                </label>
                <label>
                    ឈ្មោះគណនី
                    <input name="account_name" type="text" maxlength="100" placeholder="ឈ្មោះគណនី" ${disabled}>
                </label>
                <label>
                    លេខគណនី
                    <input name="account_number" type="text" maxlength="60" placeholder="លេខគណនី" ${disabled} required>
                </label>
                <label>
                    ABA/Bakong QR
                    <input name="payout_qr" type="file" accept="image/jpeg,image/png,image/webp" ${disabled} ${savedQr ? "" : "required"}>
                </label>
                ${savedQr ? `
                    <label>
                        <span>QR ដែលបានរក្សាទុក</span>
                        <span><input name="use_saved_qr" type="checkbox" value="true" checked ${disabled}> ប្រើ QR ដែលបានរក្សាទុក</span>
                        <a href="${escapeHtml(savedQr)}" target="_blank" rel="noopener">មើល QR</a>
                    </label>
                ` : ""}
                <label>
                    កំណត់ចំណាំ
                    <input name="note" type="text" maxlength="240" placeholder="បំពេញបន្ថែម ប្រសិនបើមាន" ${disabled}>
                </label>
            </div>
            <small>អាចស្នើបាន ១ ដងក្នុងមួយថ្ងៃ និងចំនួនអប្បបរមា $5.00។</small>
            <button class="role-status-btn" type="submit" ${disabled}>
                <i class="fas fa-paper-plane" aria-hidden="true"></i> ស្នើសុំដកប្រាក់
            </button>
        </form>
    `;
}

function driverWithdrawalRequestsHtml(limit = 8) {
    const requests = (state.driverWithdrawalRequests || []).slice(0, limit);
    if (!requests.length) return `<div class="role-empty">មិនទាន់មានសំណើដកប្រាក់។</div>`;
    return table(["កាលបរិច្ឆេទ", "ធនាគារ / កាបូបឌីជីថល", "ចំនួន", "ស្ថានភាព"], requests.map((request) => `
        <tr>
            <td>${formatKhmerDate(request.created_at || request.requested_at)}</td>
            <td>
                <strong>${escapeHtml(request.bank_name || "ធនាគារ / កាបូបឌីជីថល")}</strong>
                <br><span>${escapeHtml(request.account_number || request.aba_account_number || "-")}</span>
                ${request.payout_qr_url ? `<br><a href="${escapeHtml(request.payout_qr_url)}" target="_blank" rel="noopener">មើល QR</a>` : ""}
            </td>
            <td>${money(request.amount)}</td>
            <td>
                <span class="badge ${statusClass(request.status)}">${escapeHtml(driverWithdrawalStatusKhmer(request.status || "Pending"))}</span>
                ${request.payment_proof_url ? `<br><a href="${escapeHtml(request.payment_proof_url)}" target="_blank" rel="noopener">មើលបង្កាន់ដៃ</a>` : ""}
            </td>
        </tr>
    `));
}

function driverEarningsOverviewHtml(completed = deliveryCompletedOrders()) {
    const summary = driverCompletedEarningSummary(completed);
    return `
        <div class="driver-wallet-grid">
            <article>
                <span>សមតុល្យកាបូបប្រាក់</span>
                <strong>${money(driverWalletBalance())}</strong>
            </article>
            <article>
                <span>ប្រាក់អាចដកបាន</span>
                <strong>${money(driverAvailableWithdrawalBalance())}</strong>
            </article>
            <article>
                <span>ថ្លៃដឹកបានទទួល</span>
                <strong>${money(summary.deliveryFee)}</strong>
            </article>
            <article>
                <span>លុយធីប</span>
                <strong>${money(summary.tips)}</strong>
            </article>
            <article>
                <span>ចំណូលសរុប</span>
                <strong>${money(summary.total)}</strong>
            </article>
        </div>
        ${driverCashoutFormHtml()}
        <h3 class="driver-wallet-title">ប្រវត្តិកាបូបប្រាក់</h3>
        ${driverWalletHistoryHtml()}
        <h3 class="driver-wallet-title">ប្រវត្តិសំណើដកប្រាក់</h3>
        ${driverWithdrawalRequestsHtml()}
    `;
}

function deliveryRestaurant() {
    return state.restaurants[0] || {};
}

const DELIVERY_FAILURE_REASONS = [
    { value: "Food damaged", label: "ម្ហូបកំពប់ / ខូច" },
    { value: "Wrong food", label: "ម្ហូបខុស" },
    { value: "Traffic accident", label: "មានគ្រោះថ្នាក់" },
    { value: "Motorcycle broken", label: "ម៉ូតូខូច" },
    { value: "Restaurant not found", label: "រកហាងមិនឃើញ" },
    { value: "Customer not found", label: "រកអតិថិជនមិនឃើញ" },
    { value: "Customer did not answer phone", label: "អតិថិជនមិនលើកទូរស័ព្ទ" },
    { value: "Customer refused to receive order", label: "អតិថិជនបដិសេធទទួល" },
    { value: "Incorrect address", label: "អាសយដ្ឋានខុស" },
    { value: "Other", label: "ផ្សេងៗ" },
];

function deliveryFailureIsCustomerFault(reason) {
    const value = String(reason || "").toLowerCase();
    if (value.includes("restaurant") || value.includes("food") || value.includes("motorcycle") || value.includes("accident")) {
        return false;
    }
    return value.includes("customer") || value.includes("address") || value.includes("receive") || value.includes("answer");
}

function deliveryWaitRemaining(order) {
    const deadline = roleAlertDate(order.waiting_deadline_at);
    if (!deadline) return 0;
    return Math.max(Math.ceil((deadline.getTime() - Date.now()) / 1000), 0);
}

function deliveryWaitLabel(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function updateDeliveryWaitControlsLegacy() {
    document.querySelectorAll("[data-wait-deadline]").forEach((node) => {
        const deadline = roleAlertDate(node.dataset.waitDeadline);
        if (!deadline) return;
        const remaining = Math.max(Math.ceil((deadline.getTime() - Date.now()) / 1000), 0);
        const form = node.closest(".delivery-failure-form");
        const hasContact = form?.dataset.hasContact === "1";
        const hasEvidence = form?.dataset.hasEvidence === "1";
        const canFail = remaining <= 0 && hasContact && hasEvidence;
        const requirements = [
            remaining > 0 ? `wait ${deliveryWaitLabel(remaining)}` : "",
            hasContact ? "" : "log call/chat",
            hasEvidence ? "" : "upload photo",
        ].filter(Boolean).join(" · ");
        node.textContent = canFail ? "Ready to record failure" : `Need ${requirements || "review"}`;
        form?.querySelectorAll("select, input, button").forEach((control) => {
            control.disabled = !canFail;
        });
    });
}

function deliveryNextLabel(next) {
    if (next === "Out for Delivery") return "បានយកម្ហូប";
    if (next === "Arrived") return "Arrived";
    if (next === "Delivered") return "Complete Delivery";
    return next || "-";
}

function deliveryFailureToolHtmlLegacy(order) {
    if (String(order.status || "") !== "Arrived") return "";
    const remaining = deliveryWaitRemaining(order);
    const hasContact = Number(order.driver_call_count || 0) + Number(order.driver_chat_count || 0) > 0;
    const hasEvidence = Boolean(order.delivery_photo_url);
    const canFail = remaining <= 0 && hasContact && hasEvidence;
    const requirements = [
        remaining > 0 ? `wait ${deliveryWaitLabel(remaining)}` : "",
        hasContact ? "" : "log call/chat",
        hasEvidence ? "" : "upload photo",
    ].filter(Boolean).join(" · ");
    return `
        <form class="delivery-failure-form" data-delivery-failed="${escapeHtml(order.id)}" data-has-contact="${hasContact ? "1" : "0"}" data-has-evidence="${hasEvidence ? "1" : "0"}">
            <strong data-wait-deadline="${escapeHtml(order.waiting_deadline_at || "")}">
                ${canFail ? "Ready to record failure" : `Need ${requirements || "review"}`}
            </strong>
            <select name="reason" ${canFail ? "" : "disabled"}>
                ${DELIVERY_FAILURE_REASONS.map((reason) => `<option value="${escapeHtml(reason)}">${escapeHtml(reason)}</option>`).join("")}
            </select>
            <input name="note" type="text" placeholder="Note" ${canFail ? "" : "disabled"}>
            <button class="role-status-btn secondary" type="submit" ${canFail ? "" : "disabled"}>
                Delivery Failed
            </button>
        </form>
    `;
}

function updateDeliveryWaitControls() {
    document.querySelectorAll("[data-wait-deadline]").forEach((node) => {
        const form = node.closest(".delivery-failure-form");
        const deadline = roleAlertDate(node.dataset.waitDeadline);
        const reason = form?.querySelector("select[name='reason']")?.value || "";
        const customerFault = deliveryFailureIsCustomerFault(reason);
        if (!form || (!deadline && customerFault)) return;
        const remaining = deadline ? Math.max(Math.ceil((deadline.getTime() - Date.now()) / 1000), 0) : 0;
        const hasContact = form.dataset.hasContact === "1";
        const hasEvidence = form.dataset.hasEvidence === "1";
        const canReport = customerFault ? remaining <= 0 && hasContact && hasEvidence : true;
        const requirements = customerFault
            ? [
                remaining > 0 ? `wait ${deliveryWaitLabel(remaining)}` : "",
                hasContact ? "" : "log call/chat",
                hasEvidence ? "" : "upload photo",
            ].filter(Boolean).join(" · ")
            : "ready for admin review";
        node.textContent = canReport ? "Ready to report issue" : `Need ${requirements || "review"}`;
        form.querySelectorAll("input, button").forEach((control) => {
            control.disabled = !canReport;
        });
        const select = form.querySelector("select[name='reason']");
        if (select) select.disabled = false;
    });
}

function deliveryFailureToolHtml(order) {
    const reportableStatuses = new Set(["Pending", "Confirmed", "Preparing", "Ready", "Out for Delivery", "Delivering", "Arrived"]);
    if (!reportableStatuses.has(String(order.status || ""))) return "";
    const hasContact = Number(order.driver_call_count || 0) + Number(order.driver_chat_count || 0) > 0;
    const hasEvidence = Boolean(order.delivery_photo_url);
    return `
        <form class="delivery-failure-form" data-delivery-failed="${escapeHtml(order.id)}" data-has-contact="${hasContact ? "1" : "0"}" data-has-evidence="${hasEvidence ? "1" : "0"}">
            <strong data-wait-deadline="${escapeHtml(order.waiting_deadline_at || "")}">
                Ready to report issue
            </strong>
            <select name="reason">
                ${DELIVERY_FAILURE_REASONS.map((reason) => `<option value="${escapeHtml(reason.value)}">${escapeHtml(reason.label)}</option>`).join("")}
            </select>
            <input name="note" type="text" placeholder="Note">
            <button class="role-status-btn secondary" type="submit">
                Report Problem
            </button>
        </form>
    `;
}

function deliveryOrderRows(orders, withAction = true) {
    const restaurant = deliveryRestaurant();
    return orders.map((order) => {
        const next = deliveryNextStatus(order.status);
        const nextLabel = deliveryNextLabel(next);
        const actionHtml = withAction
            ? `${next ? `<button class="role-status-btn" type="button" data-order-status="${order.id}" data-next-status="${next}">${escapeHtml(nextLabel)}</button>` : ""}${deliveryFailureToolHtml(order) || (!next ? "-" : "")}`
            : "-";
        return `
            <tr>
                <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${formatDate(order.created_at)}</span></td>
                <td>${escapeHtml(restaurant.name || "ភោជនីយដ្ឋាន")}<br><span>${escapeHtml(restaurant.address || "យកម្ហូបនៅហាង")}</span></td>
                <td>${deliveryLocationHtml(order)}</td>
                <td>${deliveryContactHtml(order)}</td>
                <td>${deliveryPaymentHtml(order)}</td>
                <td>${deliveryPhotoHtml(order)}</td>
                <td><span class="role-badge ${statusClass(order.status)}">${escapeHtml(statusLabel(order.status))}</span></td>
                <td>${actionHtml}</td>
            </tr>
        `;
    });
}

function deliveryAvailableRows(orders) {
    const restaurant = deliveryRestaurant();
    return orders.map((order) => `
        <tr>
            <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${formatDate(order.created_at)}</span></td>
            <td>${escapeHtml(restaurant.name || "ភោជនីយដ្ឋាន")}<br><span>${escapeHtml(restaurant.address || "យកម្ហូបនៅហាង")}</span></td>
            <td>${deliveryLocationHtml(order)}</td>
            <td>${deliveryContactHtml(order)}</td>
            <td>${deliveryPaymentHtml(order)}</td>
            <td><span class="role-badge ${statusClass(order.status)}">${escapeHtml(statusLabel(order.status))}</span></td>
            <td>
                <button class="role-status-btn accept" type="button" data-accept-delivery="${escapeHtml(order.id)}">
                    <i class="fas fa-hand-pointer" aria-hidden="true"></i> យក Order
                </button>
                <small class="delivery-claim-note">អ្នកណាចុចមុន បានមុន</small>
            </td>
        </tr>
    `);
}

function deliveryCompletedRows(orders) {
    return orders.map((order) => `
        <tr>
            <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${formatDate(order.created_at)}</span></td>
            <td>${deliveryContactHtml(order)}</td>
            <td>${deliveryLocationHtml(order)}</td>
            <td>${order.delivery_photo_url ? `<a class="delivery-photo-preview compact" href="${escapeHtml(order.delivery_photo_url)}" target="_blank" rel="noopener"><img src="${escapeHtml(order.delivery_photo_url)}" alt="Delivery photo"></a>` : "-"}</td>
            <td>${formatDate(order.updated_at || order.created_at)}</td>
        </tr>
    `);
}

function setOptionalPanel(contentSelector, titleSelector, title, html) {
    const content = document.querySelector(contentSelector);
    const titleNode = document.querySelector(titleSelector);
    const panel = content?.closest(".role-panel");
    const hasContent = Boolean(String(html || "").trim());
    if (panel) panel.hidden = !hasContent;
    if (!content || !titleNode) return;
    titleNode.textContent = hasContent ? title : "";
    content.innerHTML = hasContent ? html : "";
}

function setDeliveryPanels(primaryTitle, primaryHtml, secondaryTitle, secondaryHtml, activityTitle, activityHtml) {
    document.querySelector("#rolePrimaryPanelTitle").textContent = primaryTitle;
    document.querySelector("#rolePrimaryPanel").innerHTML = primaryHtml;
    setOptionalPanel("#roleSecondaryPanel", "#roleSecondaryPanelTitle", secondaryTitle, secondaryHtml);
    setOptionalPanel("#roleActivityPanel", "#roleActivityPanelTitle", activityTitle, activityHtml);
}

function renderDeliveryDetailPage(pageKey = deliveryPageKey()) {
    const available = deliveryAvailableOrders();
    const assigned = deliveryAssignedOrders();
    const completed = deliveryCompletedOrders();
    const restaurant = deliveryRestaurant();
    const earningSummary = driverCompletedEarningSummary(completed);
    clearStats();
    clearActions();

    const summaryTable = table(["ចំណុច", "ចំនួន"], [
        `<tr><td>Order អាចយកបាន</td><td>${numberLabel(available.length)}</td></tr>`,
        `<tr><td>Order របស់ខ្ញុំ</td><td>${numberLabel(assigned.length)}</td></tr>`,
        `<tr><td>ដឹករួច</td><td>${numberLabel(completed.length)}</td></tr>`,
    ]);
    const earningsTable = table(["ដឹករួច", "តម្លៃក្នុងមួយ Order", "ចំណូល"], [
        `<tr><td>${numberLabel(completed.length)} Order</td><td>Fee ${money(earningSummary.deliveryFee)}<br>Tip ${money(earningSummary.tips)}</td><td><strong>${money(earningSummary.total)}</strong><br><span>Wallet ${money(driverWalletBalance())}</span></td></tr>`,
    ]);

    if (pageKey === "pickup") {
        setHeader("អ្នកដឹកជញ្ជូន", "មើលទីតាំងហាងដែលត្រូវទៅយកម្ហូប។", "ទីតាំងយកម្ហូប");
        setDeliveryPanels(
            "ទីតាំងយកម្ហូប",
            table(["ហាង", "អាសយដ្ឋាន", "ទូរសព្ទ"], [
                `<tr><td><strong>${escapeHtml(restaurant.name || "ភោជនីយដ្ឋាន")}</strong></td><td>${escapeHtml(restaurant.address || "យកម្ហូបនៅហាង")}</td><td>${escapeHtml(restaurant.phone || "-")}</td></tr>`,
            ]),
            "Order ត្រូវទៅយក",
            table(DELIVERY_ORDER_HEADERS, deliveryOrderRows(assigned)),
            "សង្ខេប",
            summaryTable
        );
        return;
    }

    if (pageKey === "customer") {
        window.location.replace("/delivery/orders");
        return;
    }

    if (pageKey === "status") {
        setHeader("អ្នកដឹកជញ្ជូន", "កែស្ថានភាពដឹកពីបានយកម្ហូប ទៅបានដឹកជូន។", "ស្ថានភាពដឹក");
        setDeliveryPanels(
            "កែស្ថានភាពដឹក",
            table(DELIVERY_ORDER_HEADERS, deliveryOrderRows(assigned)),
            "Order បាន Assign",
            table(DELIVERY_ORDER_HEADERS, deliveryOrderRows(assigned, false)),
            "សង្ខេប",
            summaryTable
        );
        return;
    }

    if (pageKey === "completed" || pageKey === "history") {
        const title = pageKey === "completed" ? "ដឹករួច" : "ប្រវត្តិដឹក";
        setHeader("អ្នកដឹកជញ្ជូន", "មើល Order ដែលបានដឹកជូនរួច។", title);
        setDeliveryPanels(
            title,
            table(["លេខ Order", "អតិថិជន", "ទីតាំង User", "រូប", "ថ្ងៃបញ្ចប់"], deliveryCompletedRows(completed)),
            "សង្ខេប",
            summaryTable,
            "",
            ""
        );
        return;
    }

    if (pageKey === "completed" || pageKey === "history") {
        const title = pageKey === "completed" ? "ដឹករួច" : "ប្រវត្តិដឹក";
        setHeader("អ្នកដឹកជញ្ជូន", "មើល Order ដែលបានដឹកជូនរួច។", title);
        setDeliveryPanels(
            title,
            table(["លេខ Order", "អតិថិជន", "ទីតាំង User", "រូប", "ថ្ងៃបញ្ចប់"], deliveryCompletedRows(completed)),
            "ចំណូល",
            summaryTable,
            "សង្ខេប",
            summaryTable
        );
        return;
    }

    if (pageKey === "earnings") {
        const earningsSummaryTableKh = table(["ចំណុច", "ចំនួន"], [
            `<tr><td>ការបញ្ជាទិញអាចយកបាន</td><td>${numberLabel(available.length)}</td></tr>`,
            `<tr><td>ការបញ្ជាទិញរបស់ខ្ញុំ</td><td>${numberLabel(assigned.length)}</td></tr>`,
            `<tr><td>បានដឹករួច</td><td>${numberLabel(completed.length)}</td></tr>`,
        ]);
        setHeader("អ្នកដឹកជញ្ជូន", "មើលចំណូល និងស្នើសុំដកប្រាក់។", "ចំណូល");
        setDeliveryPanels(
            "ចំណូល",
            driverEarningsOverviewHtml(completed),
            "សង្ខេប",
            earningsSummaryTableKh,
            "",
            ""
        );
        return;
    }

    if (pageKey === "earnings") {
        setHeader("អ្នកដឹកជញ្ជូន", "មើលចំណូល និងស្នើសុំដកប្រាក់។", "ចំណូល");
        setDeliveryPanels(
            "ចំណូល",
            driverEarningsOverviewHtml(completed),
            "សង្ខេប",
            summaryTable,
            "",
            ""
        );
        return;
    }

    if (pageKey === "earnings") {
        setHeader("អ្នកដឹកជញ្ជូន", "មើលចំណូលប៉ាន់ស្មានពី Order ដែលបានបញ្ចប់។", "ចំណូល");
        setDeliveryPanels(
            "ចំណូល",
            driverEarningsOverviewHtml(completed),
            "ប្រវត្តិដឹក",
            table(["លេខ Order", "អតិថិជន", "ទីតាំង User", "រូប", "ថ្ងៃបញ្ចប់"], deliveryCompletedRows(completed)),
            "សង្ខេប",
            summaryTable
        );
        return;
    }

    setHeader("អ្នកដឹកជញ្ជូន", "Order អាចយកបាន បើអ្នកណាចុចយកមុន នឹងបាន order នោះមុន។", "Order អាចយកបាន");
    setDeliveryPanels(
        "Order អាចយកបាន",
        table(DELIVERY_AVAILABLE_HEADERS, deliveryAvailableRows(available)),
        "Order របស់ខ្ញុំ",
        table(DELIVERY_ORDER_HEADERS, deliveryOrderRows(assigned)),
        "សង្ខេប",
        summaryTable,
    );
}

function focusDashboardAnchor(hash) {
    const target = document.querySelector(hash);
    if (!target) return false;
    document.querySelectorAll(".delivery-focus-card.is-focused, .role-panel.is-focused").forEach((node) => {
        node.classList.remove("is-focused");
    });
    target.scrollIntoView({ behavior: "smooth", block: "start" });
    target.classList.add("is-focused");
    window.setTimeout(() => target.classList.remove("is-focused"), 1800);
    return true;
}

function buyerKey(order) {
    return String(order.user_id || order.phone || order.customer_name || order.id || "").trim().toLowerCase();
}

function buyerTrendDays(orders = state.orders) {
    const today = new Date();
    return Array.from({ length: 7 }, (_, index) => {
        const date = addDays(today, index - 6);
        const key = date.toISOString().slice(0, 10);
        const buyers = new Set(
            orders
                .filter((order) => dateKey(order.created_at) === key)
                .map(buyerKey)
                .filter(Boolean)
        );
        return {
            key,
            label: shortDateLabel(key),
            buyers: buyers.size,
            orders: orders.filter((order) => dateKey(order.created_at) === key).length,
        };
    });
}

function renderRestaurantBuyerChart(orders = state.orders) {
    const chart = document.querySelector("#restaurantBuyerChart");
    const badge = document.querySelector("#restaurantBuyerTrendBadge");
    if (!chart || !badge) return;

    const days = buyerTrendDays(orders);
    const labels = days.map(day => day.label);
    const dataPoints = days.map(day => day.buyers);
    
    const today = days[days.length - 1] || { buyers: 0 };
    const yesterday = days[days.length - 2] || { buyers: 0 };
    const isUp = today.buyers >= yesterday.buyers;

    const badgeClass = isUp ? "up" : "down";
    const badgeText = isUp ? "📈 ឡើង - មានអ្នកទិញច្រើន" : "📉 ចុះ - គ្មានអ្នកទិញ";
    const sevenDayBuyers = days.reduce((sum, day) => sum + day.buyers, 0);
    const chartColor = isUp ? "#10b981" : "#ef4444";
    const bgColor = isUp ? "rgba(16, 185, 129, 0.2)" : "rgba(239, 68, 68, 0.2)";

    badge.className = `buyer-trend-badge ${badgeClass}`;
    badge.textContent = badgeText;
    
    chart.innerHTML = `
        <div class="sales-chart-total restaurant-buyer-total" style="margin-bottom: 20px;">
            <span>អ្នកទិញសរុប 7 ថ្ងៃ</span>
            <strong>${numberLabel(sevenDayBuyers)} នាក់</strong>
            <small class="buyer-inline-status ${badgeClass}">${escapeHtml(isUp ? "កើនឡើង" : "ថយចុះ")}</small>
        </div>
        <div class="reveal-chart" style="position: relative; height:240px; width:100%; padding: 0 10px;">
            <canvas id="buyerLineCanvas"></canvas>
        </div>
    `;
    
    const ctx = document.getElementById('buyerLineCanvas').getContext('2d');
    
    if (window.buyerLineChartInstance) {
        window.buyerLineChartInstance.destroy();
    }
    
    window.buyerLineChartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'ចំនួនអ្នកទិញ',
                data: dataPoints,
                borderColor: chartColor,
                backgroundColor: bgColor,
                borderWidth: 3,
                fill: true,
                tension: 0.4,
                pointBackgroundColor: '#ffffff',
                pointBorderColor: chartColor,
                pointBorderWidth: 2,
                pointRadius: 5,
                pointHoverRadius: 7
            }]
        },
        options: {
            animation: false,
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#172335',
                    titleFont: { family: '"Battambang", sans-serif', size: 14 },
                    bodyFont: { family: '"Battambang", sans-serif', size: 14, weight: 'bold' },
                    padding: 12,
                    cornerRadius: 8,
                    displayColors: false
                }
            },
            scales: {
                y: {
                    beginAtZero: true,
                    ticks: { precision: 0, font: { family: '"Battambang", sans-serif' } },
                    grid: { color: '#f1f5f9' },
                    border: { display: false }
                },
                x: {
                    grid: { display: false },
                    ticks: { font: { family: '"Battambang", sans-serif' } },
                    border: { display: false }
                }
            }
        }
    });
}

function renderRestaurantOrderTypeChart(orders = state.orders) {
    const node = document.querySelector("#restaurantOrderTypeChart");
    if (!node) return;

    const activeOrders = orders.filter(isActiveOrder);
    const baseSources = [
        { label: "Delivery (ដឹកជញ្ជូន)", value: activeOrders.filter((order) => order.order_type === "Delivery").length, color: "#f15a24" },
        { label: "Pickup (មកយកផ្ទាល់)", value: activeOrders.filter((order) => order.order_type === "Pickup").length, color: "#10b981" },
        { label: "Dine In (ញ៉ាំនៅហាង)", value: activeOrders.filter((order) => order.order_type === "Dine In").length, color: "#f59e0b" },
    ];
    const knownSourceTotal = baseSources.reduce((sum, source) => sum + source.value, 0);
    const otherSource = {
        label: "Other (ផ្សេងៗ)",
        value: Math.max(activeOrders.length - knownSourceTotal, 0),
        color: "#6366f1",
    };
    const sources = otherSource.value > 0 ? [...baseSources, otherSource] : baseSources;
    const total = sources.reduce((sum, source) => sum + source.value, 0);
    
    node.innerHTML = `
        <div style="position: relative; height: 260px; width: 100%; display: flex; align-items: center; justify-content: center; padding: 20px;">
            <canvas id="orderTypePieCanvas"></canvas>
            <div style="position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center; pointer-events: none; margin-bottom: 24px;">
                <strong style="font-size: 24px; color: #172335; line-height: 1;">${numberLabel(total)}</strong>
                <span style="font-size: 13px; color: #64748b; font-weight: 700; margin-top: 4px;">សរុប</span>
            </div>
        </div>
    `;

    const ctx = document.getElementById('orderTypePieCanvas').getContext('2d');
    
    if (window.orderTypeChartInstance) {
        window.orderTypeChartInstance.destroy();
    }
    
    window.orderTypeChartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: sources.map(s => s.label),
            datasets: [{
                data: sources.map(s => s.value),
                backgroundColor: sources.map(s => s.color),
                borderWidth: 0,
                hoverOffset: 4
            }]
        },
        options: {
            animation: {
                duration: 2000,
                easing: 'easeOutQuart',
                animateScale: true,
                animateRotate: true
            },
            responsive: true,
            maintainAspectRatio: false,
            cutout: '75%',
            plugins: {
                legend: { 
                    position: 'bottom',
                    labels: {
                        padding: 20,
                        usePointStyle: true,
                        font: { family: '"Battambang", sans-serif', size: 13 }
                    }
                },
                tooltip: {
                    backgroundColor: '#172335',
                    titleFont: { family: '"Battambang", sans-serif', size: 14 },
                    bodyFont: { family: '"Battambang", sans-serif', size: 14, weight: 'bold' },
                    padding: 12,
                    cornerRadius: 8
                }
            }
        }
    });
}

function renderRestaurantDashboard() {
    setHeader(
        "ភោជនីយដ្ឋាន",
        "គ្រប់គ្រង Order ចូលថ្មី រៀបចំម្ហូប កែស្ថានភាព និងមើលស្តុក/Menu របស់ហាង។",
        "ផ្ទាំងភោជនីយដ្ឋាន"
    );
    syncRoleRealtimeAlerts();
    const today = todayOrders();
    const visibleRestaurantOrders = today.length ? today : state.orders.filter(isActiveOrder).slice(0, 10);
    const todayRevenue = today.filter(isDelivered).reduce((sum, order) => sum + Number(order.total || 0), 0);
    renderStats([
        { label: "Order ថ្ងៃនេះ", value: numberLabel(today.length) },
        { label: "Order រង់ចាំ", value: numberLabel(state.orders.filter((order) => order.status === "Pending").length) },
        { label: "កំពុងរៀបចំ", value: numberLabel(state.orders.filter((order) => order.status === "Preparing").length) },
        { label: "Order បញ្ចប់", value: numberLabel(state.orders.filter(isDelivered).length) },
        { label: "ចំណូលថ្ងៃនេះ", value: money(todayRevenue) },
        { label: "មុខម្ហូបមានលក់", value: numberLabel(state.foods.filter((food) => food.status !== "Inactive" && Number(food.stock || 0) > 0).length) },
        { label: "Order បានបោះបង់", value: numberLabel(state.orders.filter((order) => order.status === "Cancelled").length) },
        { label: "អតិថិជនសរុប", value: numberLabel(state.summary?.total_customers || 0) },
    ]);
    renderRestaurantBuyerChart(state.orders);
    renderRestaurantOrderTypeChart(state.orders);

    document.querySelector("#rolePrimaryPanelTitle").textContent = today.length ? "Order ថ្ងៃនេះ" : "Order ថ្មីៗ";
    document.querySelector("#rolePrimaryPanel").innerHTML = table(["លេខ Order", "អតិថិជន", "មុខម្ហូប", "សរុប", "ស្ថានភាព", "បន្ទាប់"], visibleRestaurantOrders.map((order) => {
        const next = restaurantNextStatus(order.status);
        const nextLabel = next === "Preparing" ? "ចាប់ផ្តើមរៀបចំ" : "រួចរាល់";
        return `
            <tr>
                <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${formatDate(order.created_at)}</span></td>
                <td>${escapeHtml(order.customer_name || "-")}<br><span>${escapeHtml(order.phone || "")}</span></td>
                <td>${orderItemsLabel(order)}</td>
                <td>${money(order.total)}</td>
                <td><span class="role-badge ${statusClass(order.status)}">${escapeHtml(statusLabel(order.status))}</span></td>
                <td>${next ? `<button class="role-status-btn" type="button" data-order-status="${order.id}" data-next-status="${next}">${escapeHtml(nextLabel)}</button>` : "-"}</td>
            </tr>
        `;
    }));

    document.querySelector("#roleSecondaryPanelTitle").textContent = "ស្តុក / ភាពមានលក់";
    document.querySelector("#roleSecondaryPanel").innerHTML = table(["មុខម្ហូប", "ប្រភេទ", "ស្តុក", "ស្ថានភាព"], state.foods.slice(0, 10).map((food) => `
        <tr>
            <td><strong>${escapeHtml(food.name)}</strong><br><span>${money(food.price)}</span></td>
            <td>${escapeHtml(food.category_name || "Menu")}</td>
            <td>${numberLabel(food.stock)}</td>
            <td><span class="role-badge ${Number(food.stock || 0) > 0 ? "ready" : "cancelled"}">${Number(food.stock || 0) > 0 ? "មានលក់" : "អស់ស្តុក"}</span></td>
        </tr>
    `));

    document.querySelector("#roleActivityPanelTitle").textContent = "Review អតិថិជន";
    document.querySelector("#roleActivityPanel").innerHTML = table(["មុខម្ហូប", "អតិថិជន", "Rating", "Comment"], state.reviews.slice(0, 8).map((review) => `
        <tr>
            <td>${escapeHtml(review.food_name || "-")}</td>
            <td>${escapeHtml(review.user_name || review.user_email || "អតិថិជន")}</td>
            <td><span class="role-badge ready">${"★".repeat(Number(review.rating || 0))}</span></td>
            <td>${escapeHtml(review.comment || "-")}</td>
        </tr>
    `));

    renderActions([
        { label: "គ្រប់គ្រង Menu", description: "បន្ថែម កែប្រែ លុប មុខម្ហូប តម្លៃ និងរូបភាព។", href: "/restaurant/menu" },
        { label: "ស្តុក / ភាពមានលក់", description: "បើក/បិទមុខម្ហូប និងគ្រប់គ្រងចំនួនស្តុក។", href: "/restaurant/menu" },
        { label: "កែស្ថានភាព Order", description: "ប្ដូរ Order ទៅកំពុងរៀបចំ ឬរួចរាល់។", href: "/restaurant/orders" },
        { label: "Review អតិថិជន", description: "មើលមតិយោបល់ និងពិន្ទុពីអតិថិជន។", href: "/restaurant/reviews" },
        { label: "បង្កើតរបាយការណ៍", description: "មើលរបាយការណ៍លក់ ប្រចាំថ្ងៃ ខែ និងឆ្នាំ។", href: "/restaurant/reports" },
        { label: "វិភាគមុខម្ហូប", description: "មើលមុខម្ហូបលក់ដាច់ និងពេញនិយម។", href: "/restaurant/food-analysis" },
        { label: "ព័ត៌មានហាង", description: "ឈ្មោះហាង អាសយដ្ឋាន ទូរស័ព្ទ និងម៉ោងបើក។" },
    ]);
}

function renderCustomerDashboard() {
    setHeader("Customer", "Track orders, manage cart, favorite foods, payments, addresses, reviews, and profile settings.");
    const orders = userOrders();
    const activeOrders = orders.filter(isActiveOrder);
    const paidOrders = orders.filter((order) => order.payment_status === "Paid");
    const cartItems = state.cart.reduce((sum, item) => sum + Number(item.qty || 0), 0);
    renderStats([
        { label: "My Orders", value: numberLabel(orders.length) },
        { label: "Order Tracking", value: numberLabel(activeOrders.length) },
        { label: "Favorite Foods", value: numberLabel(state.favorites.length) },
        { label: "Cart Items", value: numberLabel(cartItems) },
        { label: "Payment History", value: numberLabel(paidOrders.length) },
        { label: "Address Book", value: state.user?.address ? "1" : "0" },
    ]);

    document.querySelector("#rolePrimaryPanelTitle").textContent = "My Orders";
    document.querySelector("#rolePrimaryPanel").innerHTML = table(["Order", "Items", "Total", "Payment", "Tracking"], orders.map((order) => `
        <tr>
            <td><strong>${escapeHtml(order.order_code || order.id)}</strong><br><span>${formatDate(order.created_at)}</span></td>
            <td>${orderItemsLabel(order)}</td>
            <td>${money(order.total)}</td>
            <td><span class="role-badge ${statusClass(order.payment_status)}">${escapeHtml(order.payment_status || "-")}</span></td>
            <td><span class="role-badge ${statusClass(order.status)}">${escapeHtml(order.status || "-")}</span></td>
        </tr>
    `));

    document.querySelector("#roleSecondaryPanelTitle").textContent = "Cart";
    document.querySelector("#roleSecondaryPanel").innerHTML = table(["Food", "Qty", "Price", "Subtotal"], state.cart.map((item) => `
        <tr>
            <td><strong>${escapeHtml(item.food_name || "Food")}</strong></td>
            <td>${numberLabel(item.qty)}</td>
            <td>${money(item.price)}</td>
            <td>${money(Number(item.qty || 0) * Number(item.price || 0))}</td>
        </tr>
    `));

    const favoriteFoods = state.foods.filter((food) => state.favorites.includes(String(food.id)));
    document.querySelector("#roleActivityPanelTitle").textContent = "Favorite Foods & Reviews";
    document.querySelector("#roleActivityPanel").innerHTML = table(["Food", "Category", "Price", "Rating"], favoriteFoods.map((food) => `
        <tr>
            <td><strong>${escapeHtml(food.name)}</strong></td>
            <td>${escapeHtml(food.category_name || "Menu")}</td>
            <td>${money(food.price)}</td>
            <td><span class="role-badge ready">${Number(food.rating || 5).toFixed(1)} ★</span></td>
        </tr>
    `));

    renderActions([
        { label: "Browse Menu", description: "View foods and order online.", href: "/" },
        { label: "Cart", description: "Review selected foods before checkout.", href: "/checkout.html" },
        { label: "Payment History", description: "View successful and pending payments.", href: "/history.html" },
        { label: "Address Book", description: "Manage delivery address in profile.", href: "/my-account.html" },
        { label: "Reviews", description: "Review food after your order.", href: "/history.html" },
        { label: "Profile Settings", description: "Update name, phone, password, and avatar.", href: "/my-account.html" },
    ]);
}

function renderDeliveryDashboard() {
    setHeader(
        "អ្នកដឹកជញ្ជូន",
        "មើល Order ដែលត្រូវដឹក ទីតាំងយកម្ហូប ទីតាំងអតិថិជន លេខទូរស័ព្ទ/Gmail និង upload រូបពេលមានបញ្ហា។",
        "ផ្ទាំងអ្នកដឹកជញ្ជូន"
    );
    const available = deliveryAvailableOrders();
    const assigned = deliveryAssignedOrders();
    const completed = deliveryCompletedOrders();
    renderStats([
        { label: "Order អាចយកបាន", value: numberLabel(available.length) },
        { label: "Order របស់ខ្ញុំ", value: numberLabel(assigned.length) },
        { label: "ទីតាំងយកម្ហូប", value: numberLabel(state.restaurants.length || 1) },
        { label: "ទីតាំងអតិថិជន", value: numberLabel(assigned.filter((order) => order.address).length) },
        { label: "ដឹករួច", value: numberLabel(completed.length) },
    ]);
    renderDeliveryFocusGrid(available, assigned, completed);

    document.querySelector("#rolePrimaryPanelTitle").textContent = "Order អាចយកបាន";
    document.querySelector("#rolePrimaryPanel").innerHTML = table(DELIVERY_AVAILABLE_HEADERS, deliveryAvailableRows(available));
}

function renderDashboard() {
    const type = document.body.dataset.roleDashboard;
    if (type === "Restaurant") renderRestaurantDashboard();
    if (type === "Customer") renderCustomerDashboard();
    if (type === "Delivery") {
        markDeliveryNavigation();
        if (deliveryPageKey() === "dashboard") {
            renderDeliveryDashboard();
        } else {
            renderDeliveryDetailPage();
        }
        syncRoleRealtimeAlerts();
        markDeliveryNavigation();
    }
}

async function loadData() {
    const [categories, foods, orders, reviews, restaurants, drivers, notifications, bestSelling, summary] = await Promise.all([
        api("/categories").catch(() => ({ categories: [] })),
        api("/foods").catch(() => ({ foods: [] })),
        api("/orders").catch(() => ({ orders: [] })),
        api("/reviews").catch(() => ({ reviews: [] })),
        api("/restaurants").catch(() => ({ restaurants: [] })),
        api("/drivers").catch(() => ({ drivers: [] })),
        api("/notifications").catch(() => ({ notifications: [] })),
        api("/reports/best-selling").catch(() => ({ best_selling: [] })),
        api("/dashboard/summary").catch(() => ({ summary: { total_customers: 0 } })),
    ]);
    state.categories = categories.categories || [];
    state.foods = foods.foods || [];
    state.orders = orders.orders || [];
    state.reviews = reviews.reviews || [];
    state.restaurants = restaurants.restaurants || [];
    state.drivers = drivers.drivers || [];
    state.notifications = notifications.notifications || [];
    state.bestSelling = bestSelling.best_selling || [];
    state.summary = summary.summary || { total_customers: 0 };
    if (roleDashboardType() === "Delivery" && roleNotificationUserId()) {
        try {
            const driverId = roleNotificationUserId();
            const [walletData, withdrawalData] = await Promise.all([
                api(`/users/${encodeURIComponent(driverId)}/wallet`),
                api(`/users/driver/cashout-requests?user_id=${encodeURIComponent(driverId)}`).catch(() => ({ requests: [] })),
            ]);
            state.driverWallet = walletData.wallet || null;
            state.driverWalletTransactions = walletData.transactions || [];
            state.driverWithdrawalRequests = withdrawalData.requests || [];
            state.savedPayoutQrUrl = withdrawalData.saved_payout_qr_url || "";
            if (state.user && state.driverWallet) {
                state.user.wallet_balance = Number(state.driverWallet.balance || 0);
                localStorage.setItem("of_user", JSON.stringify(state.user));
            }
        } catch (error) {
            state.driverWallet = null;
            state.driverWalletTransactions = [];
            state.driverWithdrawalRequests = [];
        }
    }
}

window.requestDriverPayout = async function() {
    if (!state.user) return;
    const amountStr = prompt("Enter cash-out amount ($):");
    if (!amountStr) return;
    const amount = parseFloat(amountStr);
    if (isNaN(amount) || amount <= 0) {
        roleToast("Invalid amount.");
        return;
    }
    try {
        const response = await api("/users/driver/cashout", {
            method: "POST",
            body: JSON.stringify({
                user_id: roleNotificationUserId(),
                amount: amount
            })
        });
        roleToast(response.message);
        state.user.wallet_balance = Number(response.wallet_balance ?? state.user.wallet_balance ?? 0);
        localStorage.setItem("of_user", JSON.stringify(state.user));
        await loadData();
        renderDashboard(); // Re-render to update wallet balance in UI
    } catch (error) {
        roleToast(error.message);
    }
};

async function submitDriverCashout(form) {
    if (!state.user) return;
    const userId = roleNotificationUserId();
    const amount = Number(form.amount?.value || 0);
    if (!userId || !Number.isFinite(amount) || amount <= 0) {
        roleToast("ចំនួនទឹកប្រាក់មិនត្រឹមត្រូវ។");
        return;
    }
    const payload = new FormData(form);
    payload.set("user_id", userId);
    const button = form.querySelector("button[type='submit']");
    const originalText = button?.textContent || "ស្នើសុំដកប្រាក់";
    if (button) {
        button.disabled = true;
        button.textContent = "កំពុងផ្ញើ...";
    }
    try {
        const response = await api("/users/driver/cashout", {
            method: "POST",
            body: payload,
        });
        roleToast("បានផ្ញើសំណើដកប្រាក់រួចហើយ។ សូមរង់ចាំ Admin អនុម័ត។");
        form.reset();
        state.savedPayoutQrUrl = response.saved_payout_qr_url || state.savedPayoutQrUrl || "";
        if (state.user) {
            state.user.wallet_balance = Number(response.wallet_balance ?? state.user.wallet_balance ?? 0);
            localStorage.setItem("of_user", JSON.stringify(state.user));
        }
        await loadData();
        renderDashboard();
    } catch (error) {
        roleToast(error.message);
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = originalText;
        }
    }
}

function wireEvents() {
    document.body.addEventListener("click", (event) => {
        const navToggle = event.target.closest(".dashboard-nav-group-toggle");
        if (navToggle) {
            const group = navToggle.closest(".dashboard-nav-group");
            if (!group) return;
            group.classList.toggle("open");
            navToggle.setAttribute("aria-expanded", String(group.classList.contains("open")));
            return;
        }

        const anchor = event.target.closest('a[href^="#"]');
        if (anchor && anchor.getAttribute("href").length > 1) {
            event.preventDefault();
            const hash = anchor.getAttribute("href");
            history.pushState(null, "", hash);
            focusDashboardAnchor(hash);
            return;
        }
        const button = event.target.closest("[data-order-status]");
        if (button) {
            updateOrderStatus(button.dataset.orderStatus, button.dataset.nextStatus);
            return;
        }
        const acceptButton = event.target.closest("[data-accept-delivery]");
        if (acceptButton) {
            acceptDeliveryOrder(acceptButton);
            return;
        }
        const checkPaymentButton = event.target.closest("[data-check-payment]");
        if (checkPaymentButton) {
            checkDeliveryPayment(checkPaymentButton.dataset.checkPayment);
            return;
        }
        const markPaymentButton = event.target.closest("[data-mark-payment-paid]");
        if (markPaymentButton) {
            markDeliveryPaymentPaid(markPaymentButton.dataset.markPaymentPaid);
            return;
        }
        const contactButton = event.target.closest("[data-delivery-contact]");
        if (contactButton) {
            logDeliveryContact(contactButton.dataset.deliveryContact, contactButton.dataset.contactAction || "call");
        }
    });
    document.body.addEventListener("keydown", (event) => {
        const navToggle = event.target.closest(".dashboard-nav-group-toggle");
        if (!navToggle || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        navToggle.click();
    });
    document.body.addEventListener("submit", (event) => {
        const failureForm = event.target.closest(".delivery-failure-form");
        if (failureForm) {
            event.preventDefault();
            markDeliveryFailed(failureForm);
            return;
        }
        const cashoutForm = event.target.closest(".driver-cashout-form");
        if (cashoutForm) {
            event.preventDefault();
            submitDriverCashout(cashoutForm);
            return;
        }
        const form = event.target.closest(".delivery-photo-form");
        if (!form) return;
        event.preventDefault();
        uploadDeliveryPhoto(form);
    });
    document.body.addEventListener("change", (event) => {
        if (event.target.closest(".delivery-failure-form select[name='reason']")) {
            updateDeliveryWaitControls();
            return;
        }
        const input = event.target.closest(".delivery-photo-form input[type='file']");
        if (!input || !input.files?.length) return;
        const tool = input.closest(".delivery-photo-tool");
        const empty = tool?.querySelector(".delivery-photo-empty");
        if (empty) empty.textContent = input.files[0].name;
    });
    document.querySelector("#roleLogout")?.addEventListener("click", (event) => {
        event.preventDefault();
        localStorage.removeItem("of_user");
        localStorage.removeItem("of_access_token");
        window.location.href = "/login";
    });
}

function initRoleDarkMode() {
    const header = document.querySelector(".role-header");
    if (!header) return;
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
}

async function initRoleDashboard() {
    initRoleDarkMode();
    const expectedRole = document.body.dataset.roleDashboard;
    if (!checkRoleAccess(expectedRole)) return;
    wireEvents();
    try {
        await loadData();
        renderDashboard();
        startRoleRealtimeAlerts();
        setupRoleWebSocket();
        window.setInterval(updateDeliveryWaitControls, 1000);
        if (window.location.hash) window.setTimeout(() => focusDashboardAnchor(window.location.hash), 80);
    } catch (error) {
        document.querySelector("#rolePrimaryPanel").innerHTML = `<div class="role-empty">${escapeHtml(error.message)}</div>`;
    } finally {
        hideDeliveryInitialLoader();
    }
}

initRoleDashboard();
