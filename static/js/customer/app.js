const API = "/api";
const AUTO_PAYMENT_CHECK_DELAY_MS = 30000;

function prepareBakongCheckButton(box, buttonId, checkAgain) {
    if (!box) return null;
    let button = document.querySelector(`#${buttonId}`);
    if (!button) {
        button = document.createElement("button");
        button.id = buttonId;
        button.type = "button";
        button.className = "bakong-check-btn";
        box.appendChild(button);
    }
    window.clearInterval(button._cooldownTimer);
    button.hidden = true;
    button.disabled = false;
    button.textContent = "ខ្ញុំបានបង់រួច — ពិនិត្យម្ដងទៀត";
    button.onclick = checkAgain;
    return button;
}

function showBakongCheckButton(buttonId, retryAfter = 30) {
    const button = document.querySelector(`#${buttonId}`);
    if (!button) return;
    window.clearInterval(button._cooldownTimer);
    button.hidden = false;
    let remaining = Math.max(0, Number(retryAfter) || 0);
    const render = () => {
        button.disabled = remaining > 0;
        button.textContent = remaining > 0
            ? `អាចពិនិត្យម្ដងទៀតក្នុង ${remaining} វិនាទី`
            : "ខ្ញុំបានបង់រួច — ពិនិត្យម្ដងទៀត";
    };
    render();
    if (!remaining) return;
    button._cooldownTimer = window.setInterval(() => {
        remaining -= 1;
        render();
        if (remaining <= 0) window.clearInterval(button._cooldownTimer);
    }, 1000);
}
const DELIVERY_FEE = 0.01;
const FREE_DELIVERY_ITEM_COUNT = 3;
const MONTHLY_FREE_DELIVERY_PRICE = 5;
const MONTHLY_FREE_DELIVERY_MIN_ORDER = 10;
const WALLET_POINTS_PER_ORDER = 5;
const WALLET_POINTS_PER_DOLLAR = 100;

const state = {
    categories: [],
    foods: [],
    orders: [],
    cart: JSON.parse(localStorage.getItem("of_cart") || "[]"),
    favorites: JSON.parse(localStorage.getItem("of_favorites") || "[]").map(String).filter(Boolean),
    user: JSON.parse(localStorage.getItem("of_user") || "null"),
    selectedCategory: "all",
    selectedSpeed: "all",
    selectedOffer: "all",
    foodPage: 1,
    favoritePage: 1,
    search: "",
    activeView: "menu",
    bakongTimer: null,
    bakongOrderId: null,
    bakongQr: "",
    checkoutBusy: false,
    checkoutStep: "cart",
    appliedCoupon: null,
    couponCheckTimer: null,
    wallet: null,
    settings: null,
    cartModal: {
        bakongTimer: null,
        bakongOrderId: null,
        bakongQr: "",
    },
    quickPay: {
        items: [],
        clearCart: false,
        successMessage: "",
        bakongTimer: null,
        bakongOrderId: null,
    },
    banners: [],
    bannerIndex: 0,
    notifications: [],
    notificationTimer: null,
};

// A profile saved before Bearer authentication was introduced is not a valid
// session. Clear it early so checkout cannot fail later with a hidden 401.
if (state.user && !localStorage.getItem("of_access_token")) {
    state.user = null;
    localStorage.removeItem("of_user");
    sessionStorage.setItem("of_auth_notice", "Please log in again to continue securely.");
}

let customerVoiceAudioContext = null;
let customerVoiceAudioUnlocked = false;
let homeBannerTimer = null;
let homepageLoaderFailsafe = null;
let homepageLoaderMinimumTimer = null;
let homepageLoaderStartedAt = 0;

const HOMEPAGE_LOADER_MINIMUM_MS = 2000;

function setupHomepageInitialLoader() {
    const loader = document.querySelector("#homepageInitialLoader");
    if (!loader) return;

    homepageLoaderStartedAt = performance.now();

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const animation = loader.querySelector("dotlottie-wc");
        animation?.removeAttribute("autoplay");
        animation?.removeAttribute("loop");
    }

    window.clearTimeout(homepageLoaderFailsafe);
    window.clearTimeout(homepageLoaderMinimumTimer);
    homepageLoaderMinimumTimer = null;
    homepageLoaderFailsafe = window.setTimeout(() => hideHomepageInitialLoader(true), 12000);
}

function hideHomepageInitialLoader(force = false) {
    const loader = document.querySelector("#homepageInitialLoader");
    if (!loader) return;

    if (!force && homepageLoaderStartedAt) {
        const remaining = HOMEPAGE_LOADER_MINIMUM_MS - (performance.now() - homepageLoaderStartedAt);
        if (remaining > 0) {
            if (!homepageLoaderMinimumTimer) {
                homepageLoaderMinimumTimer = window.setTimeout(() => {
                    homepageLoaderMinimumTimer = null;
                    hideHomepageInitialLoader();
                }, remaining);
            }
            return;
        }
    }

    window.clearTimeout(homepageLoaderFailsafe);
    window.clearTimeout(homepageLoaderMinimumTimer);
    homepageLoaderFailsafe = null;
    homepageLoaderMinimumTimer = null;
    document.body?.setAttribute("aria-busy", "false");
    if (loader.classList.contains("is-leaving")) return;

    loader.classList.add("is-leaving");
    window.setTimeout(() => loader.remove(), 350);
}

const views = {
    menu: document.querySelector("#menuView"),
    favorites: document.querySelector("#favoritesView"),
    contact: document.querySelector("#contactView"),
};

function unlockCustomerVoiceAudio() {
    customerVoiceAudioUnlocked = true;
    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (AudioContextCtor && !customerVoiceAudioContext) customerVoiceAudioContext = new AudioContextCtor();
        if (customerVoiceAudioContext?.state === "suspended") customerVoiceAudioContext.resume().catch(() => {});
        window.speechSynthesis?.getVoices?.();
    } catch (error) {
        console.warn("Customer audio unlock failed:", error);
    }
}

["pointerdown", "keydown", "touchstart"].forEach((eventName) => {
    window.addEventListener(eventName, unlockCustomerVoiceAudio, { once: true, passive: true });
});

function preloadCustomerNotificationAudio() {
    [
        "/static/audio/customer-delivery-arrived-km.ogg?v=ratan-male-2",
        "/static/audio/notification.ogg",
    ].forEach((src) => {
        const audio = new Audio(src);
        audio.preload = "auto";
        audio.load();
    });
}

document.addEventListener("DOMContentLoaded", preloadCustomerNotificationAudio);

function money(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function roundMoney(value) {
    return Math.round(Number(value || 0) * 100) / 100;
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function qrImageUrl(value) {
    return `${API}/payments/qr?data=${encodeURIComponent(value)}`;
}

function openPaymentSuccess(order) {
    if (order?.id) {
        localStorage.setItem("of_last_success_order_id", order.id);
        window.location.href = `/payment-success.html?order_id=${encodeURIComponent(order.id)}`;
        return;
    }
    window.location.href = "/payment-success.html";
}

function toast(message) {
    const node = document.querySelector("#toast");
    node.textContent = message;
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 2600);
}

async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    const token = localStorage.getItem("of_access_token");
    if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
    Object.keys(headers).forEach((key) => {
        if (headers[key] === undefined) delete headers[key];
    });

    if (options.body instanceof FormData) {
        delete headers["Content-Type"];
    } else {
        headers["Content-Type"] = "application/json";
    }

    const url = `${API}${path}`;
    const response = await fetch(url, {
        ...options,
        headers,
    });
    const text = await response.text();
    let data;
    try {
        data = text ? JSON.parse(text) : {};
    } catch (error) {
        const type = response.headers.get("content-type") || "unknown";
        throw new Error(`API returned non-JSON for ${path} (${response.status} ${type}) from ${url}.`);
    }
    if (response.status === 401 && !path.startsWith("/auth/")) {
        localStorage.removeItem("of_user");
        localStorage.removeItem("of_access_token");
        state.user = null;
        accountLabel();
        const isPublicHomepage = window.location.pathname === "/" || window.location.pathname === "/index.html";
        if (!isPublicHomepage) {
            sessionStorage.setItem("of_auth_notice", "Your session expired. Please log in again.");
            const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
            window.location.href = `/login?next=${encodeURIComponent(next)}`;
        }
        throw new Error("Your session expired. Please log in again.");
    }
    if (!response.ok || data.success === false) {
        throw new Error(data.error || data.detail || "Request failed");
    }
    return data;
}

function currentUserId() {
    return state.user?.id || state.user?._id || "";
}

function cleanCartAddons(addons = []) {
    return (Array.isArray(addons) ? addons : [])
        .filter((addon) => addon && addon.name)
        .map((addon) => ({
            name: String(addon.name || "").trim(),
            price: Number(addon.price || 0),
        }));
}

function cartItemKey(item) {
    return JSON.stringify({
        food_id: String(item.food_id || ""),
        variation: String(item.variation || ""),
        options: item.options || {},
        addons: cleanCartAddons(item.addons),
    });
}

function normalizeCartItem(item) {
    return {
        ...item,
        food_id: String(item.food_id || "").trim(),
        food_name: item.food_name || item.name || "Food",
        base_price: Number(item.base_price ?? item.price ?? 0),
        price: Number(item.price || 0),
        option_total: Number(item.option_total || 0),
        variation: String(item.variation || ""),
        options: item.options || {},
        addons: cleanCartAddons(item.addons),
        qty: Math.max(Number(item.qty || 1), 1),
    };
}

function orderPayloadItems(items = state.cart) {
    return items
        .map(normalizeCartItem)
        .map((item) => ({
            food_id: item.food_id,
            qty: item.qty,
            variation: item.variation,
            options: item.options,
            addons: item.addons,
        }))
        .filter((item) => item.food_id);
}

function cartPayloadItems() {
    return orderPayloadItems(state.cart);
}

function variationSummary(options = {}) {
    return Object.entries(options || {})
        .filter(([, value]) => String(value || "").trim())
        .map(([key, value]) => `${key}: ${value}`)
        .join(", ");
}

function itemOptionsText(item) {
    const normalized = normalizeCartItem(item);
    const optionText = variationSummary(normalized.options);
    const addonText = normalized.addons.map((addon) => `${addon.name} +${money(addon.price)}`).join(", ");
    return [optionText, addonText].filter(Boolean).join(" • ");
}

function mergeCartItems(serverCart = [], localCart = []) {
    const rows = new Map();
    [...serverCart, ...localCart].forEach((item) => {
        const normalized = normalizeCartItem(item);
        if (!normalized.food_id) return;
        const key = cartItemKey(normalized);
        const existing = rows.get(key);
        rows.set(key, {
            ...existing,
            ...normalized,
            qty: existing ? Math.max(Number(existing.qty || 1), normalized.qty) : normalized.qty,
        });
    });
    return Array.from(rows.values());
}

function normalizeFavoriteIds(ids = []) {
    return [...new Set(ids.map((id) => String(id || "").trim()).filter(Boolean))];
}

async function syncCartToServer() {
    const userId = currentUserId();
    if (!userId) return;
    await api(`/customer-state/${encodeURIComponent(userId)}/cart`, {
        method: "PUT",
        body: JSON.stringify({ items: cartPayloadItems() }),
    });
}

async function syncFavoritesToServer() {
    const userId = currentUserId();
    if (!userId) return;
    await api(`/customer-state/${encodeURIComponent(userId)}/favorites`, {
        method: "PUT",
        body: JSON.stringify({ food_ids: normalizeFavoriteIds(state.favorites) }),
    });
}

function queueCustomerStateSync(type) {
    const userId = currentUserId();
    if (!userId) return;
    const key = type === "favorites" ? "favoriteSyncTimer" : "cartSyncTimer";
    window.clearTimeout(state[key]);
    state[key] = window.setTimeout(async () => {
        try {
            if (type === "favorites") await syncFavoritesToServer();
            else await syncCartToServer();
        } catch (error) {
            console.warn(`Could not sync ${type}`, error);
        }
    }, 350);
}

async function loadCustomerStorage() {
    const userId = currentUserId();
    if (!userId) return;
    try {
        const data = await api(`/customer-state/${encodeURIComponent(userId)}`);
        const mergedCart = mergeCartItems(data.cart || [], state.cart);
        const mergedFavorites = normalizeFavoriteIds([...(data.favorites || []), ...state.favorites]);
        state.cart = mergedCart;
        state.favorites = mergedFavorites;
        saveCart({ sync: false });
        saveFavorites({ sync: false });
        await Promise.all([syncCartToServer(), syncFavoritesToServer()]);
    } catch (error) {
        console.warn("Could not load saved cart/favorites", error);
    }
}

async function loadWallet() {
    const userId = currentUserId();
    if (!userId) {
        state.wallet = null;
        renderWalletSummary();
        return null;
    }
    try {
        const data = await api(`/users/${encodeURIComponent(userId)}/wallet`);
        state.wallet = data.wallet || null;
        renderWalletSummary();
        return state.wallet;
    } catch (error) {
        console.warn("Could not load wallet", error);
        state.wallet = null;
        renderWalletSummary();
        return null;
    }
}

async function loadPublicSettings() {
    try {
        const data = await api("/settings/public", { cache: "no-store" });
        state.settings = data.settings || null;
    } catch (error) {
        console.warn("Could not load public settings", error);
        state.settings = null;
    }
}

function settingNumber(key, fallback) {
    const value = Number(state.settings?.[key]);
    return Number.isFinite(value) ? value : fallback;
}

function configuredDeliveryFee() {
    return roundMoney(Math.max(settingNumber("delivery_fee", DELIVERY_FEE), 0));
}

function configuredFreeDeliveryItemCount() {
    return Math.max(Math.floor(settingNumber("free_delivery_item_count", FREE_DELIVERY_ITEM_COUNT)), 0);
}

function configuredPointsPerDollar() {
    return Math.max(Math.floor(settingNumber("points_per_dollar", WALLET_POINTS_PER_DOLLAR)), 1);
}

function monthlyFreeDeliveryPrice() {
    const walletValue = Number(state.wallet?.free_delivery_pass_price);
    return roundMoney(Math.max(Number.isFinite(walletValue) ? walletValue : settingNumber("monthly_free_delivery_price", MONTHLY_FREE_DELIVERY_PRICE), 0));
}

function monthlyFreeDeliveryMinOrder() {
    const walletValue = Number(state.wallet?.free_delivery_pass_min_order);
    return roundMoney(Math.max(Number.isFinite(walletValue) ? walletValue : settingNumber("monthly_free_delivery_min_order", MONTHLY_FREE_DELIVERY_MIN_ORDER), 0));
}

function renderWalletSummary() {
    const cashBalance = walletCashBalance();
    const points = walletPoints();
    const spendableBalance = walletSpendableBalance();
    const walletBalanceNodes = document.querySelectorAll("[data-wallet-balance], #walletBalance");
    const walletPointNodes = document.querySelectorAll("[data-wallet-points], #loyaltyPoints");
    walletBalanceNodes.forEach((node) => {
        node.textContent = money(spendableBalance);
        node.title = `Cash ${money(cashBalance)} + points ${money(walletPointsValue())}`;
    });
    walletPointNodes.forEach((node) => {
        node.textContent = `${points} pts`;
    });
    const walletChoiceText = document.querySelector("#walletChoiceText");
    if (walletChoiceText) {
        walletChoiceText.textContent = state.wallet
            ? `Balance ${money(spendableBalance)} / ${points} points`
            : "Login ដើម្បីប្រើ Wallet";
    }
    const walletPayRadio = document.querySelector("#checkoutForm input[name='payment_timing'][value='wallet']");
    if (walletPayRadio) walletPayRadio.disabled = !state.wallet;

    syncCheckoutPaymentLabels();
    const codDisabled = isDeliveryCheckout() && Boolean(state.wallet?.cod_disabled);
    const codRadio = document.querySelector("#checkoutForm input[name='payment_timing'][value='delivery']");
    const onlineRadio = document.querySelector("#checkoutForm input[name='payment_timing'][value='now']");
    const codStatus = document.querySelector("#deliveryFailurePolicyStatus");
    if (codRadio) {
        codRadio.disabled = codDisabled;
        codRadio.closest(".payment-option")?.classList.toggle("is-disabled", codDisabled);
        if (codDisabled && codRadio.checked && onlineRadio) {
            onlineRadio.checked = true;
            const methodInput = document.querySelector("#checkoutPaymentMethod");
            if (methodInput) methodInput.value = "Bakong";
            hideBakongPayment();
        }
    }
    if (codStatus) {
        codStatus.hidden = !isDeliveryCheckout() || !state.wallet?.delivery_warning;
        codStatus.textContent = isDeliveryCheckout() ? state.wallet?.delivery_warning || "" : "";
        codStatus.className = `coupon-status ${codDisabled ? "error" : ""}`.trim();
    }
}

function walletCashBalance(wallet = state.wallet) {
    return Math.max(Number(wallet?.balance || 0), 0);
}

function walletPoints(wallet = state.wallet) {
    return Math.max(Math.floor(Number(wallet?.loyalty_points || 0)), 0);
}

function walletPointsValue(wallet = state.wallet) {
    return roundMoney(walletPoints(wallet) / configuredPointsPerDollar());
}

function walletSpendableBalance(wallet = state.wallet) {
    return roundMoney(walletCashBalance(wallet) + walletPointsValue(wallet));
}

function saveCart(options = {}) {
    localStorage.setItem("of_cart", JSON.stringify(state.cart));
    const count = state.cart.reduce((sum, item) => sum + item.qty, 0);
    const cartCount = document.querySelector("#cartCount");
    const mobileCartCount = document.querySelector("#mobileCartCount");
    const mobileCartTotal = document.querySelector("#mobileCartTotal");
    const mobileCartBar = document.querySelector("#mobileCartBar");

    if (cartCount) cartCount.textContent = count;
    if (mobileCartCount) mobileCartCount.textContent = count;
    if (mobileCartTotal) mobileCartTotal.textContent = money(checkoutGrandTotal());
    if (mobileCartBar) mobileCartBar.hidden = count === 0;
    document.body.classList.toggle("has-mobile-cart", count > 0);
    renderCheckoutSummary();
    const cartModal = document.querySelector("#cartModal");
    if (!cartModal?.hasAttribute("hidden")) {
        renderCartModal();
    }
    if (options.sync !== false) queueCustomerStateSync("cart");
}

function saveFavorites(options = {}) {
    localStorage.setItem("of_favorites", JSON.stringify(state.favorites));
    const favoriteCount = document.querySelector("#favoriteCount");
    if (favoriteCount) favoriteCount.textContent = state.favorites.length;
    if (options.sync !== false) queueCustomerStateSync("favorites");
}

function cartTotal() {
    return state.cart.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.price || 0), 0);
}

function cartItemCount() {
    return state.cart.reduce((sum, item) => sum + item.qty, 0);
}

function selectedOrderType() {
    return document.querySelector("#checkoutForm select[name='order_type']")?.value || "Delivery";
}

function isDeliveryCheckout() {
    return selectedOrderType().trim().toLowerCase() === "delivery";
}

function freeDeliveryPassActive() {
    if (state.wallet?.free_delivery_pass_active === true) return true;
    const expiresAt = state.wallet?.free_delivery_pass_active_until;
    if (!expiresAt) return false;
    const expiry = new Date(String(expiresAt).replace(" ", "T"));
    return Number.isFinite(expiry.getTime()) && expiry.getTime() > Date.now();
}

function freeDeliveryPassApplies() {
    return isDeliveryCheckout()
        && freeDeliveryPassActive()
        && cartTotal() >= monthlyFreeDeliveryMinOrder();
}

function checkoutTipAmount() {
    return 0;
}

function checkoutDeliveryFee() {
    if (!isDeliveryCheckout() || cartItemCount() <= 0 || freeDeliveryPassApplies()) return 0;
    const freeItemCount = configuredFreeDeliveryItemCount();
    if (freeItemCount && cartItemCount() >= freeItemCount) return 0;
    return configuredDeliveryFee();
}

function deliveryFeeSummaryHtml(delivery, itemCount, isDelivery = true) {
    if (!itemCount) return "$0.00";
    if (!isDelivery) return "$0.00";
    if (delivery > 0) return money(delivery);
    return `
        <span class="delivery-discount">
            <span class="delivery-fee-before">${money(configuredDeliveryFee())}</span>
            <span class="delivery-fee-free">$0.00 FREE</span>
        </span>
    `;
}

function couponDiscountAmount(coupon = state.appliedCoupon, subtotal = cartTotal()) {
    if (!coupon) return 0;
    const minOrder = Number(coupon.min_order || 0);
    if (subtotal < minOrder) return 0;
    let discount = 0;
    if (coupon.discount_type === "Percent") {
        discount = subtotal * Number(coupon.discount_value || 0) / 100;
        if (coupon.max_discount) discount = Math.min(discount, Number(coupon.max_discount));
    } else {
        discount = Number(coupon.discount_value || 0);
    }
    return Math.min(Math.max(discount, 0), subtotal);
}

function checkoutCouponCode() {
    const code = String(state.appliedCoupon?.code || "").trim();
    const hidden = document.querySelector("#checkoutCouponCode");
    if (hidden) hidden.value = code;
    return code;
}

function isWalletCheckoutSelected() {
    return document.querySelector("#checkoutForm input[name='payment_timing']:checked")?.value === "wallet";
}

function checkoutTotalBeforeWallet() {
    return roundMoney(Math.max(cartTotal() - couponDiscountAmount() + checkoutDeliveryFee() + checkoutTipAmount(), 0));
}

function checkoutWalletPointsToUse(totalBeforeWallet = checkoutTotalBeforeWallet()) {
    if (!isWalletCheckoutSelected() || !state.wallet) return 0;
    const maxPointsForTotal = Math.max(Math.round(totalBeforeWallet * configuredPointsPerDollar()), 0);
    return Math.min(walletPoints(), maxPointsForTotal);
}

function checkoutWalletPointsDiscount(totalBeforeWallet = checkoutTotalBeforeWallet()) {
    const pointsDiscount = checkoutWalletPointsToUse(totalBeforeWallet) / configuredPointsPerDollar();
    return roundMoney(Math.min(pointsDiscount, totalBeforeWallet));
}

function checkoutWalletCashToUse(totalBeforeWallet = checkoutTotalBeforeWallet()) {
    if (!isWalletCheckoutSelected() || !state.wallet) return 0;
    const remaining = Math.max(totalBeforeWallet - checkoutWalletPointsDiscount(totalBeforeWallet), 0);
    return roundMoney(Math.min(walletCashBalance(), remaining));
}

function checkoutWalletCredit(totalBeforeWallet = checkoutTotalBeforeWallet()) {
    if (!isWalletCheckoutSelected() || !state.wallet) return 0;
    return roundMoney(checkoutWalletPointsDiscount(totalBeforeWallet) + checkoutWalletCashToUse(totalBeforeWallet));
}

function clearCheckoutCoupon(showMessage = true) {
    state.appliedCoupon = null;
    const input = document.querySelector("#checkoutCouponInput");
    const hidden = document.querySelector("#checkoutCouponCode");
    const status = document.querySelector("#couponStatus");
    const clearButton = document.querySelector("#clearCheckoutCouponBtn");
    if (input) input.value = "";
    if (hidden) hidden.value = "";
    if (status) {
        status.textContent = showMessage ? "Coupon ត្រូវបានសម្អាត។" : "";
        status.className = "coupon-status";
    }
    if (clearButton) clearButton.hidden = true;
    renderCheckoutSummary();
}

async function applyCheckoutCoupon() {
    window.clearTimeout(state.couponCheckTimer);
    const input = document.querySelector("#checkoutCouponInput");
    const status = document.querySelector("#couponStatus");
    const clearButton = document.querySelector("#clearCheckoutCouponBtn");
    const code = String(input?.value || "").trim().toUpperCase();
    if (!code) {
        clearCheckoutCoupon(false);
        if (status) status.textContent = "សូមបញ្ចូល coupon code";
        return;
    }
    try {
        const data = await api("/coupons/validate", {
            method: "POST",
            body: JSON.stringify({ code, subtotal: cartTotal() }),
        });
        state.appliedCoupon = data.coupon;
        if (input) input.value = data.coupon.code || code;
        if (status) {
            status.textContent = `បានប្រើ coupon ${data.coupon.code}: ចុះ ${money(data.discount)}។`;
            status.className = "coupon-status success";
        }
        if (clearButton) clearButton.hidden = false;
        renderCheckoutSummary();
    } catch (error) {
        state.appliedCoupon = null;
        if (status) {
            status.textContent = error.message;
            status.className = "coupon-status error";
        }
        if (clearButton) clearButton.hidden = true;
        renderCheckoutSummary();
    }
}

function queueCheckoutCouponValidation() {
    const input = document.querySelector("#checkoutCouponInput");
    const status = document.querySelector("#couponStatus");
    const clearButton = document.querySelector("#clearCheckoutCouponBtn");
    if (!input) return;
    const code = String(input.value || "").trim().toUpperCase().replace(/\s+/g, "");
    if (input.value !== code) input.value = code;
    window.clearTimeout(state.couponCheckTimer);
    if (!code) {
        clearCheckoutCoupon(false);
        if (status) {
            status.textContent = "បញ្ចូល Promo Code ដើម្បីទទួលបានការបញ្ចុះតម្លៃ។";
            status.className = "coupon-status";
        }
        return;
    }
    if (state.appliedCoupon?.code && state.appliedCoupon.code !== code) {
        state.appliedCoupon = null;
        if (clearButton) clearButton.hidden = true;
        renderCheckoutSummary();
    }
    if (code.length < 3) {
        if (status) {
            status.textContent = "Promo Code ត្រូវមានយ៉ាងតិច 3 តួអក្សរ។";
            status.className = "coupon-status";
        }
        return;
    }
    if (status) {
        status.textContent = "កំពុងពិនិត្យ Promo Code...";
        status.className = "coupon-status";
    }
    state.couponCheckTimer = window.setTimeout(applyCheckoutCoupon, 650);
}

async function ensureCheckoutCouponReady() {
    const input = document.querySelector("#checkoutCouponInput");
    const typedCode = String(input?.value || "").trim().toUpperCase();
    if (!typedCode) {
        clearCheckoutCoupon(false);
        return true;
    }
    await applyCheckoutCoupon();
    return state.appliedCoupon?.code === typedCode;
}

function checkoutGrandTotal() {
    const totalBeforeWallet = checkoutTotalBeforeWallet();
    return roundMoney(Math.max(totalBeforeWallet - checkoutWalletCredit(totalBeforeWallet), 0));
}

function syncCheckoutModeFields() {
    const type = selectedOrderType().trim().toLowerCase();
    const isDelivery = type === "delivery";
    const pickupField = document.querySelector("#pickupTimeField");
    const tableField = document.querySelector("#tableNumberField");
    const locationPicker = document.querySelector(".checkout-location-picker");
    const addressField = document.querySelector("#checkoutForm textarea[name='address']")?.closest("label");
    const contactFields = document.querySelectorAll("#checkoutForm .checkout-contact-field");

    if (pickupField) pickupField.hidden = type !== "pickup";
    if (tableField) tableField.hidden = type !== "dine in";
    if (locationPicker) locationPicker.hidden = !isDelivery;
    if (addressField) addressField.hidden = !isDelivery;
    contactFields.forEach((field) => {
        field.hidden = !isDelivery;
        field.querySelectorAll("input, textarea, select").forEach((control) => {
            control.disabled = !isDelivery;
            control.required = isDelivery && ["customer_name", "phone"].includes(control.name);
        });
    });
    document.querySelectorAll(".checkout-page-body [data-order-type]").forEach((button) => {
        const active = String(button.dataset.orderType || "").trim().toLowerCase() === type;
        button.classList.toggle("active", active);
        button.setAttribute("aria-pressed", String(active));
    });
}

function renderFreeDeliveryPassBox() {
    const box = document.querySelector("#freeDeliveryPassBox");
    const status = document.querySelector("#freeDeliveryPassStatus");
    const button = document.querySelector("#buyFreeDeliveryPassBtn");
    if (!box || !status || !button) return;

    const active = freeDeliveryPassActive();
    const applies = freeDeliveryPassApplies();
    const price = monthlyFreeDeliveryPrice();
    const minOrder = monthlyFreeDeliveryMinOrder();
    box.classList.toggle("is-active", active);
    button.hidden = active;
    button.textContent = `Buy ${money(price)} Pass`;

    if (!state.user?.id) {
        status.textContent = `${money(price)}/month - login to activate free delivery from ${money(minOrder)}`;
    } else if (active) {
        const expiry = state.wallet?.free_delivery_pass_active_until || "";
        status.textContent = applies
            ? `Active now - delivery fee removed. Expires ${expiry}`
            : `Active until ${expiry}. Applies to delivery orders from ${money(minOrder)}.`;
    } else {
        status.textContent = `${money(price)}/month - free delivery on delivery orders from ${money(minOrder)}`;
    }
}

function renderCheckoutSummary() {
    const itemCount = cartItemCount();
    const subtotal = cartTotal();
    const delivery = checkoutDeliveryFee();
    const tip = checkoutTipAmount();
    const couponDiscount = couponDiscountAmount(state.appliedCoupon, subtotal);
    const totalBeforeWallet = roundMoney(Math.max(subtotal - couponDiscount + delivery + tip, 0));
    const walletDiscount = checkoutWalletCredit(totalBeforeWallet);
    const walletPointsUsed = checkoutWalletPointsToUse(totalBeforeWallet);
    const total = roundMoney(Math.max(totalBeforeWallet - walletDiscount, 0));
    const freeItemCount = configuredFreeDeliveryItemCount();
    const remaining = Math.max(freeItemCount - itemCount, 0);
    const isDelivery = isDeliveryCheckout();

    const itemBadge = document.querySelector("#summaryItemBadge");
    const itemCountNode = document.querySelector("#summaryItemCount");
    const subtotalNode = document.querySelector("#summarySubtotal");
    const deliveryNode = document.querySelector("#summaryDelivery");
    const discountLine = document.querySelector("#summaryDiscountLine");
    const discountNode = document.querySelector("#summaryDiscount");
    const walletLine = document.querySelector("#summaryWalletLine");
    const walletNode = document.querySelector("#summaryWallet");
    const totalNode = document.querySelector("#checkoutTotal");
    const promoTitle = document.querySelector("#deliveryPromoTitle");
    const promoText = document.querySelector("#deliveryPromoText");
    const progressFill = document.querySelector("#deliveryProgressFill");
    const addMoreButton = document.querySelector("#addMoreForDeliveryBtn");
    const nextButton = document.querySelector("#goCheckoutInfoBtn");
    const summaryNextButton = document.querySelector("#checkoutSummaryNextBtn");
    const couponStatus = document.querySelector("#couponStatus");

    if (itemBadge) itemBadge.textContent = `${itemCount} មុខ`;
    if (itemCountNode) itemCountNode.textContent = itemCount;
    if (subtotalNode) subtotalNode.textContent = money(subtotal);
    if (deliveryNode) deliveryNode.innerHTML = deliveryFeeSummaryHtml(delivery, itemCount, isDelivery);
    if (discountLine) discountLine.hidden = couponDiscount <= 0 && !state.appliedCoupon;
    if (discountNode) discountNode.textContent = couponDiscount > 0 ? `-${money(couponDiscount)}` : "$0.00";
    if (walletLine) walletLine.hidden = walletDiscount <= 0 && !isWalletCheckoutSelected();
    if (walletNode) {
        walletNode.textContent = walletDiscount > 0 ? `-${money(walletDiscount)}` : "$0.00";
        walletNode.title = walletPointsUsed > 0 ? `${walletPointsUsed} points used` : "";
    }
    if (totalNode) totalNode.textContent = money(total);
    syncCheckoutModeFields();
    renderFreeDeliveryPassBox();
    renderWalletSummary();
    if (state.appliedCoupon && couponDiscount <= 0 && couponStatus) {
        couponStatus.textContent = `Coupon ${state.appliedCoupon.code} ត្រូវការទិញចាប់ពី ${money(state.appliedCoupon.min_order || 0)}។`;
        couponStatus.className = "coupon-status error";
    }
    checkoutCouponCode();

    if (promoTitle && promoText) {
        if (!isDelivery) {
            promoTitle.textContent = "មិនមានថ្លៃដឹកជញ្ជូន";
            promoText.textContent = "Pickup និង Dine In មិនគិតថ្លៃដឹកជញ្ជូនទេ។";
        } else if (freeDeliveryPassApplies()) {
            promoTitle.textContent = "Monthly FreeDelivery Pass Active";
            promoText.textContent = `Order នេះចាប់ពី ${money(monthlyFreeDeliveryMinOrder())} ឡើងទៅ ដូច្នេះ delivery fee = $0.00។`;
        } else if (!itemCount) {
            promoTitle.textContent = "ទិញ 3 មុខឡើងទៅ ដឹកជញ្ជូនឥតគិតថ្លៃ";
            promoText.textContent = "បន្ថែម 3 មុខ ដើម្បីទទួលបាន Free Delivery។";
        } else if (remaining > 0) {
            promoTitle.textContent = "ជិតទទួលបាន Free Delivery";
            promoText.textContent = `បន្ថែម ${remaining} មុខទៀត ដើម្បីទទួលបានថ្លៃដឹកជញ្ជូន $0.00។`;
        } else {
            promoTitle.textContent = "Free Delivery បានដោះសោ";
            promoText.textContent = "ប្រព័ន្ធបង្ហាញថ្លៃដឹកជញ្ជូន $0.00 ដោយស្វ័យប្រវត្តិ។";
        }
    }

    if (addMoreButton) {
        addMoreButton.textContent = itemCount >= FREE_DELIVERY_ITEM_COUNT ? "មើលម៉ឺនុយ" : "បន្ថែមផលិតផល";
    }

    if (progressFill) {
        progressFill.style.width = `${!isDelivery ? 100 : Math.min(itemCount / FREE_DELIVERY_ITEM_COUNT, 1) * 100}%`;
    }

    if (addMoreButton) {
        addMoreButton.textContent = freeItemCount && itemCount >= freeItemCount ? "View menu" : "Add more items";
    }

    if (progressFill) {
        progressFill.style.width = `${!isDelivery || !freeItemCount ? 100 : Math.min(itemCount / freeItemCount, 1) * 100}%`;
    }

    if (nextButton) {
        const isInfoStep = state.checkoutStep === "info";
        nextButton.hidden = isInfoStep;
        nextButton.classList.toggle("is-hidden", isInfoStep);
        nextButton.style.display = isInfoStep ? "none" : "";
        nextButton.disabled = itemCount === 0 || isInfoStep;
    }
    if (summaryNextButton) summaryNextButton.disabled = itemCount === 0;
}

async function buyFreeDeliveryPass() {
    const userId = currentUserId();
    if (!userId) {
        toast("Please login to buy FreeDelivery pass.");
        return;
    }
    const price = monthlyFreeDeliveryPrice();
    if (walletCashBalance() < price) {
        toast(`Wallet balance needs ${money(price)} for FreeDelivery pass.`);
        return;
    }
    try {
        const data = await api(`/users/${encodeURIComponent(userId)}/free-delivery-pass`, {
            method: "POST",
            body: JSON.stringify({}),
        });
        state.wallet = data.wallet || state.wallet;
        renderCheckoutSummary();
        toast(data.message || "FreeDelivery pass activated.");
    } catch (error) {
        toast(error.message);
    }
}

function statusClass(status) {
    return String(status || "").toLowerCase().replace(/\s+/g, "-");
}

function showView(name) {
    const activeName = views[name] ? name : "menu";
    closeCartPanel();
    state.activeView = activeName;
    Object.entries(views).forEach(([viewName, node]) => {
        if (node) node.classList.toggle("active", viewName === activeName);
    });
    document.querySelectorAll(".nav-tab").forEach((button) => {
        button.classList.toggle("active", button.dataset.view === activeName);
    });
    if (activeName === "favorites") renderFavorites();
}

function openCartPanel(step = "cart") {
    const panel = document.querySelector("#cartView");
    if (!panel) return;
    renderCart();
    panel.hidden = false;
    panel.classList.add("active");
    document.querySelectorAll(".nav-tab").forEach((button) => {
        button.classList.toggle("active", button.dataset.view === "cart");
    });
    showCheckoutStep(step);
}

function closeCartPanel() {
    const panel = document.querySelector("#cartView");
    if (!panel) return;
    panel.hidden = true;
    panel.classList.remove("active");
    document.querySelectorAll(".nav-tab").forEach((button) => {
        button.classList.toggle("active", button.dataset.view === state.activeView);
    });
}

function fillCheckoutFormFromUser() {
    const form = document.querySelector("#checkoutForm");
    if (!form || !state.user) return;

    const nameInput = form.querySelector("input[name='customer_name']");
    const emailInput = form.querySelector("input[name='email']");
    const phoneInput = form.querySelector("input[name='phone']");
    const addressInput = form.querySelector("textarea[name='address']");

    if (nameInput && !nameInput.value) nameInput.value = state.user.name || "";
    if (emailInput && !emailInput.value) emailInput.value = state.user.email || "";
    if (phoneInput && !phoneInput.value) phoneInput.value = state.user.phone || "";
    if (addressInput && !addressInput.value) addressInput.value = state.user.address || "";
}

function mapUrlForCoords(latitude, longitude) {
    return `https://www.google.com/maps?q=${Number(latitude).toFixed(6)},${Number(longitude).toFixed(6)}`;
}

function setCheckoutLocation(latitude, longitude) {
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        toast("ទីតាំងមិនត្រឹមត្រូវ");
        return;
    }

    const latText = lat.toFixed(6);
    const lngText = lng.toFixed(6);
    const mapUrl = mapUrlForCoords(lat, lng);
    const latitudeInput = document.querySelector("#deliveryLatitude");
    const longitudeInput = document.querySelector("#deliveryLongitude");
    const mapInput = document.querySelector("#deliveryMapUrl");
    const status = document.querySelector("#checkoutLocationStatus");
    const preview = document.querySelector("#checkoutLocationPreview");
    const mapLink = document.querySelector("#checkoutLocationMapLink");
    const addressInput = document.querySelector("#checkoutForm textarea[name='address']");

    if (latitudeInput) latitudeInput.value = latText;
    if (longitudeInput) longitudeInput.value = lngText;
    if (mapInput) mapInput.value = mapUrl;
    if (status) status.textContent = "បានកំណត់ទីតាំង user";
    if (preview) preview.textContent = `GPS: ${latText}, ${lngText}`;
    if (mapLink) {
        mapLink.href = mapUrl;
        mapLink.hidden = false;
    }
    if (addressInput && !addressInput.value.trim()) {
        addressInput.value = `ទីតាំង GPS: ${latText}, ${lngText}`;
    }
}

function checkoutLocationPayload(form) {
    if (!isDeliveryCheckout()) {
        return {
            delivery_latitude: null,
            delivery_longitude: null,
            delivery_map_url: "",
        };
    }
    const rawLat = String(form.get("delivery_latitude") || "").trim();
    const rawLng = String(form.get("delivery_longitude") || "").trim();
    const lat = rawLat ? Number(rawLat) : NaN;
    const lng = rawLng ? Number(rawLng) : NaN;
    return {
        delivery_latitude: Number.isFinite(lat) ? lat : null,
        delivery_longitude: Number.isFinite(lng) ? lng : null,
        delivery_map_url: form.get("delivery_map_url") || "",
    };
}

function resetCheckoutLocationUi() {
    const status = document.querySelector("#checkoutLocationStatus");
    const preview = document.querySelector("#checkoutLocationPreview");
    const mapLink = document.querySelector("#checkoutLocationMapLink");
    if (status) status.textContent = "មិនទាន់កំណត់ទីតាំង";
    if (preview) preview.textContent = "ចុច icon map ដើម្បីកំណត់ទីតាំង user សម្រាប់អ្នកដឹក។";
    if (mapLink) {
        mapLink.href = "#";
        mapLink.hidden = true;
    }
}

function useCurrentCheckoutLocation() {
    const button = document.querySelector("#useCurrentLocationBtn");
    if (!navigator.geolocation) {
        toast("Browser នេះមិនគាំទ្រ GPS location ទេ");
        return;
    }

    const originalTitle = button?.getAttribute("aria-label") || "";
    if (button) {
        button.disabled = true;
        button.setAttribute("aria-label", "កំពុងយកទីតាំង");
    }

    navigator.geolocation.getCurrentPosition(
        (position) => {
            setCheckoutLocation(position.coords.latitude, position.coords.longitude);
            toast("បានកំណត់ទីតាំងដឹកជញ្ជូន");
            if (button) {
                button.disabled = false;
                button.setAttribute("aria-label", originalTitle);
            }
        },
        (error) => {
            toast(error.code === error.PERMISSION_DENIED ? "សូមអនុញ្ញាត Location ដើម្បីកំណត់ទីតាំង" : "មិនអាចយកទីតាំងបានទេ");
            if (button) {
                button.disabled = false;
                button.setAttribute("aria-label", originalTitle);
            }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    );
}

function showCheckoutStep(step) {
    const nextStep = step === "info" ? "info" : "cart";
    if (nextStep === "info" && !state.cart.length) {
        toast("Add food to cart before checkout");
        return;
    }

    state.checkoutStep = nextStep;
    if (nextStep === "info") fillCheckoutFormFromUser();
    document.querySelectorAll("[data-checkout-step]").forEach((panel) => {
        panel.hidden = panel.dataset.checkoutStep !== nextStep;
    });
    document.querySelectorAll("[data-step-jump]").forEach((button) => {
        button.classList.toggle("active", button.dataset.stepJump === nextStep);
    });
    if (nextStep === "cart") hideBakongPayment();
    renderCheckoutSummary();
}

function dashboardRouteForRole(role) {
    const normalized = String(role || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
    return {
        admin: "/dashboard",
        restaurant: "/restaurant/dashboard",
        customer: "",
        "delivery staff": "/delivery/orders",
        delivery: "/delivery/orders",
    }[normalized] || "";
}

function accountLabel() {
    const node = document.querySelector("#authActions") || document.querySelector("#userActions");
    if (!node) return;

    if (!state.user) {
        node.innerHTML = `<a href="/login" class="login-link">Login</a>`;
        removeCustomerNotificationBell();
        return;
    }

    const dashboardHref = dashboardRouteForRole(state.user.role_name);
    const dashboardLink = dashboardHref ? `<a href="${dashboardHref}">Dashboard</a>` : "";

    node.innerHTML = `
        <div class="account-menu">
            <button type="button" class="account-trigger" aria-haspopup="true" aria-expanded="false">
                ${state.user.avatar_url 
                    ? `<img src="${state.user.avatar_url}" alt="Avatar" class="avatar">` 
                    : `<span class="avatar">${state.user.name.charAt(0).toUpperCase()}</span>`
                }
                <span>${state.user.name}</span>
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16">
                    <path fill-rule="evenodd" d="M1.646 4.646a.5.5 0 0 1 .708 0L8 10.293l5.646-5.647a.5.5 0 0 1 .708.708l-6 6a.5.5 0 0 1-.708 0l-6-6a.5.5 0 0 1 0-.708z"/>
                </svg>
            </button>
            <div class="account-dropdown" role="menu">
                <a href="/my-account.html">My Account</a>
                <a href="/history.html">History</a>
                ${dashboardLink}
                <a href="#" id="logoutBtn">Logout</a>
            </div>
        </div>
    `;

    document.querySelector('#logoutBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        logout();
    });
    bindAccountDropdown(node);
    ensureCustomerNotificationBell();
    loadCustomerNotifications({ silent: true });
}

function removeCustomerNotificationBell() {
    document.querySelector("#customerNotificationWidget")?.remove();
    window.clearInterval(state.notificationTimer);
    state.notificationTimer = null;
}

function ensureCustomerNotificationBell() {
    const header = document.querySelector(".header-right");
    if (!header || document.querySelector("#customerNotificationWidget")) return;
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
                <button id="customerNotificationRefresh" type="button" aria-label="Refresh notifications">
                    <i class="fas fa-rotate-right" aria-hidden="true"></i>
                </button>
            </div>
            <div id="customerNotificationList" class="customer-notification-list">
                <div class="customer-notification-empty">កំពុងទាញយក...</div>
            </div>
        </div>
    `;
    const userActions = document.querySelector("#userActions");
    header.insertBefore(widget, userActions || header.firstChild);
    document.querySelector("#customerNotificationBell")?.addEventListener("click", toggleCustomerNotificationPanel);
    document.querySelector("#customerNotificationRefresh")?.addEventListener("click", () => loadCustomerNotifications());
    document.addEventListener("click", (event) => {
        if (!widget.contains(event.target)) closeCustomerNotificationPanel();
    });
}

function notificationIcon(title) {
    const text = String(title || "").toLowerCase();
    if (text.includes("payment")) return "fa-credit-card";
    if (text.includes("delivery")) return "fa-motorcycle";
    if (text.includes("review") || text.includes("feedback")) return "fa-star";
    if (text.includes("cancel")) return "fa-circle-xmark";
    return "fa-receipt";
}

function renderCustomerNotifications() {
    const count = state.notifications.filter((item) => Number(item.is_read || 0) === 0).length;
    const badge = document.querySelector("#customerNotificationCount");
    const list = document.querySelector("#customerNotificationList");
    if (badge) {
        badge.textContent = count;
        badge.hidden = count === 0;
    }
    if (!list) return;
    if (!state.notifications.length) {
        list.innerHTML = `<div class="customer-notification-empty">មិនទាន់មានការជូនដំណឹងទេ។</div>`;
        return;
    }
    list.innerHTML = state.notifications.slice(0, 12).map((item) => {
        const orderId = item.order_id || "";
        const href = orderId ? `/payment-success.html?order_id=${encodeURIComponent(orderId)}` : "/history.html";
        const unread = Number(item.is_read || 0) === 0;
        return `
            <a class="customer-notification-item ${unread ? "unread" : ""}" href="${href}">
                <span class="customer-notification-icon"><i class="fas ${notificationIcon(item.title)}" aria-hidden="true"></i></span>
                <span>
                    <strong>${escapeHtml(item.title || "Notification")}</strong>
                    <small>${escapeHtml(item.message || "")}</small>
                    <em>${escapeHtml(item.order_code || item.created_at || "")}</em>
                </span>
            </a>
        `;
    }).join("");
}

async function loadCustomerNotifications(options = {}) {
    const userId = currentUserId();
    if (!userId) return;
    try {
        const data = await api(`/notifications?user_id=${encodeURIComponent(userId)}`);
        state.notifications = data.notifications || [];
        renderCustomerNotifications();
    } catch (error) {
        if (!options.silent) toast(error.message);
    }
}

async function markCustomerNotificationsRead() {
    const userId = currentUserId();
    if (!userId) return;
    state.notifications = state.notifications.map((item) => ({ ...item, is_read: 1 }));
    renderCustomerNotifications();
    try {
        await api(`/notifications/read-all?user_id=${encodeURIComponent(userId)}`, { method: "PATCH" });
    } catch (error) {
        console.warn("Could not mark notifications read", error);
    }
}

async function toggleCustomerNotificationPanel() {
    const panel = document.querySelector("#customerNotificationPanel");
    const button = document.querySelector("#customerNotificationBell");
    if (!panel || !button) return;
    const willOpen = panel.hidden;
    panel.hidden = !willOpen;
    button.setAttribute("aria-expanded", String(willOpen));
    if (willOpen) {
        await loadCustomerNotifications({ silent: true });
        await markCustomerNotificationsRead();
    }
}

function closeCustomerNotificationPanel() {
    const panel = document.querySelector("#customerNotificationPanel");
    const button = document.querySelector("#customerNotificationBell");
    if (!panel || panel.hidden) return;
    panel.hidden = true;
    button?.setAttribute("aria-expanded", "false");
}

function startCustomerNotificationPolling() {
    window.clearInterval(state.notificationTimer);
    if (!currentUserId()) return;
    state.notificationTimer = window.setInterval(() => {
        loadCustomerNotifications({ silent: true });
    }, 10000);
}

function closeAccountDropdowns() {
    document.querySelectorAll(".account-menu.open").forEach((menu) => {
        menu.classList.remove("open");
        menu.querySelector(".account-trigger")?.setAttribute("aria-expanded", "false");
    });
}

function bindAccountDropdown(root = document) {
    const menu = root.querySelector(".account-menu");
    const trigger = root.querySelector(".account-trigger");
    if (!menu || !trigger) return;

    trigger.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const shouldOpen = !menu.classList.contains("open");
        closeAccountDropdowns();
        menu.classList.toggle("open", shouldOpen);
        trigger.setAttribute("aria-expanded", String(shouldOpen));
    });

    menu.querySelectorAll(".account-dropdown a").forEach((link) => {
        link.addEventListener("click", () => {
            menu.classList.remove("open");
            trigger.setAttribute("aria-expanded", "false");
        });
    });

    if (document.body.dataset.accountDropdownBound === "true") return;
    document.body.dataset.accountDropdownBound = "true";
    document.addEventListener("click", (event) => {
        if (!event.target.closest(".account-menu")) closeAccountDropdowns();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeAccountDropdowns();
    });
}

function logout() {
    state.user = null;
    localStorage.removeItem("of_user");
    localStorage.removeItem("of_access_token");
    toast("You have been logged out.");
    window.location.href = "/";
}

function fallbackImage(name) {
    const encoded = encodeURIComponent(name || "Food");
    return `https://placehold.co/600x450/e7efe8/1d252c?text=${encoded}`;
}

function bannerImageSrc(banner) {
    return banner.image || banner.image_url || fallbackImage(banner.title || "Promotion");
}

function bannerHref(banner) {
    return banner.target_url || banner.link_url || (banner.food_id ? `/food-detail.html?id=${encodeURIComponent(banner.food_id)}` : "#");
}

function bannerButtonText(banner) {
    return banner.button_text || "កម្ម៉ង់ឥឡូវនេះ";
}

function setHomeBannerSlide(index) {
    const banners = state.banners || [];
    const total = banners.length;
    const slider = document.querySelector("#homeBannerSlider");
    const track = slider?.querySelector(".home-banner-track");
    if (!slider || !track || !total) return;
    state.bannerIndex = ((index % total) + total) % total;
    track.style.transform = `translateX(-${state.bannerIndex * 100}%)`;
    slider.querySelectorAll("[data-banner-dot]").forEach((dot) => {
        dot.classList.toggle("active", Number(dot.dataset.bannerDot) === state.bannerIndex);
    });
}

function startHomeBannerTimer() {
    window.clearInterval(homeBannerTimer);
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if ((state.banners || []).length <= 1) return;
    homeBannerTimer = window.setInterval(() => setHomeBannerSlide(state.bannerIndex + 1), 5000);
}

function renderHomeBanners() {
    const slider = document.querySelector("#homeBannerSlider");
    if (!slider) return;
    const banners = (state.banners || []).filter((banner) => banner.image || banner.image_url);
    window.clearInterval(homeBannerTimer);
    state.bannerIndex = 0;
    if (!banners.length) {
        slider.hidden = true;
        slider.innerHTML = "";
        return;
    }
    state.banners = banners;
    slider.hidden = false;
    slider.innerHTML = `
        <div class="home-banner-viewport">
            <div class="home-banner-track">
                ${banners.map((banner) => `
                    <a class="home-banner-slide" href="${escapeHtml(bannerHref(banner))}">
                        <img src="${escapeHtml(bannerImageSrc(banner))}" alt="${escapeHtml(banner.title || "Promotion")}">
                        <span class="home-banner-shade" aria-hidden="true"></span>
                        <span class="home-banner-copy">
                            <small><i class="fas fa-bolt" aria-hidden="true"></i> Promotion</small>
                            <strong>${escapeHtml(banner.title || "Special offer")}</strong>
                            ${banner.subtitle ? `<em>${escapeHtml(banner.subtitle)}</em>` : ""}
                            <span class="home-banner-cta"><i class="fas fa-bag-shopping" aria-hidden="true"></i> ${escapeHtml(bannerButtonText(banner))}</span>
                        </span>
                    </a>
                `).join("")}
            </div>
        </div>
        ${banners.length > 1 ? `
            <button class="home-banner-btn prev" type="button" data-banner-step="-1" aria-label="Previous promotion"><i class="fas fa-chevron-left"></i></button>
            <button class="home-banner-btn next" type="button" data-banner-step="1" aria-label="Next promotion"><i class="fas fa-chevron-right"></i></button>
            <div class="home-banner-dots">
                ${banners.map((banner, index) => `
                    <button class="${index === 0 ? "active" : ""}" type="button" data-banner-dot="${index}" aria-label="Show promotion ${index + 1}"></button>
                `).join("")}
            </div>
        ` : ""}
    `;
    setHomeBannerSlide(0);
    startHomeBannerTimer();
}

async function loadMenu() {
    const currentUserId = state.user?.id || state.user?._id || state.user?.user_id || "";
    const foodEndpoint = currentUserId ? `/foods?user_id=${encodeURIComponent(currentUserId)}` : "/foods";
    const [categories, foods, banners] = await Promise.all([
        api("/categories"),
        api(foodEndpoint),
        api("/banners/public").catch(() => ({ banners: [] })),
    ]);
    state.categories = categories.categories || [];
    state.foods = foods.foods || [];
    state.banners = banners.banners || [];
    if (state.banners.length === 0) {
        state.banners.push({
            image_url: "/static/images/home-banner-food.jpg",
            title: "ម្ហូបក្តៅៗ ដឹកលឿន",
            subtitle: "ជ្រើសរើសម្ហូបដែលអ្នកចូលចិត្ត ហើយទទួលបានការដឹកជញ្ជូនរហ័ស។",
            button_text: "កម្ម៉ង់ឥឡូវនេះ",
            button_link: "/"
        });
    }
    renderHomeBanners();
    renderCategoryFilters();
    renderFoods();
    renderFavorites();
    saveFavorites();
}

function renderCategoryFilters() {
    const node = document.querySelector(".category-list");
    if (!node) return;
    const categories = state.categories || [];
    node.innerHTML = `
        <button class="category-btn ${state.selectedCategory === "all" ? "active" : ""}" data-category="all">
            ទាំងអស់ផលិតផល
        </button>
    ` + categories.map((category) => `
        <button type="button" class="category-btn ${String(category.id) === String(state.selectedCategory) ? "active" : ""}"
            data-category="${category.id}">
            ${escapeHtml(category.name)}
        </button>
    `).join("");
}

function renderCategoryFiltersRedShop() {
    const node = document.querySelector(".category-list");
    if (!node) return;
    const categories = state.categories || [];
    const categoryIcons = ["fa-mug-hot", "fa-bottle-water", "fa-burger", "fa-bag-shopping", "fa-house", "fa-heart"];
    node.innerHTML = `
        <button class="category-btn ${state.selectedCategory === "all" ? "active" : ""}" data-category="all">
            <i class="fas fa-border-all"></i>
            <span>ទាំងអស់ផលិតផល</span>
            <i class="fas fa-chevron-right"></i>
        </button>
    ` + categories.map((category, index) => `
        <button type="button" class="category-btn ${String(category.id) === String(state.selectedCategory) ? "active" : ""}"
            data-category="${category.id}">
            <i class="fas ${categoryIcons[index % categoryIcons.length]}"></i>
            <span>${escapeHtml(category.name)}</span>
            <i class="fas fa-chevron-right"></i>
        </button>
    `).join("");
}

renderCategoryFilters = renderCategoryFiltersRedShop;

function productGridColumns() {
    const width = window.innerWidth || 1440;
    if (width <= 560) return 1;
    if (width <= 980) return 2;
    if (width <= 1280) return 3;
    return 4;
}

function productsPerPage() {
    return productGridColumns() * 4;
}

function pageNumbers(current, total) {
    if (total <= 6) return Array.from({ length: total }, (_, index) => index + 1);
    if (current <= 3) return [1, 2, 3, 4, "...", total];
    if (current >= total - 2) return [1, "...", total - 3, total - 2, total - 1, total];
    return [1, "...", current - 1, current, current + 1, "...", total];
}

function renderPagination(selector, current, total) {
    const node = document.querySelector(selector);
    if (!node) return;
    if (total <= 1) {
        node.innerHTML = "";
        return;
    }
    node.innerHTML = pageNumbers(current, total).map((page) => {
        if (page === "...") return `<span class="page-dots">...</span>`;
        return `<button class="page-btn ${page === current ? "active" : ""}" type="button" data-page="${page}">${page}</button>`;
    }).join("");
}

function paginateItems(items, pageName, paginationSelector) {
    const perPage = productsPerPage();
    const totalPages = Math.max(1, Math.ceil(items.length / perPage));
    state[pageName] = Math.min(Math.max(1, state[pageName]), totalPages);
    const start = (state[pageName] - 1) * perPage;
    renderPagination(paginationSelector, state[pageName], totalPages);
    return items.slice(start, start + perPage);
}

function renderFoods() {
    const needle = state.search.toLowerCase();
    const foods = state.foods.filter((food) => {
        const matchesCategory = state.selectedCategory === "all" || String(food.category_id) === String(state.selectedCategory);
        const matchesSpeed = state.selectedSpeed === "all" || deliverySpeedKey(food) === state.selectedSpeed;
        const haystack = `${food.name} ${food.description || ""} ${food.category_name || ""}`.toLowerCase();
        return matchesCategory && matchesSpeed && offerMatches(food) && haystack.includes(needle);
    });

    const grid = document.querySelector("#foodGrid");
    if (!grid) return;
    if (!foods.length) {
        grid.innerHTML = `<div class="empty">មិនមានផលិតផលត្រូវនឹង filter នេះទេ។</div>`;
        renderPagination("#foodPagination", 1, 1);
        return;
    }

    const pageFoods = paginateItems(foods, "foodPage", "#foodPagination");
    grid.innerHTML = pageFoods.map((food) => foodCardTemplate(food)).join("");
}

function renderFavorites() {
    const grid = document.querySelector("#favoriteGrid");
    if (!grid) return;
    const favoriteFoods = state.foods.filter((food) => {
        const matchesFavorite = state.favorites.includes(String(food.id));
        const matchesSpeed = state.selectedSpeed === "all" || deliverySpeedKey(food) === state.selectedSpeed;
        return matchesFavorite && matchesSpeed;
    });
    if (!favoriteFoods.length) {
        grid.innerHTML = `<div class="empty">No favorites yet. Save food from the menu to find it here quickly.</div>`;
        renderPagination("#favoritePagination", 1, 1);
        return;
    }
    const pageFoods = paginateItems(favoriteFoods, "favoritePage", "#favoritePagination");
    grid.innerHTML = pageFoods.map((food) => foodCardTemplate(food)).join("");
}

function isFavorite(foodId) {
    return state.favorites.includes(String(foodId));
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

function offerMatches(food) {
    const discount = discountPercent(food);
    if (state.selectedOffer === "promo") return discount > 0 && discount <= 50;
    if (state.selectedOffer === "special") return discount >= 50 && discount <= 100;
    return true;
}

function renderOfferFilterState() {
    document.querySelectorAll(".offer-nav-btn[data-offer]").forEach((button) => {
        button.classList.toggle("active", button.dataset.offer === state.selectedOffer);
    });
}

function reviewCountLabel(value) {
    const rawValue = value === null || value === undefined || value === "" ? 2000 : value;
    const count = Number(rawValue);
    return count >= 1000 ? `(${Math.round(count)}+)` : `(${Math.round(count)})`;
}

function ratingLabel(value) {
    const rawValue = value === null || value === undefined || value === "" ? 5 : value;
    return Number(rawValue).toFixed(1);
}

function deliverySpeedKey(food) {
    const timeText = String(food.delivery_time || "5-20 min");
    const minutes = (timeText.match(/\d+/g) || []).map(Number);
    const maxMinutes = minutes.length ? Math.max(...minutes) : 20;
    if (maxMinutes <= 20) return "fast";
    if (maxMinutes <= 25) return "normal";
    return "slow";
}

function deliverySpeedLabel(food) {
    return {
        fast: "លឿន",
        normal: "ធម្មតា",
        slow: "យូរបន្តិច",
    }[deliverySpeedKey(food)] || "ធម្មតា";
}

function renderSpeedFilterState() {
    document.querySelectorAll(".speed-btn[data-speed]").forEach((button) => {
        button.classList.toggle("active", button.dataset.speed === state.selectedSpeed);
    });
}

function foodCardTemplate(food) {
    const favorite = isFavorite(food.id);
    const discount = discountPercent(food);
    const hasDiscount = discount > 0 && originalPrice(food) > Number(food.price || 0);
    const rating = ratingLabel(food.rating);
    const image = food.image || fallbackImage(food.name);
    const fallback = fallbackImage(food.name);
    const category = food.category_name || "Menu";
    const inStock = Number(food.stock || 0) > 0;
    const speed = deliverySpeedLabel(food);
    const deliveryTime = food.delivery_time || "5-20 min";
    const repeatCount = Number(food.repeat_order_count || 0);
    return `
        <article class="product-card ${favorite ? "favorite-food" : ""} ${repeatCount > 0 ? "repeat-food" : ""} ${!inStock ? "out-of-stock" : ""}"
            data-detail="${escapeHtml(food.id)}" tabindex="0" role="link"
            aria-label="មើលព័ត៌មានលម្អិត ${escapeHtml(food.name)}">
            <div class="product-image">
                <img src="${escapeHtml(image)}" alt="${escapeHtml(food.name)}" loading="lazy"
                    onerror="this.src='${escapeHtml(fallback)}'">
                ${hasDiscount ? `<span class="discount-badge">-${discount}%</span>` : ""}
                ${repeatCount > 0 ? `<span class="repeat-badge"><i class="fas fa-rotate-left"></i> ធ្លាប់ទិញ</span>` : ""}
                <span class="category-label">${escapeHtml(category)}</span>
            </div>
            <div class="product-info">
                <h3 class="product-name">${escapeHtml(food.name)}</h3>
                <p class="product-description">${escapeHtml(food.description || "")}</p>
                <div class="product-rating">
                    <i class="fas fa-star"></i>
                    <span><strong>${rating}</strong> ${reviewCountLabel(food.review_count)}</span>
                </div>
                <div class="product-price">
                    <span class="current-price">${money(food.price)}</span>
                    ${hasDiscount ? `<span class="original-price">${money(originalPrice(food))}</span>` : ""}
                </div>
                ${inStock ? `<span class="product-badge"><i class="fas fa-clock"></i> ${speed} • ${escapeHtml(deliveryTime)}</span>` : `<span class="product-badge" style="color: #dc143c;"><i class="fas fa-times-circle"></i> អស់ស្តុក</span>`}
            </div>
            <div class="product-actions">
                <button class="add-to-cart-btn" type="button" data-add="${escapeHtml(food.id)}"
                    aria-label="${inStock ? `Add ${escapeHtml(food.name)} to cart` : `${escapeHtml(food.name)} is out of stock`}"
                    title="${inStock ? `Add ${escapeHtml(food.name)} to cart` : `${escapeHtml(food.name)} is out of stock`}"
                    ${!inStock ? "disabled" : ""}>
                    <i class="fas fa-shopping-cart"></i>
                    ${inStock ? "ដាក់ក្នុងកន្ត្រក" : "អស់ស្តុក"}
                </button>
                <button class="wishlist-btn ${favorite ? "active" : ""}" type="button"
                    title="${favorite ? "លុបចេញពីចូលចិត្ត" : "បន្ថែមចូលចិត្ត"}"
                    data-favorite="${escapeHtml(food.id)}">
                    <i class="fas fa-heart"></i>
                </button>
            </div>
        </article>
    `;
}

function openFoodDetail(foodId) {
    if (!foodId) return;
    window.location.href = `/food-detail.html?id=${encodeURIComponent(foodId)}`;
}

function buildOrderPayload(items, paymentMethod = "Cash") {
    return {
        user_id: state.user?.id,
        email: state.user?.email || "",
        customer_name: state.user?.name || "Guest",
        phone: state.user?.phone || "",
        address: state.user?.address || "",
        order_type: "Delivery",
        payment_method: paymentMethod,
        coupon_code: "",
        clear_cart: false,
        items: orderPayloadItems(items),
    };
}

async function createQuickOrder(items, options = {}) {
    if (!items.length) {
        toast("Add food to cart before checkout");
        return null;
    }

    const payload = buildOrderPayload(items, options.paymentMethod || "Cash");
    payload.clear_cart = Boolean(options.clearCart);

    try {
        const data = await api("/orders", { method: "POST", body: JSON.stringify(payload) });
        if (payload.clear_cart) {
            state.cart = [];
            saveCart();
            renderCart();
        }
        await loadMenu();
        await loadWallet();
        await loadOrders();
        openPaymentSuccess(data.order);
        toast(options.successMessage || `Order ${data.order.order_code} created`);
        return data;
    } catch (error) {
        toast(error.message);
        return null;
    }
}

function quickPayTotal() {
    return state.quickPay.items.reduce((sum, item) => {
        const food = state.foods.find((f) => String(f.id) === String(item.food_id));
        const price = Number(item.price || food?.price || 0);
        return sum + item.qty * price;
    }, 0);
}

function quickPaySummaryTemplate() {
    const items = state.quickPay.items;
    if (!items.length) return `<p class="empty">No items selected.</p>`;
    const rows = items.map((item) => {
        const food = state.foods.find((f) => String(f.id) === String(item.food_id));
        const name = food ? food.name : item.food_name || "Item";
        const price = Number(item.price || food?.price || 0);
        const optionText = itemOptionsText(item);
        return `
            <li>
                <span>${escapeHtml(name)}${optionText ? `<small>${escapeHtml(optionText)}</small>` : ""}</span>
                <strong>${money(price)} x ${item.qty}</strong>
            </li>
        `;
    }).join("");
    return `
        <ul class="quick-pay-items">${rows}</ul>
        <div class="quick-pay-total"><span>Total</span><strong>${money(quickPayTotal())}</strong></div>
    `;
}

function openQuickPayModal(items, options = {}) {
    if (!items.length) {
        toast("Add food before checkout");
        return;
    }
    state.quickPay.items = items;
    state.quickPay.clearCart = Boolean(options.clearCart);
    state.quickPay.successMessage = options.successMessage || "Purchase completed";

    const modal = document.querySelector("#quickPayModal");
    if (!modal) {
        createQuickOrder(items, { paymentMethod: "Cash", clearCart: options.clearCart, successMessage: options.successMessage });
        return;
    }

    document.querySelector("#quickPaySummary").innerHTML = quickPaySummaryTemplate();
    document.querySelector("#quickPayMethod").value = "Cash";
    hideQuickPayBakong();
    modal.hidden = false;
}

function closeQuickPayModal() {
    const modal = document.querySelector("#quickPayModal");
    if (modal) modal.hidden = true;
    hideQuickPayBakong();
    state.quickPay.items = [];
    state.quickPay.clearCart = false;
    state.quickPay.successMessage = "";
    clearQuickPayBakongPolling();
}

function clearQuickPayBakongPolling() {
    window.clearInterval(state.quickPay.bakongTimer);
    state.quickPay.bakongTimer = null;
}

function hideQuickPayBakong() {
    const box = document.querySelector("#quickPayBakongBox");
    if (box) box.hidden = true;
    const status = document.querySelector("#quickPayBakongStatus");
    if (status) {
        status.textContent = "Waiting";
        status.className = "payment-status";
    }
}

function setQuickPayBakongStatus(text, className = "") {
    const status = document.querySelector("#quickPayBakongStatus");
    if (!status) return;
    status.textContent = text;
    status.className = `payment-status ${className}`.trim();
}

function showQuickPayBakong(order) {
    const payment = order.payment || {};
    if (!payment.bakong_qr) return;
    state.quickPay.bakongOrderId = order.id;
    const box = document.querySelector("#quickPayBakongBox");
    if (box) box.hidden = false;
    document.querySelector("#quickPayBakongAmount").textContent = money(payment.amount || order.total);
    document.querySelector("#quickPayBakongQrImage").src = qrImageUrl(payment.bakong_qr);
    const loading = document.querySelector("#quickPayBakongLoading strong");
    if (loading) loading.textContent = "កំពុងរង់ចាំការទូទាត់...";
    prepareBakongCheckButton(box, "quickPayBakongCheckBtn", () => checkQuickPayBakong(order.id, true));
    setQuickPayBakongStatus(payment.payment_status === "Paid" ? "Paid" : "Waiting", payment.payment_status === "Paid" ? "paid" : "");
}

async function checkQuickPayBakong(orderId, showErrors = false) {
    try {
        const data = await api("/payments/bakong/check", {
            method: "POST",
            body: JSON.stringify({ order_id: orderId }),
        });
        if (data.paid) {
            clearQuickPayBakongPolling();
            setQuickPayBakongStatus("Paid", "paid");
            if (state.quickPay.clearCart) {
                state.cart = [];
                saveCart();
                renderCart();
            }
            await loadMenu();
            await loadWallet();
            await loadOrders();
            closeQuickPayModal();
            openPaymentSuccess(data.order);
            return true;
        }
        if (data.polling_paused) {
            clearQuickPayBakongPolling();
            setQuickPayBakongStatus(data.check_error || "Payment verification is temporarily paused", "error");
            return "paused";
        }
        setQuickPayBakongStatus("Waiting");
        showBakongCheckButton("quickPayBakongCheckBtn", data.retry_after);
    } catch (error) {
        setQuickPayBakongStatus(error.message || "Check failed", "error");
        if (showErrors) toast(error.message);
    }
    return false;
}

function startQuickPayBakongPolling(orderId) {
    clearQuickPayBakongPolling();
    state.quickPay.bakongTimer = window.setTimeout(
        () => checkQuickPayBakong(orderId, true),
        AUTO_PAYMENT_CHECK_DELAY_MS,
    );
}

async function confirmQuickPay() {
    if (!state.quickPay.items.length) {
        toast("No items to purchase");
        return;
    }
    const method = document.querySelector("#quickPayMethod")?.value || "Cash";
    if (method === "Cash" && state.wallet?.cod_disabled) {
        toast("ការបង់ពេលម្ហូបដល់ត្រូវបានបិទ។ សូមប្រើ QR Payment។");
        return;
    }
    const payload = buildOrderPayload(state.quickPay.items, method);
    payload.clear_cart = state.quickPay.clearCart && method !== "Bakong";

    try {
        const data = await api("/orders", { method: "POST", body: JSON.stringify(payload) });
        if (method === "Bakong") {
            showQuickPayBakong(data.order);
            startQuickPayBakongPolling(data.order.id);
            await loadMenu();
            await loadOrders();
            toast(`Scan Bakong QR for ${data.order.order_code}.`);
            return;
        }
        if (state.quickPay.clearCart) {
            state.cart = [];
            saveCart();
            renderCart();
        }
        await loadMenu();
        await loadWallet();
        await loadOrders();
        closeQuickPayModal();
        openPaymentSuccess(data.order);
        toast(state.quickPay.successMessage || `Order ${data.order.order_code} created`);
    } catch (error) {
        toast(error.message);
    }
}

function getCheckoutPaymentTiming() {
    return document.querySelector("#checkoutForm input[name='payment_timing']:checked")?.value || "delivery";
}

function syncCheckoutPaymentLabels() {
    const type = selectedOrderType().trim().toLowerCase();
    const title = document.querySelector("#payOnReceiveTitle");
    const text = document.querySelector("#payOnReceiveText");
    if (!title || !text) return;

    if (type === "dine in") {
        title.textContent = "បង់នៅហាង";
        text.textContent = "បង់នៅតុ ឬបញ្ជរពេលហូបផ្ទាល់";
    } else if (type === "pickup") {
        title.textContent = "បង់ពេលមកយក";
        text.textContent = "បង់នៅហាងពេលមកយកម្ហូប";
    } else {
        title.textContent = "បង់ពេលម្ហូបដល់";
        text.textContent = "អ្នកដឹកបង្ហាញ QR ពេលម្ហូបដល់";
    }
}

function updateCheckoutPaymentChoice() {
    const deliveryCheckout = isDeliveryCheckout();
    syncCheckoutPaymentLabels();
    if (deliveryCheckout && state.wallet?.cod_disabled && getCheckoutPaymentTiming() === "delivery") {
        const onlineRadio = document.querySelector("#checkoutForm input[name='payment_timing'][value='now']");
        if (onlineRadio) onlineRadio.checked = true;
        toast("ការបង់ពេលម្ហូបដល់ត្រូវបានបិទ។ សូមប្រើ QR Payment។");
    }
    const timing = getCheckoutPaymentTiming();
    const methodInput = document.querySelector("#checkoutPaymentMethod");
    if (methodInput) {
        methodInput.value = timing === "now" ? "Bakong" : timing === "wallet" ? "Wallet" : deliveryCheckout ? "Pay on Delivery QR" : "Cash";
    }
    if (timing !== "now") hideBakongPayment();
    renderCheckoutSummary();
}

function setCheckoutBusy(isBusy) {
    state.checkoutBusy = isBusy;
    const button = document.querySelector("#buyCartNowBtn");
    if (!button) return;
    button.disabled = isBusy;
    button.textContent = isBusy ? "កំពុងដំណើរការ..." : "បញ្ជាទិញ";
}

async function buyCartNow() {
    if (state.checkoutBusy) return;
    updateCheckoutPaymentChoice();
    if (isDeliveryCheckout() && getCheckoutPaymentTiming() === "delivery" && state.wallet?.cod_disabled) {
        toast("ការបង់ពេលម្ហូបដល់ត្រូវបានបិទ។ សូមប្រើ QR Payment។");
        renderWalletSummary();
        return;
    }
    const formNode = document.querySelector("#checkoutForm");
    const form = formNode ? new FormData(formNode) : null;
    if (selectedOrderType().trim().toLowerCase() === "dine in" && !String(form?.get("table_number") || "").trim()) {
        toast("Please enter table number for Dine-in order.");
        return;
    }
    const couponReady = await ensureCheckoutCouponReady();
    if (!couponReady) return;
    if (getCheckoutPaymentTiming() === "wallet") {
        const wallet = await loadWallet();
        if (!wallet) {
            toast("សូម Login ដើម្បីប្រើ Wallet");
            return;
        }
        if (walletSpendableBalance(wallet) <= 0 && checkoutTotalBeforeWallet() > 0) {
            toast("Wallet មិនទាន់មាន Balance ឬ points ទេ");
            return;
        }
        renderCheckoutSummary();
    }

    setCheckoutBusy(true);
    try {
        if (getCheckoutPaymentTiming() === "now") {
            await placeOrderWithQR();
        } else {
            await placeOrder();
        }
    } finally {
        setCheckoutBusy(false);
    }
}

async function placeOrderWithQR() {
    if (!state.cart.length) {
        toast("Add food to cart before checkout");
        return;
    }
    if (state.bakongOrderId) {
        toast("Please scan or check the current QR payment first");
        return;
    }
    const formNode = document.querySelector("#checkoutForm");
    if (!formNode) {
        toast("Checkout form not found.");
        return;
    }
    const form = new FormData(formNode);
    const orderType = String(form.get("order_type") || "Delivery");
    const deliveryCheckout = orderType.trim().toLowerCase() === "delivery";
    const deliveryLocation = checkoutLocationPayload(form);
    const payload = {
        user_id: state.user?.id,
        email: deliveryCheckout ? form.get("email") || state.user?.email || "" : state.user?.email || "",
        customer_name: deliveryCheckout ? form.get("customer_name") || state.user?.name || "Guest" : state.user?.name || "Guest",
        phone: deliveryCheckout ? form.get("phone") || state.user?.phone || "" : "",
        address: deliveryCheckout ? form.get("address") || state.user?.address || "" : "",
        ...deliveryLocation,
        order_type: orderType,
        payment_method: "Bakong",
        coupon_code: checkoutCouponCode(),
        tip_amount: checkoutTipAmount(),
        table_number: form.get("table_number") || "",
        pickup_time: form.get("pickup_time") || "",
        items: orderPayloadItems(state.cart),
    };
    try {
        const data = await api("/orders", { method: "POST", body: JSON.stringify(payload) });
        const order = data.order;
        const payment = order.payment || {};
        
        if (payment.bakong_qr) {
            showBakongPayment(order);
            startBakongPolling(order.id);
            await loadWallet();
            await loadOrders();
            toast(`Scan QR to pay for order ${order.order_code}`);
        } else {
            const qrData = `ORDER:${order.order_code}|TOTAL:${order.total}|PHONE:${order.phone}`;
            const box = document.querySelector("#bakongPaymentBox");
            if (box) {
                state.bakongOrderId = order.id;
                state.bakongQr = qrData;
                box.hidden = false;
                document.querySelector("#bakongPaymentAmount").textContent = money(order.total);
                document.querySelector("#bakongQrImage").src = qrImageUrl(qrData);
                const loading = document.querySelector("#bakongQrLoading strong");
                if (loading) loading.textContent = "កំពុងរង់ចាំការទូទាត់...";
                setBakongStatus("Waiting", "");
            }
            startBakongPolling(order.id);
            await loadWallet();
            await loadOrders();
            toast(`Scan QR to pay for order ${order.order_code}`);
        }
    } catch (error) {
        toast(error.message);
    }
}

function addToCart(foodId) {
    const food = state.foods.find((item) => String(item.id) === String(foodId));
    if (!food) return;
    const nextItem = normalizeCartItem({
        food_id: food.id,
        food_name: food.name,
        base_price: Number(food.price),
        price: Number(food.price),
        option_total: 0,
        variation: "",
        options: {},
        addons: [],
        image: food.image,
        stock: food.stock,
        qty: 1,
    });
    const existing = state.cart.find((item) => cartItemKey(item) === cartItemKey(nextItem));
    const nextQty = existing ? existing.qty + 1 : 1;
    const foodQtyInCart = state.cart
        .filter((item) => String(item.food_id) === String(food.id))
        .reduce((sum, item) => sum + Number(item.qty || 0), 0);
    if (foodQtyInCart + 1 > Number(food.stock || 0)) {
        toast("Not enough stock for this item");
        return;
    }
    if (existing) {
        existing.qty = nextQty;
    } else {
        state.cart.push(nextItem);
    }
    saveCart();
    renderCart();
    toast(`${food.name} added to cart`);
}

function updateCartQty(itemKey, delta) {
    const item = state.cart.find((cartItem) => cartItemKey(cartItem) === String(itemKey));
    if (!item) return;
    const nextQty = item.qty + delta;
    if (nextQty < 1) {
        state.cart = state.cart.filter((cartItem) => cartItemKey(cartItem) !== String(itemKey));
    } else if (
        state.cart
            .filter((cartItem) => String(cartItem.food_id) === String(item.food_id) && cartItemKey(cartItem) !== String(itemKey))
            .reduce((sum, cartItem) => sum + Number(cartItem.qty || 0), 0) + nextQty <= Number(item.stock || 0)
    ) {
        item.qty = nextQty;
    } else {
        toast("Stock limit reached");
    }
    saveCart();
    renderCart();
    const cartModal = document.querySelector("#cartModal");
    if (!cartModal?.hasAttribute("hidden")) {
        renderCartModal();
    }
}

function renderCart() {
    const node = document.querySelector("#cartItems");
    renderCheckoutSummary();
    if (!node) return;
    if (!state.cart.length) {
        node.innerHTML = `<div class="empty">Your cart is empty.</div>`;
        if (state.checkoutStep === "info") showCheckoutStep("cart");
        return;
    }
    node.innerHTML = state.cart.map((item) => {
        const key = escapeHtml(cartItemKey(item));
        const optionText = itemOptionsText(item);
        return `
        <article class="cart-item">
            <img src="${item.image || fallbackImage(item.food_name)}" alt="${item.food_name}" onerror="this.src='${fallbackImage(item.food_name)}'">
            <div>
                <h3>${item.food_name}</h3>
                ${optionText ? `<span class="cart-item-options">${escapeHtml(optionText)}</span>` : ""}
                <p>${money(item.price)} x ${item.qty} = <strong>${money(item.price * item.qty)}</strong></p>
            </div>
            <div class="qty-control">
                <button class="qty-btn" type="button" title="Decrease" data-dec="${key}">-</button>
                <strong>${item.qty}</strong>
                <button class="qty-btn" type="button" title="Increase" data-inc="${key}">+</button>
            </div>
        </article>
    `;
    }).join("");
}

function openCartModal() {
    const modal = document.querySelector("#cartModal");
    if (!modal) return;
    renderCartModal();
    modal.hidden = false;
}

function closeCartModal() {
    const modal = document.querySelector("#cartModal");
    if (modal) modal.hidden = true;
}

function renderCartModal() {
    const node = document.querySelector("#cartModalItems");
    if (!node) return;
    if (!state.cart.length) {
        node.innerHTML = `<div class="empty">Your cart is empty.</div>`;
    } else {
        node.innerHTML = state.cart.map((item) => {
            const key = escapeHtml(cartItemKey(item));
            const optionText = itemOptionsText(item);
            return `
            <div class="cart-modal-item">
                <img src="${item.image || fallbackImage(item.food_name)}" alt="${item.food_name}" onerror="this.src='${fallbackImage(item.food_name)}'">
                <div>
                    <h3>${item.food_name}</h3>
                    ${optionText ? `<span class="cart-item-options">${escapeHtml(optionText)}</span>` : ""}
                    <p>${money(item.price)} x ${item.qty} = <strong>${money(item.price * item.qty)}</strong></p>
                </div>
                <div class="qty-control">
                    <button class="qty-btn" type="button" title="Decrease" data-cart-dec="${key}">-</button>
                    <strong>${item.qty}</strong>
                    <button class="qty-btn" type="button" title="Increase" data-cart-inc="${key}">+</button>
                </div>
            </div>
        `;
        }).join("");
    }
    const itemCount = cartItemCount();
    const subtotal = cartTotal();
    const delivery = deliveryFeeForItemCount(itemCount);
    const total = subtotal + delivery;
    const remaining = Math.max(configuredFreeDeliveryItemCount() - itemCount, 0);

    const promoText = document.querySelector("#cartModalPromoText");
    if (promoText) {
        if (!itemCount) {
            promoText.textContent = "បន្ថែមផលិតផល ដើម្បីចាប់ផ្តើមការបញ្ជាទិញ។";
        } else if (remaining > 0) {
            promoText.textContent = `បន្ថែម ${remaining} មុខទៀត ដើម្បីទទួលបាន Free Delivery។`;
        } else {
            promoText.textContent = "Free Delivery បានដោះសោសម្រាប់ការបញ្ជាទិញនេះ។";
        }
    }

    const itemCountNode = document.querySelector("#cartModalItemCount");
    const subtotalNode = document.querySelector("#cartModalSubtotal");
    const deliveryNode = document.querySelector("#cartModalDelivery");
    const totalNode = document.querySelector("#cartModalTotal");

    if (itemCountNode) itemCountNode.textContent = itemCount;
    if (subtotalNode) subtotalNode.textContent = money(subtotal);
    if (deliveryNode) deliveryNode.innerHTML = deliveryFeeSummaryHtml(delivery, itemCount, true);
    if (totalNode) totalNode.textContent = money(total);
}

function deliveryFeeForItemCount(count) {
    const freeItemCount = configuredFreeDeliveryItemCount();
    return count > 0 && freeItemCount && count < freeItemCount ? configuredDeliveryFee() : 0;
}

function setBakongStatus(text, className = "") {
    const status = document.querySelector("#bakongPaymentStatus");
    if (!status) return;
    status.textContent = text;
    status.className = `payment-status ${className}`.trim();
}

function clearBakongPolling() {
    window.clearInterval(state.bakongTimer);
    state.bakongTimer = null;
}

function hideBakongPayment() {
    clearBakongPolling();
    state.bakongOrderId = null;
    state.bakongQr = "";
    const box = document.querySelector("#bakongPaymentBox");
    if (box) box.hidden = true;
}

function clearCheckoutCart() {
    state.cart = [];
    state.appliedCoupon = null;
    saveCart();
    renderCart();
    document.querySelector("#checkoutForm")?.reset();
    updateCheckoutPaymentChoice();
    const couponInput = document.querySelector("#checkoutCouponInput");
    const couponStatus = document.querySelector("#couponStatus");
    const clearButton = document.querySelector("#clearCheckoutCouponBtn");
    if (couponInput) couponInput.value = "";
    if (couponStatus) {
        couponStatus.textContent = "";
        couponStatus.className = "coupon-status";
    }
    if (clearButton) clearButton.hidden = true;
    resetCheckoutLocationUi();
    showCheckoutStep("cart");
}

function showBakongPayment(order) {
    const payment = order.payment || {};
    if (!payment.bakong_qr) return;

    state.bakongOrderId = order.id;
    state.bakongQr = payment.bakong_qr;
    document.querySelector("#bakongPaymentBox").hidden = false;
    document.querySelector("#bakongPaymentAmount").textContent = money(payment.amount || order.total);
    document.querySelector("#bakongQrImage").src = qrImageUrl(payment.bakong_qr);
    const loading = document.querySelector("#bakongQrLoading strong");
    if (loading) loading.textContent = "កំពុងរង់ចាំការទូទាត់...";
    prepareBakongCheckButton(
        document.querySelector("#bakongPaymentBox"),
        "bakongManualCheckBtn",
        () => checkBakongPayment(order.id, true),
    );
    setBakongStatus(payment.payment_status === "Paid" ? "Paid" : "Waiting", payment.payment_status === "Paid" ? "paid" : "");
}

async function checkBakongPayment(orderId, showErrors = false) {
    try {
        const data = await api("/payments/bakong/check", {
            method: "POST",
            body: JSON.stringify({ order_id: orderId }),
        });
        if (data.paid) {
            clearBakongPolling();
            setBakongStatus("Paid", "paid");
            clearCheckoutCart();
            await loadWallet();
            await loadOrders();
            openPaymentSuccess(data.order);
            return true;
        }
        if (data.polling_paused) {
            clearBakongPolling();
            setBakongStatus(data.check_error || "Payment verification is temporarily paused", "error");
            return "paused";
        }
        setBakongStatus("Waiting");
        showBakongCheckButton("bakongManualCheckBtn", data.retry_after);
    } catch (error) {
        setBakongStatus(error.message || "Check failed", "error");
        if (showErrors) toast(error.message);
    }
    return false;
}

function startBakongPolling(orderId) {
    clearBakongPolling();
    state.bakongTimer = window.setTimeout(
        () => checkBakongPayment(orderId, true),
        AUTO_PAYMENT_CHECK_DELAY_MS,
    );
}

async function placeOrder() {
    if (!state.cart.length) {
        toast("Add food to cart before checkout");
        return;
    }
    const formNode = document.querySelector("#checkoutForm");
    if (!formNode) {
        toast("Checkout form not found.");
        return;
    }
    const form = new FormData(formNode);
    const isBakong = form.get("payment_method") === "Bakong";
    const orderType = String(form.get("order_type") || "Delivery");
    const deliveryCheckout = orderType.trim().toLowerCase() === "delivery";
    const deliveryLocation = checkoutLocationPayload(form);
    const payload = {
        user_id: state.user?.id,
        email: deliveryCheckout ? form.get("email") || state.user?.email || "" : state.user?.email || "",
        customer_name: deliveryCheckout ? form.get("customer_name") || state.user?.name || "Guest" : state.user?.name || "Guest",
        phone: deliveryCheckout ? form.get("phone") || state.user?.phone || "" : "",
        address: deliveryCheckout ? form.get("address") || state.user?.address || "" : "",
        ...deliveryLocation,
        order_type: orderType,
        payment_method: form.get("payment_method") || "Cash",
        coupon_code: checkoutCouponCode(),
        wallet_points_used: checkoutWalletPointsToUse(),
        tip_amount: checkoutTipAmount(),
        table_number: form.get("table_number") || "",
        pickup_time: form.get("pickup_time") || "",
        items: orderPayloadItems(state.cart),
    };
    try {
        const data = await api("/orders", { method: "POST", body: JSON.stringify(payload) });
        if (isBakong) {
            showBakongPayment(data.order);
            startBakongPolling(data.order.id);
            toast(`Scan Bakong QR for ${data.order.order_code}. Cart will clear after payment.`);
            return;
        }
        clearCheckoutCart();
        await loadWallet();
        await loadOrders();
        openPaymentSuccess(data.order);
    } catch (error) {
        toast(error.message);
    }
}

function toggleFavorite(foodId) {
    const id = String(foodId);
    const food = state.foods.find((item) => String(item.id) === id);
    if (!food) return;
    if (isFavorite(id)) {
        state.favorites = state.favorites.filter((favoriteId) => favoriteId !== id);
        toast(`${food.name} removed from favorites`);
    } else {
        state.favorites.push(id);
        toast(`${food.name} saved to favorites`);
    }
    saveFavorites();
    renderFoods();
    renderFavorites();
}

async function loadOrders(phone = "") {
    if (!currentUserId()) {
        state.orders = [];
        renderOrders();
        return [];
    }
    const query = phone ? `?phone=${encodeURIComponent(phone)}` : "";
    const data = await api(`/orders${query}`);
    state.orders = data.orders;
    renderOrders();
}

function renderOrders() {
    const node = document.querySelector("#orderList");
    if (!node) return;
    if (!state.orders.length) {
        node.innerHTML = `<div class="empty">No orders found.</div>`;
        return;
    }
    node.innerHTML = state.orders.map((order) => `
        <article class="order-card">
            <div class="order-head">
                <div>
                    <h3>${order.order_code}</h3>
                    <p>${order.customer_name} - ${order.phone}</p>
                </div>
                <span class="badge ${statusClass(order.status)}">${order.status}</span>
            </div>
            <p>${order.order_type}${order.address ? ` - ${order.address}` : ""}</p>
            <div class="food-meta">
                <span>${order.payment_method || "Cash"} / ${order.payment_status || "Pending"}</span>
                <strong>${money(order.total)}</strong>
            </div>
        </article>
    `).join("");
}

async function login(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
        const data = await api("/auth/login", {
            method: "POST",
            body: JSON.stringify({
                email: form.get("email"),
                password: form.get("password"),
            }),
        });
        state.user = data.user;
        localStorage.setItem("of_user", JSON.stringify(state.user));
        await loadCustomerStorage();
        accountLabel();
        toast("Logged in");
        return true;
    } catch (error) {
        toast(error.message);
        return false;
    }
}

async function register(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    if (password.length < 6) {
        toast("Password must be at least 6 characters");
        return;
    }
    try {
        const data = await api("/auth/register", {
            method: "POST",
            body: JSON.stringify({
                name: form.get("name"),
                email: form.get("email"),
                password: password,
            }),
        });
        toast(data.message || "OTP sent to your Gmail. Please verify to finish registration.");
        window.location.href = "/login";
    } catch (error) {
        toast(error.message);
    }
}

function handleGoogleLogin() {
    const params = new URLSearchParams(window.location.search);
    const userParam = params.get("user");
    if (userParam) {
        state.user = JSON.parse(decodeURIComponent(userParam));
        localStorage.setItem("of_user", JSON.stringify(state.user));
        window.location.href = "/";
    }
}

function wireEvents() {
    document.querySelectorAll("[data-view]").forEach((button) => {
        button.addEventListener("click", (event) => {
            event.preventDefault();
            if (button.dataset.view === "cart") {
                window.location.href = "/checkout.html";
                return;
            }
            state.selectedOffer = "all";
            state.foodPage = 1;
            state.favoritePage = 1;
            renderOfferFilterState();
            showView(button.dataset.view);
            renderFoods();
        });
    });

    document.querySelectorAll("[data-step-jump]").forEach((button) => {
        button.addEventListener("click", () => showCheckoutStep(button.dataset.stepJump));
    });

    document.querySelector("#homeBannerSlider")?.addEventListener("click", (event) => {
        const step = event.target.closest("[data-banner-step]");
        const dot = event.target.closest("[data-banner-dot]");
        if (step) {
            event.preventDefault();
            setHomeBannerSlide(state.bannerIndex + Number(step.dataset.bannerStep || 0));
            startHomeBannerTimer();
        }
        if (dot) {
            event.preventDefault();
            setHomeBannerSlide(Number(dot.dataset.bannerDot || 0));
            startHomeBannerTimer();
        }
    });

    document.querySelector(".category-list")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-category]");
        if (!button) return;
        state.selectedCategory = button.dataset.category;
        state.foodPage = 1;
        renderCategoryFilters();
        renderFoods();
    });

    document.querySelector(".speed-options")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-speed]");
        if (!button) return;
        state.selectedSpeed = button.dataset.speed;
        state.foodPage = 1;
        state.favoritePage = 1;
        renderSpeedFilterState();
        renderFoods();
        if (state.activeView === "favorites") renderFavorites();
    });

    document.querySelectorAll(".offer-nav-btn[data-offer]").forEach((button) => {
        button.addEventListener("click", () => {
            state.selectedOffer = button.dataset.offer;
            state.foodPage = 1;
            renderOfferFilterState();
            showView("menu");
            renderFoods();
        });
    });

    document.querySelector("#foodPagination")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-page]");
        if (!button) return;
        state.foodPage = Number(button.dataset.page || 1);
        renderFoods();
    });

    document.querySelector("#favoritePagination")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-page]");
        if (!button) return;
        state.favoritePage = Number(button.dataset.page || 1);
        renderFavorites();
    });

    document.querySelector("#foodGrid")?.addEventListener("click", (event) => {
        const favorite = event.target.closest("button[data-favorite]");
        if (favorite) {
            toggleFavorite(favorite.dataset.favorite);
            return;
        }
        const button = event.target.closest("button[data-add]");
        if (button) {
            addToCart(button.dataset.add);
            return;
        }
        const detail = event.target.closest("[data-detail]");
        if (detail) openFoodDetail(detail.dataset.detail);
    });

    document.querySelector("#favoriteGrid")?.addEventListener("click", (event) => {
        const favorite = event.target.closest("button[data-favorite]");
        if (favorite) {
            toggleFavorite(favorite.dataset.favorite);
            return;
        }
        const button = event.target.closest("button[data-add]");
        if (button) {
            addToCart(button.dataset.add);
            return;
        }
        const detail = event.target.closest("[data-detail]");
        if (detail) openFoodDetail(detail.dataset.detail);
    });

    document.querySelectorAll("#foodGrid, #favoriteGrid").forEach((grid) => {
        grid.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            const detail = event.target.closest("[data-detail]");
            if (!detail) return;
            event.preventDefault();
            openFoodDetail(detail.dataset.detail);
        });
    });

    document.querySelector("#cartItems")?.addEventListener("click", (event) => {
        const inc = event.target.closest("button[data-inc]");
        const dec = event.target.closest("button[data-dec]");
        if (inc) updateCartQty(inc.dataset.inc, 1);
        if (dec) updateCartQty(dec.dataset.dec, -1);
    });

    document.querySelector("#searchInput")?.addEventListener("input", (event) => {
        state.search = event.target.value;
        state.foodPage = 1;
        renderFoods();
    });

    window.addEventListener("resize", () => {
        window.clearTimeout(wireEvents.resizeTimer);
        wireEvents.resizeTimer = window.setTimeout(() => {
            renderFoods();
            if (state.activeView === "favorites") renderFavorites();
        }, 150);
    });

    document.querySelector("#checkoutForm")?.addEventListener("submit", (event) => {
        event.preventDefault();
        buyCartNow();
    });
    document.querySelector("#checkoutForm select[name='order_type']")?.addEventListener("change", updateCheckoutPaymentChoice);
    document.querySelectorAll(".checkout-page-body [data-order-type]").forEach((button) => {
        button.addEventListener("click", () => {
            const select = document.querySelector("#checkoutForm select[name='order_type']");
            const orderType = button.dataset.orderType || "Delivery";
            if (select) select.value = orderType;
            updateCheckoutPaymentChoice();
            if (orderType.trim().toLowerCase() === "dine in") {
                window.setTimeout(() => {
                    document.querySelector("#tableNumberField input")?.focus({ preventScroll: true });
                }, 0);
            }
        });
    });
    document.querySelector("#useCurrentLocationBtn")?.addEventListener("click", useCurrentCheckoutLocation);
    document.querySelector("#goCheckoutInfoBtn")?.addEventListener("click", () => showCheckoutStep("info"));
    document.querySelector("#backToCartStepBtn")?.addEventListener("click", () => showCheckoutStep("cart"));
    document.querySelector("#buyFreeDeliveryPassBtn")?.addEventListener("click", buyFreeDeliveryPass);
    document.querySelector("#applyCheckoutCouponBtn")?.addEventListener("click", applyCheckoutCoupon);
    document.querySelector("#clearCheckoutCouponBtn")?.addEventListener("click", () => clearCheckoutCoupon());
    document.querySelector("#checkoutCouponInput")?.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        applyCheckoutCoupon();
    });
    document.querySelector("#checkoutCouponInput")?.addEventListener("input", queueCheckoutCouponValidation);
    document.querySelector("#addMoreForDeliveryBtn")?.addEventListener("click", () => {
        window.location.href = "/";
    });
    document.querySelectorAll("#checkoutForm input[name='payment_timing']").forEach((input) => {
        input.addEventListener("change", updateCheckoutPaymentChoice);
    });
    document.querySelector("#copyBakongQrBtn")?.addEventListener("click", async () => {
        if (!state.bakongQr) return;
        try {
            await navigator.clipboard.writeText(state.bakongQr);
            toast("KHQR copied");
        } catch (error) {
            toast("Could not copy KHQR");
        }
    });
    document.querySelector("#confirmBakongPaidBtn")?.addEventListener("click", () => {
        if (!state.bakongOrderId) {
            toast("Create a QR payment first");
            return;
        }
        checkBakongPayment(state.bakongOrderId, true);
    });
    document.querySelector("#clearCartBtn")?.addEventListener("click", () => {
        state.cart = [];
        saveCart();
        renderCart();
        hideBakongPayment();
        showCheckoutStep("cart");
    });

    document.querySelectorAll("[data-close-cart-panel]").forEach((el) => {
        el.addEventListener("click", closeCartPanel);
    });

    document.querySelectorAll("[data-close-cart-modal]").forEach((el) => {
        el.addEventListener("click", closeCartModal);
    });

    document.querySelector("#cartModalItems")?.addEventListener("click", (event) => {
        const inc = event.target.closest("button[data-cart-inc]");
        const dec = event.target.closest("button[data-cart-dec]");
        if (inc) updateCartQty(inc.dataset.cartInc, 1);
        if (dec) updateCartQty(dec.dataset.cartDec, -1);
    });

    document.querySelector("#cartModalCheckoutBtn")?.addEventListener("click", () => {
        closeCartModal();
        openCartPanel("info");
    });

    document.querySelector("#cartModalClearBtn")?.addEventListener("click", () => {
        state.cart = [];
        saveCart();
        renderCartModal();
        closeCartModal();
    });

    document.querySelectorAll("[data-close-checkout-modal]").forEach((el) => {
        el.addEventListener("click", closeCheckoutModal);
    });

    document.querySelector("#backToCartModalBtn")?.addEventListener("click", () => {
        openCartModal();
    });

    document.querySelector("#checkoutModalForm")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        await buyNowFromModal();
    });

    document.querySelectorAll("#checkoutModalForm input[name='payment_timing']").forEach((input) => {
        input.addEventListener("change", updateCheckoutModalPaymentChoice);
    });

    document.querySelector("#checkoutModalCopyQrBtn")?.addEventListener("click", async () => {
        if (!state.cartModal.bakongQr) return;
        try {
            await navigator.clipboard.writeText(state.cartModal.bakongQr);
            toast("KHQR copied");
        } catch (error) {
            toast("Could not copy KHQR");
        }
    });

    document.querySelector("#checkoutModalConfirmPaidBtn")?.addEventListener("click", () => {
        if (!state.cartModal.bakongOrderId) {
            toast("Create a QR payment first");
            return;
        }
        checkCartModalBakongPayment(state.cartModal.bakongOrderId, true);
    });

    document.querySelector("#trackForm")?.addEventListener("submit", (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        loadOrders(form.get("phone"));
    });

    document.querySelector("#quickPayConfirmBtn")?.addEventListener("click", confirmQuickPay);
    document.querySelector("#quickPayMethod")?.addEventListener("change", () => {
        const box = document.querySelector("#quickPayBakongBox");
        if (box) box.hidden = true;
    });
    document.querySelectorAll("[data-close-modal]").forEach((el) => {
        el.addEventListener("click", closeQuickPayModal);
    });
}

function openCheckoutModal() {
    const modal = document.querySelector("#checkoutModal");
    if (!modal) return;
    renderCheckoutModal();
    modal.hidden = false;
}

function closeCheckoutModal() {
    const modal = document.querySelector("#checkoutModal");
    if (modal) modal.hidden = true;
    hideCheckoutModalBakong();
    clearCartModalBakongPolling();
}

function renderCheckoutModal() {
    const form = document.querySelector("#checkoutModalForm");
    if (form && state.user) {
        const nameInput = form.querySelector("input[name='customer_name']");
        const emailInput = form.querySelector("input[name='email']");
        const phoneInput = form.querySelector("input[name='phone']");
        const addressInput = form.querySelector("textarea[name='address']");
        if (nameInput && !nameInput.value) nameInput.value = state.user.name || "";
        if (emailInput && !emailInput.value) emailInput.value = state.user.email || "";
        if (phoneInput && !phoneInput.value) phoneInput.value = state.user.phone || "";
        if (addressInput && !addressInput.value) addressInput.value = state.user.address || "";
    }
}

function getCheckoutModalPaymentTiming() {
    return document.querySelector("#checkoutModalForm input[name='payment_timing']:checked")?.value || "delivery";
}

function updateCheckoutModalPaymentChoice() {
    const timing = getCheckoutModalPaymentTiming();
    const methodInput = document.querySelector("#checkoutModalPaymentMethod");
    if (methodInput) methodInput.value = timing === "now" ? "Bakong" : "Cash";
    const box = document.querySelector("#checkoutModalBakongBox");
    if (box) box.hidden = timing !== "now";
}

function hideCheckoutModalBakong() {
    const box = document.querySelector("#checkoutModalBakongBox");
    if (box) box.hidden = true;
    const status = document.querySelector("#checkoutModalBakongStatus");
    if (status) {
        status.textContent = "Waiting";
        status.className = "payment-status";
    }
}

function setCheckoutModalBakongStatus(text, className = "") {
    const status = document.querySelector("#checkoutModalBakongStatus");
    if (!status) return;
    status.textContent = text;
    status.className = `payment-status ${className}`.trim();
}

function showCheckoutModalBakong(order) {
    const payment = order.payment || {};
    if (!payment.bakong_qr) return;
    state.cartModal.bakongOrderId = order.id;
    state.cartModal.bakongQr = payment.bakong_qr;
    const box = document.querySelector("#checkoutModalBakongBox");
    if (box) box.hidden = false;
    document.querySelector("#checkoutModalBakongAmount").textContent = money(payment.amount || order.total);
    document.querySelector("#checkoutModalBakongQrImage").src = qrImageUrl(payment.bakong_qr);
    const loading = document.querySelector("#checkoutModalBakongLoading strong");
    if (loading) loading.textContent = "កំពុងរង់ចាំការទូទាត់...";
    prepareBakongCheckButton(box, "checkoutModalBakongCheckBtn", () => checkCartModalBakongPayment(order.id, true));
    setCheckoutModalBakongStatus(payment.payment_status === "Paid" ? "Paid" : "Waiting", payment.payment_status === "Paid" ? "paid" : "");
}

async function checkCartModalBakongPayment(orderId, showErrors = false) {
    try {
        const data = await api("/payments/bakong/check", {
            method: "POST",
            body: JSON.stringify({ order_id: orderId }),
        });
        if (data.paid) {
            clearCartModalBakongPolling();
            setCheckoutModalBakongStatus("Paid", "paid");
            state.cart = [];
            saveCart();
            renderCartModal();
            closeCheckoutModal();
            await loadMenu();
            await loadWallet();
            await loadOrders();
            openPaymentSuccess(data.order);
            return true;
        }
        if (data.polling_paused) {
            clearCartModalBakongPolling();
            setCheckoutModalBakongStatus(data.check_error || "Payment verification is temporarily paused", "error");
            return "paused";
        }
        setCheckoutModalBakongStatus("Waiting");
        showBakongCheckButton("checkoutModalBakongCheckBtn", data.retry_after);
    } catch (error) {
        setCheckoutModalBakongStatus(error.message || "Check failed", "error");
        if (showErrors) toast(error.message);
    }
    return false;
}

function clearCartModalBakongPolling() {
    window.clearInterval(state.cartModal.bakongTimer);
    state.cartModal.bakongTimer = null;
}

function startCartModalBakongPolling(orderId) {
    clearCartModalBakongPolling();
    state.cartModal.bakongTimer = window.setTimeout(
        () => checkCartModalBakongPayment(orderId, true),
        AUTO_PAYMENT_CHECK_DELAY_MS,
    );
}

async function buyNowFromModal() {
    if (!state.cart.length) {
        toast("Add items to cart first");
        return;
    }
    updateCheckoutModalPaymentChoice();
    const formNode = document.querySelector("#checkoutModalForm");
    if (!formNode) return;
    const form = new FormData(formNode);
    const isBakong = form.get("payment_method") === "Bakong";
    const payload = {
        user_id: state.user?.id,
        email: form.get("email") || state.user?.email || "",
        customer_name: form.get("customer_name") || state.user?.name || "Guest",
        phone: form.get("phone") || state.user?.phone || "",
        address: form.get("address") || state.user?.address || "",
        order_type: form.get("order_type") || "Delivery",
        payment_method: form.get("payment_method") || "Cash",
        coupon_code: "",
        items: orderPayloadItems(state.cart),
    };
    try {
        const data = await api("/orders", { method: "POST", body: JSON.stringify(payload) });
        if (isBakong) {
            showCheckoutModalBakong(data.order);
            startCartModalBakongPolling(data.order.id);
            await loadMenu();
            await loadOrders();
            toast(`Scan Bakong QR for ${data.order.order_code}.`);
        } else {
            state.cart = [];
            saveCart();
            renderCartModal();
            closeCheckoutModal();
            await loadWallet();
            await loadOrders();
            openPaymentSuccess(data.order);
        }
    } catch (error) {
        toast(error.message);
    }
}

async function init() {
    setupHomepageInitialLoader();
    if (window.location.pathname.startsWith("/login")) handleGoogleLogin();
    accountLabel();
    await loadCustomerStorage();
    await loadPublicSettings();
    await loadWallet();
    startCustomerNotificationPolling();
    saveCart({ sync: false });
    saveFavorites({ sync: false });

    wireEvents();
    renderSpeedFilterState();
    renderOfferFilterState();
    updateCheckoutPaymentChoice();
    if (document.querySelector("#cartItems")) {
        renderCart();
        showCheckoutStep("cart");
    }

    if (views.menu) {
        try {
            if (window.location.hash === "#cart") {
                window.location.replace("/checkout.html");
                return;
            }
            await loadMenu();
            await loadOrders();
            const requestedView = new URLSearchParams(window.location.search).get("view");
            if (views[requestedView]) showView(requestedView);
        } catch (error) {
            toast(error.message);
        } finally {
            hideHomepageInitialLoader();
        }
    }
}

init()
    .catch((error) => {
        console.error("Customer page initialization failed:", error);
        toast(error.message || "មិនអាចទាញយកទិន្នន័យបានទេ");
    })
    .finally(hideHomepageInitialLoader);

function customerRealtimeUserId() {
    return String(state.user?.id || state.user?._id || state.user?.user_id || "").trim();
}

function customerNotificationSoundAllowed(data = {}) {
    const wantsSound = data.sound === true || data.sound === "true" || data.sound === 1;
    const status = String(data.status || "").trim().toLowerCase();
    return wantsSound
        && data.type === "order_updated"
        && ["arrived", "delivered", "completed"].includes(status);
}

function playKhmerVoiceNotification({ file, text, rate = 0.78 } = {}) {
    const playFallbackBeep = () => {
        const audio = new Audio("/static/audio/notification.ogg");
        audio.volume = 1;
        audio.play().catch(() => {
            try {
                const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
                if (AudioContextCtor && !customerVoiceAudioContext) customerVoiceAudioContext = new AudioContextCtor();
                const context = customerVoiceAudioContext;
                if (!context) return;
                if (context.state === "suspended" && customerVoiceAudioUnlocked) context.resume().catch(() => {});
                const oscillator = context.createOscillator();
                const gain = context.createGain();
                oscillator.type = "sine";
                oscillator.frequency.setValueAtTime(760, context.currentTime);
                oscillator.frequency.exponentialRampToValueAtTime(520, context.currentTime + 0.18);
                gain.gain.setValueAtTime(0.0001, context.currentTime);
                gain.gain.exponentialRampToValueAtTime(0.16, context.currentTime + 0.02);
                gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.34);
                oscillator.connect(gain);
                gain.connect(context.destination);
                oscillator.start();
                oscillator.stop(context.currentTime + 0.36);
            } catch (error) {
                console.warn("Customer fallback sound failed:", error);
            }
        });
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

function setupCustomerWebSocket() {
    if (!state.user) return; // Only connect if user is logged in
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
        role: "customer",
        user_id: customerRealtimeUserId(),
        name: state.user?.name || state.user?.email || "",
    });
    params.set('token', localStorage.getItem('of_access_token') || '');
    const wsUrl = protocol + '//' + window.location.host + '/ws?' + params.toString();
    let ws = new WebSocket(wsUrl);

    ws.onmessage = function(event) {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'order_updated') {
                if (customerNotificationSoundAllowed(data)) playNotificationSound(data);
                toast('Order ' + (data.order_code || 'status') + ' Updated to: ' + data.status);
                if (typeof loadUserHistory === 'function') loadUserHistory();
            }
        } catch (e) {
            console.error('WS message error', e);
        }
    };

    ws.onclose = function() {
        setTimeout(setupCustomerWebSocket, 5000);
    };
}

function playNotificationSound() {
    playKhmerVoiceNotification({
        file: "/static/audio/customer-delivery-arrived-km.ogg?v=ratan-male-2",
        text: "អ្នកដឹកបានមកដល់ហើយ!",
        rate: 0.75,
    });
}

document.addEventListener('DOMContentLoaded', () => {
    setupCustomerWebSocket();
});

