(function () {
    const API = "/api";
    const POLL_MS = 8000;
    const DELIVERED_STATUSES = new Set(["Arrived", "Delivered", "Completed"]);
    const ARRIVAL_VOICE_FILE = "/static/audio/customer-delivery-arrived-km.ogg?v=ratan-male-3";
    const FALLBACK_SOUND_FILE = "/static/audio/notification.ogg";
    let timer = 0;
    let activeBanner = null;
    let activeOrder = null;
    let previouslyFocused = null;
    let arrivalAudioContext = null;
    let arrivalAudioUnlocked = false;

    function unlockDeliveryArrivalAudio() {
        arrivalAudioUnlocked = true;
        try {
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (AudioContextCtor && !arrivalAudioContext) arrivalAudioContext = new AudioContextCtor();
            if (arrivalAudioContext?.state === "suspended") arrivalAudioContext.resume().catch(() => {});
            window.speechSynthesis?.getVoices?.();
        } catch (error) {
            console.warn("Delivery arrival audio unlock failed:", error);
        }
    }

    ["pointerdown", "keydown", "touchstart"].forEach((eventName) => {
        window.addEventListener(eventName, unlockDeliveryArrivalAudio, { once: true, passive: true });
    });

    function preloadDeliveryArrivalAudio() {
        [ARRIVAL_VOICE_FILE, FALLBACK_SOUND_FILE].forEach((src) => {
            try {
                const audio = new Audio(src);
                audio.preload = "auto";
                audio.load();
            } catch (error) {
                // Preload is a best-effort hint only.
            }
        });
    }

    function playDeliveryArrivalFallback() {
        try {
            const audio = new Audio(FALLBACK_SOUND_FILE);
            audio.volume = 1;
            audio.play().catch(() => {
                try {
                    const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
                    if (AudioContextCtor && !arrivalAudioContext) arrivalAudioContext = new AudioContextCtor();
                    const context = arrivalAudioContext;
                    if (!context) return;
                    if (context.state === "suspended" && arrivalAudioUnlocked) context.resume().catch(() => {});
                    const oscillator = context.createOscillator();
                    const gain = context.createGain();
                    oscillator.type = "sine";
                    oscillator.frequency.setValueAtTime(760, context.currentTime);
                    oscillator.frequency.exponentialRampToValueAtTime(520, context.currentTime + 0.2);
                    gain.gain.setValueAtTime(0.0001, context.currentTime);
                    gain.gain.exponentialRampToValueAtTime(0.18, context.currentTime + 0.02);
                    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.42);
                    oscillator.connect(gain);
                    gain.connect(context.destination);
                    oscillator.start();
                    oscillator.stop(context.currentTime + 0.44);
                } catch (error) {
                    console.warn("Delivery fallback beep failed:", error);
                }
            });
        } catch (error) {
            console.warn("Delivery fallback sound failed:", error);
        }
    }

    function playDeliveryArrivalVoice(order) {
        const soundKey = `of_delivery_arrival_sound_${orderSeenKey(order)}`;
        if (sessionStorage.getItem(soundKey) === "1") return;
        sessionStorage.setItem(soundKey, "1");

        const playVoiceFile = () => {
            let didFallback = false;
            const fallback = () => {
                if (didFallback) return;
                didFallback = true;
                playDeliveryArrivalFallback();
            };
            try {
                const audio = new Audio(ARRIVAL_VOICE_FILE);
                audio.preload = "auto";
                audio.volume = 1;
                audio.playbackRate = 0.9;
                audio.addEventListener("error", fallback, { once: true });
                audio.play().catch(fallback);
            } catch (error) {
                fallback();
            }
        };

        if (!window.fetch) {
            playVoiceFile();
            return;
        }

        fetch(ARRIVAL_VOICE_FILE, { method: "HEAD", cache: "no-store" })
            .then((response) => {
                if (response.ok) playVoiceFile();
                else playDeliveryArrivalFallback();
            })
            .catch(playDeliveryArrivalFallback);
    }

    function ensureStyles() {
        if (document.querySelector("#deliveryArrivalAlertStyles")) return;
        const style = document.createElement("style");
        style.id = "deliveryArrivalAlertStyles";
        style.textContent = `
            .delivery-arrival-overlay{position:fixed;inset:0;z-index:3000;display:grid;place-items:center;padding:18px;background:rgba(15,23,42,.46);opacity:0;pointer-events:none;transition:opacity .18s ease;font-family:'Battambang',system-ui,sans-serif}
            .delivery-arrival-overlay.show{opacity:1;pointer-events:auto}
            .delivery-arrival-alert{width:min(430px,100%);display:grid;justify-items:center;text-align:center;gap:14px;border:1px solid #bbf7d0;border-radius:8px;padding:24px;color:#14532d;background:#f0fdf4;box-shadow:0 24px 70px rgba(15,23,42,.28);transform:translateY(14px) scale(.98);transition:transform .18s ease}
            .delivery-arrival-overlay.show .delivery-arrival-alert{transform:translateY(0) scale(1)}
            .delivery-arrival-icon{width:64px;height:64px;display:grid;place-items:center;border-radius:999px;color:#fff;background:#16a34a;font-size:28px}
            .delivery-arrival-copy{display:grid;gap:8px}.delivery-arrival-copy strong{color:#14532d;font-size:22px}.delivery-arrival-copy span,.delivery-arrival-copy small{color:#166534;font-size:14px;font-weight:800;line-height:1.45}
            .delivery-arrival-close{min-width:120px;min-height:42px;border:0;border-radius:8px;padding:0 18px;color:#fff;background:#16a34a;font-weight:900;cursor:pointer}.delivery-arrival-close:hover{background:#15803d}
        `;
        document.head.appendChild(style);
    }

    function currentUser() {
        try {
            return JSON.parse(localStorage.getItem("of_user") || "null");
        } catch (error) {
            return null;
        }
    }

    function escapeHtml(value) {
        return String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    async function api(path, options = {}) {
        const headers = { ...(options.headers || {}) };
        const token = localStorage.getItem("of_access_token");
        if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
        if (!(options.body instanceof FormData)) {
            headers["Content-Type"] = "application/json";
        }
        const response = await fetch(`${API}${path}`, {
            headers,
            ...options,
        });
        const text = await response.text();
        let data = {};
        try {
            data = text ? JSON.parse(text) : {};
        } catch (error) {
            throw new Error("Server returned an invalid response");
        }
        if (!response.ok || data.success === false) {
            throw new Error(data.error || data.detail || "Request failed");
        }
        return data;
    }

    function orderSeenKey(order) {
        return `of_delivery_arrival_seen_${order.id || order._id}_${order.status}_${order.updated_at || ""}`;
    }

    function orderIdentifier(order) {
        return order?.id || order?._id || "";
    }

    function reviewSentKey(order) {
        return `of_delivery_review_sent_${orderIdentifier(order)}`;
    }

    function statusKey(order) {
        return `of_delivery_last_status_${orderIdentifier(order)}`;
    }

    function isDelivered(order) {
        return DELIVERED_STATUSES.has(String(order?.status || ""));
    }

    function rememberStatus(order) {
        if (!orderIdentifier(order)) return "";
        const key = statusKey(order);
        const previous = localStorage.getItem(key) || "";
        localStorage.setItem(key, String(order.status || ""));
        return previous;
    }

    function shouldNotify(order) {
        if (!isDelivered(order)) {
            rememberStatus(order);
            return false;
        }
        const previous = rememberStatus(order);
        if (localStorage.getItem(orderSeenKey(order)) === "1") return false;
        if (localStorage.getItem(reviewSentKey(order)) === "1") return false;
        return previous !== String(order.status || "") || !previous;
    }

    function closeBanner(order) {
        if (order) localStorage.setItem(orderSeenKey(order), "1");
        activeBanner?.classList.remove("show");
        window.setTimeout(() => activeBanner?.remove(), 220);
        activeBanner = null;
    }

    function showArrivalMessage(order) {
        ensureStyles();
        if (activeBanner) activeBanner.remove();
        const orderCode = order.order_code || order.id || "";
        const address = order.address ? `<small>ទីតាំង: ${escapeHtml(order.address)}</small>` : "";
        const banner = document.createElement("div");
        banner.className = "delivery-arrival-overlay";
        banner.setAttribute("role", "dialog");
        banner.setAttribute("aria-modal", "true");
        banner.setAttribute("aria-live", "polite");
        banner.innerHTML = `
            <div class="delivery-arrival-alert">
                <div class="delivery-arrival-icon"><i class="fas fa-circle-check" aria-hidden="true"></i></div>
                <div class="delivery-arrival-copy">
                    <strong>ការដឹកបានមកដល់</strong>
                    <span>Order ${escapeHtml(orderCode)} បានដឹកជូនដល់ទីតាំងរបស់អ្នកហើយ។</span>
                    ${address}
                </div>
                <button class="delivery-arrival-close" type="button">OK</button>
            </div>
        `;
        document.body.appendChild(banner);
        activeBanner = banner;
        window.requestAnimationFrame(() => banner.classList.add("show"));
        playDeliveryArrivalVoice(order);
        banner.querySelector(".delivery-arrival-close")?.addEventListener("click", () => closeBanner(order));
    }

    function ensureBlockingStyles() {
        ensureStyles();
        if (document.querySelector("#deliveryArrivalBlockingStyles")) return;
        const style = document.createElement("style");
        style.id = "deliveryArrivalBlockingStyles";
        style.textContent = `
            body.delivery-arrival-locked{overflow:hidden}
            .delivery-arrival-overlay{z-index:99999;background:rgba(15,23,42,.58)}
            .delivery-arrival-alert{width:min(560px,100%);max-height:92vh;overflow:auto;align-items:stretch;text-align:left;box-shadow:0 24px 70px rgba(15,23,42,.34)}
            .delivery-arrival-alert .delivery-arrival-icon{margin-inline:auto}
            .delivery-arrival-copy{text-align:center}
            .delivery-review-form{width:100%;display:grid;gap:12px;margin-top:4px}
            .delivery-rating-row{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap;color:#166534;font-size:13px;font-weight:900}
            .delivery-rating-stars{display:inline-flex;gap:5px}
            .delivery-rating-star{width:36px;height:36px;border:1px solid #bbf7d0;border-radius:8px;color:#94a3b8;background:#fff;cursor:pointer;font-size:17px}
            .delivery-rating-star.active{color:#f59e0b;border-color:#facc15;background:#fffbeb}
            .delivery-tip-choice{display:grid;gap:8px;border:1px solid #bbf7d0;border-radius:8px;padding:10px;background:#f7fee7}
            .delivery-tip-choice strong{color:#14532d;font-size:13px;text-align:center}
            .delivery-tip-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) minmax(92px,1.15fr);gap:8px}
            .delivery-tip-chip{min-height:38px;border:1px solid #86efac;border-radius:8px;color:#14532d;background:#fff;font-weight:900;cursor:pointer}
            .delivery-tip-chip.active,.delivery-tip-chip:hover{color:#fff;border-color:#16a34a;background:#16a34a}
            .delivery-tip-custom{min-height:38px;display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:7px;border:1px solid #86efac;border-radius:8px;padding:0 9px;color:#166534;background:#fff;font-size:12px;font-weight:900}
            .delivery-tip-custom input{min-width:0;width:100%;border:0;outline:0;background:transparent;color:#14532d;font:inherit}
            .delivery-review-form textarea{width:100%;min-height:82px;resize:vertical;border:1px solid #bbf7d0;border-radius:8px;padding:10px 12px;color:#172335;background:#fff;font:inherit;line-height:1.45}
            .delivery-review-form textarea:focus{border-color:#16a34a;box-shadow:0 0 0 3px rgba(22,163,74,.16);outline:none}
            .delivery-review-upload{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;border:1px dashed #86efac;border-radius:8px;padding:10px;background:#f7fee7}
            .delivery-review-upload label{display:inline-flex;align-items:center;gap:8px;min-height:36px;border:1px solid #bbf7d0;border-radius:8px;padding:0 12px;color:#14532d;background:#fff;font-weight:900;cursor:pointer}
            .delivery-review-upload input{display:none}
            .delivery-review-file{min-width:0;color:#166534;font-size:12px;font-weight:800;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
            .delivery-review-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:2px}
            .delivery-review-send,.delivery-arrival-close{flex:1;min-height:42px;border:0;border-radius:8px;padding:0 16px;font-weight:900;cursor:pointer}
            .delivery-review-send{color:#fff;background:#e9151f}.delivery-review-send:hover,.delivery-review-send:focus-visible{background:#bd0f18;outline:3px solid rgba(233,21,31,.18);outline-offset:3px}
            .delivery-review-send:disabled{background:#94a3b8;cursor:wait}
            .delivery-review-error{min-height:18px;color:#b91c1c;font-size:12px;font-weight:900;text-align:center}
            .delivery-arrival-close:hover,.delivery-arrival-close:focus-visible{background:#15803d;outline:3px solid rgba(22,163,74,.25);outline-offset:3px}
        `;
        document.head.appendChild(style);
    }

    function focusableElements() {
        if (!activeBanner) return [];
        return [...activeBanner.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")]
            .filter((element) => !element.disabled && element.offsetParent !== null);
    }

    function trapBlockingModalKeys(event) {
        if (!activeBanner) return;
        if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (event.key !== "Tab") return;

        const focusable = focusableElements();
        if (!focusable.length) {
            event.preventDefault();
            return;
        }

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    function closeBlockingArrivalMessage(order) {
        if (order) localStorage.setItem(orderSeenKey(order), "1");
        const banner = activeBanner;
        activeBanner?.classList.remove("show");
        window.setTimeout(() => banner?.remove(), 220);
        activeBanner = null;
        activeOrder = null;
        document.body.classList.remove("delivery-arrival-locked");
        if (previouslyFocused && document.contains(previouslyFocused)) {
            previouslyFocused.focus({ preventScroll: true });
        }
        previouslyFocused = null;
    }

    function setDeliveryRating(container, rating) {
        container.dataset.rating = String(rating);
        container.querySelectorAll(".delivery-rating-star").forEach((button) => {
            const value = Number(button.dataset.ratingValue || 0);
            button.classList.toggle("active", value <= rating);
            button.setAttribute("aria-pressed", String(value <= rating));
        });
    }

    function bindDeliveryRating(form) {
        const stars = form.querySelector(".delivery-rating-stars");
        stars?.addEventListener("click", (event) => {
            const button = event.target.closest(".delivery-rating-star");
            if (!button) return;
            setDeliveryRating(stars, Number(button.dataset.ratingValue || 0));
            form.querySelector(".delivery-review-error").textContent = "";
        });

        form.querySelector("input[name='image']")?.addEventListener("change", (event) => {
            const file = event.currentTarget.files?.[0];
            const label = form.querySelector(".delivery-review-file");
            if (label) label.textContent = file ? file.name : "មិនទាន់ជ្រើសរូប";
        });

        form.querySelectorAll(".delivery-tip-chip").forEach((button) => {
            button.addEventListener("click", () => {
                form.querySelectorAll(".delivery-tip-chip").forEach((chip) => chip.classList.remove("active"));
                button.classList.add("active");
                const input = form.querySelector("input[name='tip_amount']");
                const custom = form.querySelector("input[name='custom_tip']");
                if (input) input.value = String(button.dataset.tip || 0);
                if (custom) custom.value = "";
            });
        });

        form.querySelector("input[name='custom_tip']")?.addEventListener("input", (event) => {
            form.querySelectorAll(".delivery-tip-chip").forEach((chip) => chip.classList.remove("active"));
            const input = form.querySelector("input[name='tip_amount']");
            if (input) input.value = String(event.currentTarget.value || 0);
        });
    }

    async function submitDeliveryReview(event, order) {
        event.preventDefault();
        const form = event.currentTarget;
        const stars = form.querySelector(".delivery-rating-stars");
        const error = form.querySelector(".delivery-review-error");
        const submit = form.querySelector(".delivery-review-send");
        const rating = Number(stars?.dataset.rating || 0);
        const orderId = orderIdentifier(order);

        if (!rating) {
            error.textContent = "សូមជ្រើសរើសពិន្ទុ Rating មុនបញ្ជូន។";
            return;
        }

        if (!orderId) {
            error.textContent = "រកមិនឃើញលេខ Order សម្រាប់ផ្ញើមតិ។";
            return;
        }

        const formData = new FormData();
        const user = currentUser();
        const comment = form.querySelector("textarea[name='comment']")?.value || "";
        const imageFile = form.querySelector("input[name='image']")?.files?.[0];
        const tipAmount = Math.min(Math.max(Number(form.querySelector("input[name='tip_amount']")?.value || 0), 0), 100);
        formData.append("review_type", "delivery");
        formData.append("order_id", orderId);
        formData.append("rating", String(rating));
        formData.append("tip_amount", String(Number.isFinite(tipAmount) ? tipAmount : 0));
        if (user?.id) formData.append("user_id", user.id);
        if (comment.trim()) formData.append("comment", comment.trim());
        if (imageFile) formData.append("image", imageFile);

        submit.disabled = true;
        submit.textContent = "កំពុងផ្ញើ...";
        error.textContent = "";

        try {
            await api("/reviews", { method: "POST", body: formData });
            localStorage.setItem(reviewSentKey(order), "1");
            closeBlockingArrivalMessage(order);
        } catch (reviewError) {
            error.textContent = reviewError.message || "មិនអាចផ្ញើមតិបានទេ។";
            submit.disabled = false;
            submit.textContent = "Send";
        }
    }

    function showBlockingArrivalMessage(order) {
        ensureBlockingStyles();
        if (activeBanner && activeOrder && orderSeenKey(activeOrder) === orderSeenKey(order)) return;
        if (activeBanner) activeBanner.remove();

        const orderCode = order.order_code || order.id || "";
        const address = order.address ? `<small>ទីតាំង: ${escapeHtml(order.address)}</small>` : "";
        const orderId = orderIdentifier(order);
        const banner = document.createElement("div");
        banner.className = "delivery-arrival-overlay";
        banner.setAttribute("role", "alertdialog");
        banner.setAttribute("aria-modal", "true");
        banner.setAttribute("aria-labelledby", "deliveryArrivalTitle");
        banner.setAttribute("aria-describedby", "deliveryArrivalMessage deliveryArrivalReviewHelp");
        banner.innerHTML = `
            <div class="delivery-arrival-alert" tabindex="-1">
                <div class="delivery-arrival-icon"><i class="fas fa-circle-check" aria-hidden="true"></i></div>
                <div class="delivery-arrival-copy">
                    <strong id="deliveryArrivalTitle">ការដឹកបានមកដល់</strong>
                    <span id="deliveryArrivalMessage">Order ${escapeHtml(orderCode)} បានដឹកជូនដល់ទីតាំងរបស់អ្នកហើយ។</span>
                    ${address}
                </div>
                <form class="delivery-review-form">
                    <div class="delivery-rating-row" id="deliveryArrivalReviewHelp">
                        <span>ពិន្ទុ (Rating)</span>
                        <div class="delivery-rating-stars" data-rating="0" aria-label="Rating">
                            ${[1, 2, 3, 4, 5].map((value) => `
                                <button class="delivery-rating-star" type="button" data-rating-value="${value}" aria-pressed="false" aria-label="${value} stars">
                                    <i class="fas fa-star" aria-hidden="true"></i>
                                </button>
                            `).join("")}
                        </div>
                    </div>
                    <div class="delivery-tip-choice">
                        <strong>Tip អ្នកដឹក</strong>
                        <div class="delivery-tip-row">
                            <button class="delivery-tip-chip active" type="button" data-tip="0">$0</button>
                            <button class="delivery-tip-chip" type="button" data-tip="0.5">$0.50</button>
                            <button class="delivery-tip-chip" type="button" data-tip="1">$1</button>
                            <label class="delivery-tip-custom">
                                <span>Custom</span>
                                <input name="custom_tip" type="number" min="0" max="100" step="0.1" placeholder="0.00">
                            </label>
                        </div>
                        <input name="tip_amount" type="hidden" value="0">
                    </div>
                    <textarea name="comment" placeholder="សរសេរមតិរបស់អ្នកក្រោយពេលទទួលបានម្ហូប..."></textarea>
                    <div class="delivery-review-upload">
                        <label>
                            <i class="fas fa-camera" aria-hidden="true"></i>
                            <span>Upload រូប</span>
                            <input type="file" name="image" accept="image/png, image/jpeg, image/webp">
                        </label>
                        <span class="delivery-review-file">មិនទាន់ជ្រើសរូប</span>
                    </div>
                    <div class="delivery-review-error" aria-live="polite"></div>
                    <div class="delivery-review-actions">
                        <button class="delivery-review-send" type="submit">Send</button>
                        <button class="delivery-arrival-close" type="button">OK</button>
                    </div>
                </form>
                <a href="/review.html?order_id=${encodeURIComponent(orderId)}" style="color:#166534;font-size:12px;font-weight:900;text-align:center;text-decoration:none;">មើល form review ពេញ</a>
            </div>
        `;
        banner.addEventListener("click", (event) => {
            if (event.target === banner) {
                event.preventDefault();
                event.stopPropagation();
            }
        });

        previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        document.body.classList.add("delivery-arrival-locked");
        document.body.appendChild(banner);
        activeBanner = banner;
        activeOrder = order;
        window.requestAnimationFrame(() => {
            banner.classList.add("show");
            banner.querySelector(".delivery-rating-star")?.focus({ preventScroll: true });
        });
        playDeliveryArrivalVoice(order);
        const form = banner.querySelector(".delivery-review-form");
        if (form) {
            bindDeliveryRating(form);
            form.addEventListener("submit", (event) => submitDeliveryReview(event, order));
        }
        banner.querySelector(".delivery-arrival-close")?.addEventListener("click", () => closeBlockingArrivalMessage(order));
    }

    async function fetchCandidateOrders() {
        const params = new URLSearchParams(window.location.search);
        const ids = new Set();
        const urlOrderId = params.get("order_id");
        const lastOrderId = localStorage.getItem("of_last_success_order_id");
        if (urlOrderId) ids.add(urlOrderId);
        if (lastOrderId) ids.add(lastOrderId);

        const orders = [];
        await Promise.all([...ids].map(async (id) => {
            try {
                const data = await api(`/orders/${encodeURIComponent(id)}`);
                if (data.order) orders.push(data.order);
            } catch (error) {
                // Ignore missing old orders.
            }
        }));

        const user = currentUser();
        if (user?.id) {
            try {
                const data = await api(`/orders/user/${encodeURIComponent(user.id)}`);
                orders.push(...(data.orders || []).slice(0, 5));
            } catch (error) {
                // User orders are optional for guest checkout pages.
            }
        }

        return orders;
    }

    async function checkDeliveryArrival() {
        if (activeBanner) return;
        const orders = await fetchCandidateOrders();
        const deliveredOrder = orders.find((order) => shouldNotify(order));
        if (!deliveredOrder) return;
        showBlockingArrivalMessage(deliveredOrder);
    }

    function initDeliveryArrivalAlert() {
        preloadDeliveryArrivalAudio();
        if (document.body.dataset.deliveryArrivalTrapBound !== "true") {
            document.body.dataset.deliveryArrivalTrapBound = "true";
            document.addEventListener("keydown", trapBlockingModalKeys, true);
        }
        checkDeliveryArrival().catch(() => {});
        window.clearInterval(timer);
        timer = window.setInterval(() => {
            checkDeliveryArrival().catch(() => {});
        }, POLL_MS);
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initDeliveryArrivalAlert);
    } else {
        initDeliveryArrivalAlert();
    }
})();
