(function () {
    "use strict";

    const selectors = {
        widget: "ofCustomerLiveRealtime",
        style: "ofCustomerLiveRealtimeStyles",
        toastRegion: "ofCustomerLiveToastRegion",
    };

    const state = {
        user: readUser(),
        ws: null,
        reconnectTimer: null,
        reconnectAttempt: 0,
        audioContext: null,
        audioUnlocked: false,
        open: false,
        unread: 0,
        orders: [],
        messages: [],
        seenMessageIds: new Set(),
        activeOrderId: initialOrderId(),
        activeOrderCode: "",
        target: "admin",
        loadingMessages: false,
    };

    function readUser() {
        try {
            return JSON.parse(localStorage.getItem("of_user") || "null");
        } catch (error) {
            return null;
        }
    }

    function userId() {
        return String(state.user?.id || state.user?._id || "").trim();
    }

    function userName() {
        return String(state.user?.name || state.user?.email || "Customer").trim();
    }

    function initialOrderId() {
        const params = new URLSearchParams(window.location.search);
        return String(
            params.get("order_id")
            || params.get("order")
            || localStorage.getItem("of_last_success_order_id")
            || ""
        ).trim();
    }

    function escapeHtml(value) {
        return String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function compactText(value, fallback = "") {
        return String(value || fallback || "").replace(/\s+/g, " ").trim();
    }

    function formatTime(value) {
        const date = value ? new Date(value) : new Date();
        if (Number.isNaN(date.getTime())) return "";
        return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    }

    function normalizeRole(role) {
        const value = String(role || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
        if (value === "delivery-staff" || value === "driver") return "delivery";
        if (value === "resturante" || value === "resturate") return "restaurant";
        return value || "customer";
    }

    function canUseFontAwesome() {
        return Boolean(document.querySelector('link[href*="font-awesome"], link[href*="fontawesome"]'));
    }

    function icon(name) {
        if (!canUseFontAwesome()) return "";
        return `<i class="fas ${name}" aria-hidden="true"></i>`;
    }

    function injectStyles() {
        if (document.getElementById(selectors.style)) return;
        const style = document.createElement("style");
        style.id = selectors.style;
        style.textContent = `
            :root {
                --of-live-green: #188451;
                --of-live-green-dark: #10643d;
                --of-live-red: #c70f18;
                --of-live-ink: #172335;
                --of-live-muted: #64748b;
                --of-live-line: #e5e7eb;
                --of-live-soft: #f7faf8;
                --of-live-panel: #ffffff;
            }
            .of-live-toast-region {
                position: fixed;
                right: 16px;
                bottom: 96px;
                z-index: 10020;
                display: grid;
                width: min(360px, calc(100vw - 24px));
                gap: 8px;
                pointer-events: none;
            }
            .of-live-toast {
                display: grid;
                grid-template-columns: auto minmax(0, 1fr) auto;
                align-items: start;
                gap: 10px;
                padding: 11px 12px;
                border: 1px solid rgba(24, 132, 81, 0.24);
                border-left: 4px solid var(--of-live-green);
                border-radius: 8px;
                color: var(--of-live-ink);
                background: rgba(255, 255, 255, 0.98);
                box-shadow: 0 18px 42px rgba(15, 23, 42, 0.16);
                font-family: inherit;
                pointer-events: auto;
                animation: ofLiveToastIn 180ms ease-out;
            }
            .of-live-toast strong,
            .of-live-toast span,
            .of-live-toast small {
                min-width: 0;
            }
            .of-live-toast strong {
                display: block;
                overflow: hidden;
                font-size: 13px;
                font-weight: 900;
                line-height: 1.35;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .of-live-toast span {
                display: block;
                overflow: hidden;
                margin-top: 2px;
                color: var(--of-live-muted);
                font-size: 12px;
                font-weight: 700;
                line-height: 1.45;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .of-live-toast-icon {
                display: grid;
                place-items: center;
                width: 28px;
                height: 28px;
                border-radius: 8px;
                color: var(--of-live-green-dark);
                background: #eaf7ef;
                font-size: 13px;
                font-weight: 900;
            }
            .of-live-toast-close,
            .of-live-close,
            .of-live-send,
            .of-live-fab {
                font: inherit;
            }
            .of-live-toast-close {
                display: grid;
                place-items: center;
                width: 26px;
                height: 26px;
                border: 0;
                border-radius: 7px;
                color: #475569;
                background: transparent;
                cursor: pointer;
            }
            .of-live-widget {
                position: fixed;
                right: 18px;
                bottom: 18px;
                z-index: 10010;
                color: var(--of-live-ink);
                font-family: inherit;
            }
            .of-live-fab {
                position: relative;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                min-width: 126px;
                height: 46px;
                gap: 8px;
                border: 0;
                border-radius: 8px;
                padding: 0 15px;
                color: #ffffff;
                background: linear-gradient(135deg, var(--of-live-green), var(--of-live-green-dark));
                box-shadow: 0 16px 34px rgba(16, 100, 61, 0.28);
                cursor: pointer;
                font-size: 13px;
                font-weight: 900;
                letter-spacing: 0;
            }
            .of-live-fab:hover,
            .of-live-fab:focus-visible {
                transform: translateY(-1px);
                outline: 3px solid rgba(24, 132, 81, 0.22);
                outline-offset: 3px;
            }
            .of-live-fab.is-ringing {
                animation: ofLiveRing 600ms ease-in-out 2;
            }
            .of-live-badge {
                position: absolute;
                top: -6px;
                right: -6px;
                display: grid;
                place-items: center;
                min-width: 20px;
                height: 20px;
                border: 2px solid #ffffff;
                border-radius: 10px;
                padding: 0 5px;
                color: #ffffff;
                background: var(--of-live-red);
                font-size: 10px;
                font-weight: 900;
                line-height: 1;
            }
            .of-live-panel {
                position: absolute;
                right: 0;
                bottom: 58px;
                display: grid;
                grid-template-rows: auto auto minmax(150px, 1fr) auto;
                width: min(382px, calc(100vw - 24px));
                max-height: min(640px, calc(100vh - 94px));
                overflow: hidden;
                border: 1px solid rgba(15, 23, 42, 0.12);
                border-radius: 8px;
                background: var(--of-live-panel);
                box-shadow: 0 24px 70px rgba(15, 23, 42, 0.24);
            }
            .of-live-panel[hidden] {
                display: none;
            }
            .of-live-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 12px 12px 10px;
                border-bottom: 1px solid var(--of-live-line);
                background: linear-gradient(180deg, #ffffff, #f8fbf9);
            }
            .of-live-title {
                min-width: 0;
            }
            .of-live-title strong {
                display: block;
                overflow: hidden;
                font-size: 14px;
                font-weight: 900;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .of-live-title small {
                display: flex;
                align-items: center;
                gap: 6px;
                margin-top: 2px;
                color: var(--of-live-muted);
                font-size: 11px;
                font-weight: 800;
            }
            .of-live-dot {
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: #94a3b8;
            }
            .of-live-dot.is-online {
                background: var(--of-live-green);
                box-shadow: 0 0 0 4px rgba(24, 132, 81, 0.12);
            }
            .of-live-close {
                display: grid;
                place-items: center;
                width: 32px;
                height: 32px;
                border: 1px solid var(--of-live-line);
                border-radius: 8px;
                color: #334155;
                background: #ffffff;
                cursor: pointer;
            }
            .of-live-tools {
                display: grid;
                grid-template-columns: 0.88fr 1.12fr;
                gap: 8px;
                padding: 10px 12px;
                border-bottom: 1px solid var(--of-live-line);
                background: var(--of-live-soft);
            }
            .of-live-tools label,
            .of-live-composer label {
                display: grid;
                gap: 5px;
                min-width: 0;
                color: var(--of-live-muted);
                font-size: 11px;
                font-weight: 900;
            }
            .of-live-tools select,
            .of-live-composer textarea {
                min-width: 0;
                width: 100%;
                border: 1px solid #dbe3ea;
                border-radius: 8px;
                color: var(--of-live-ink);
                background: #ffffff;
                font: inherit;
                font-size: 12px;
                font-weight: 800;
            }
            .of-live-tools select {
                height: 34px;
                padding: 0 8px;
            }
            .of-live-messages {
                display: grid;
                align-content: start;
                gap: 8px;
                min-height: 170px;
                overflow: auto;
                padding: 12px;
                background:
                    linear-gradient(rgba(24, 132, 81, 0.03), rgba(255, 255, 255, 0)),
                    #ffffff;
            }
            .of-live-empty {
                display: grid;
                place-items: center;
                min-height: 132px;
                color: var(--of-live-muted);
                text-align: center;
                font-size: 12px;
                font-weight: 800;
                line-height: 1.6;
            }
            .of-live-msg {
                display: grid;
                gap: 3px;
                max-width: 86%;
            }
            .of-live-msg.is-me {
                justify-self: end;
            }
            .of-live-msg-bubble {
                border: 1px solid #dbe3ea;
                border-radius: 8px;
                padding: 8px 10px;
                color: var(--of-live-ink);
                background: #f8fafc;
                font-size: 12px;
                font-weight: 750;
                line-height: 1.5;
                overflow-wrap: anywhere;
            }
            .of-live-msg.is-me .of-live-msg-bubble {
                border-color: rgba(24, 132, 81, 0.22);
                color: #ffffff;
                background: var(--of-live-green);
            }
            .of-live-msg-meta {
                display: flex;
                align-items: center;
                gap: 6px;
                color: var(--of-live-muted);
                font-size: 10px;
                font-weight: 800;
            }
            .of-live-msg.is-me .of-live-msg-meta {
                justify-content: flex-end;
            }
            .of-live-composer {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                gap: 8px;
                padding: 10px 12px 12px;
                border-top: 1px solid var(--of-live-line);
                background: #ffffff;
            }
            .of-live-composer textarea {
                min-height: 40px;
                max-height: 96px;
                resize: vertical;
                padding: 9px 10px;
                line-height: 1.45;
            }
            .of-live-send {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                min-width: 74px;
                height: 40px;
                gap: 6px;
                align-self: end;
                border: 0;
                border-radius: 8px;
                color: #ffffff;
                background: var(--of-live-red);
                cursor: pointer;
                font-size: 12px;
                font-weight: 900;
            }
            .of-live-send:disabled {
                cursor: not-allowed;
                opacity: 0.58;
            }
            @keyframes ofLiveToastIn {
                from { opacity: 0; transform: translateY(8px); }
                to { opacity: 1; transform: translateY(0); }
            }
            @keyframes ofLiveRing {
                0%, 100% { transform: rotate(0); }
                20% { transform: rotate(-7deg); }
                40% { transform: rotate(7deg); }
                60% { transform: rotate(-4deg); }
                80% { transform: rotate(4deg); }
            }
            @media (max-width: 640px) {
                .of-live-widget {
                    right: 12px;
                    bottom: 12px;
                }
                .of-live-fab {
                    min-width: 108px;
                    height: 42px;
                    padding: 0 12px;
                }
                .of-live-panel {
                    right: 0;
                    bottom: 52px;
                    width: calc(100vw - 24px);
                    max-height: min(620px, calc(100vh - 78px));
                }
                .of-live-toast-region {
                    right: 12px;
                    bottom: 82px;
                    width: calc(100vw - 24px);
                }
                .of-live-tools {
                    grid-template-columns: 1fr;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function ensureToastRegion() {
        let region = document.getElementById(selectors.toastRegion);
        if (region) return region;
        region = document.createElement("div");
        region.id = selectors.toastRegion;
        region.className = "of-live-toast-region";
        region.setAttribute("aria-live", "polite");
        region.setAttribute("aria-atomic", "false");
        document.body.appendChild(region);
        return region;
    }

    function pushToast({ title, message, sound = false, kind = "info", voice = null }) {
        const cleanTitle = compactText(title, "Notification");
        const cleanMessage = compactText(message, "");
        if (!cleanTitle && !cleanMessage) return;
        const region = ensureToastRegion();
        const toast = document.createElement("div");
        toast.className = `of-live-toast is-${kind}`;
        toast.innerHTML = `
            <span class="of-live-toast-icon">${icon(kind === "chat" ? "fa-comments" : "fa-bell") || "Live"}</span>
            <span>
                <strong>${escapeHtml(cleanTitle)}</strong>
                ${cleanMessage ? `<span>${escapeHtml(cleanMessage)}</span>` : ""}
            </span>
            <button class="of-live-toast-close" type="button" aria-label="Close notification">${icon("fa-xmark") || "x"}</button>
        `;
        const close = () => toast.remove();
        toast.querySelector("button")?.addEventListener("click", close);
        region.appendChild(toast);
        window.setTimeout(close, 4600);
        if (sound) playSound(voice);
    }

    function unlockAudio() {
        state.audioUnlocked = true;
        window.speechSynthesis?.getVoices?.();
        if (!state.audioContext) return;
        state.audioContext.resume?.().catch(() => {});
    }

    function playKhmerVoice({ file, text, rate = 0.78 } = {}) {
        const playFallbackBeep = () => playSound();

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
            return true;
        }

        fetch(file, { method: "HEAD", cache: "no-store" })
            .then((response) => {
                if (response.ok) playFile();
                else playBrowserSpeechIfAvailable();
            })
            .catch(playBrowserSpeechIfAvailable);
        return true;
    }

    function playSound(voice = null) {
        if (voice?.text) {
            playKhmerVoice(voice);
            return;
        }
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        if (!AudioContext) return;
        try {
            if (!state.audioContext) state.audioContext = new AudioContext();
            if (state.audioContext.state === "suspended" && state.audioUnlocked) {
                state.audioContext.resume();
            }
            const context = state.audioContext;
            const oscillator = context.createOscillator();
            const gain = context.createGain();
            oscillator.type = "sine";
            oscillator.frequency.setValueAtTime(760, context.currentTime);
            oscillator.frequency.exponentialRampToValueAtTime(520, context.currentTime + 0.16);
            gain.gain.setValueAtTime(0.0001, context.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.09, context.currentTime + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.22);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start();
            oscillator.stop(context.currentTime + 0.24);
        } catch (error) {
            console.warn("Realtime sound failed", error);
        }
    }

    function createWidget() {
        if (document.getElementById(selectors.widget)) return;
        const widget = document.createElement("div");
        widget.id = selectors.widget;
        widget.className = "of-live-widget";
        widget.innerHTML = `
            <button class="of-live-fab" type="button" aria-expanded="false" aria-controls="ofCustomerLivePanel">
                ${icon("fa-comments")}
                <span>Live Chat</span>
                <span class="of-live-badge" hidden>0</span>
            </button>
            <section id="ofCustomerLivePanel" class="of-live-panel" hidden aria-label="Customer live chat">
                <header class="of-live-head">
                    <div class="of-live-title">
                        <strong>Live Chat</strong>
                        <small><span class="of-live-dot"></span><span data-live-status>Connecting</span></small>
                    </div>
                    <button class="of-live-close" type="button" aria-label="Close live chat">${icon("fa-xmark") || "x"}</button>
                </header>
                <div class="of-live-tools">
                    <label>
                        <span>To</span>
                        <select data-live-target>
                            <option value="admin">Admin</option>
                            <option value="delivery">Delivery</option>
                        </select>
                    </label>
                    <label>
                        <span>Order</span>
                        <select data-live-order>
                            <option value="">General chat</option>
                        </select>
                    </label>
                </div>
                <div class="of-live-messages" data-live-messages aria-live="polite"></div>
                <form class="of-live-composer" data-live-form>
                    <label>
                        <span>Message</span>
                        <textarea data-live-input maxlength="1000" placeholder="Type a message" rows="1"></textarea>
                    </label>
                    <button class="of-live-send" type="submit">${icon("fa-paper-plane")}<span>Send</span></button>
                </form>
            </section>
        `;
        document.body.appendChild(widget);
        bindWidget(widget);
        renderBadge();
        renderMessages();
    }

    function bindWidget(widget) {
        widget.querySelector(".of-live-fab")?.addEventListener("click", togglePanel);
        widget.querySelector(".of-live-close")?.addEventListener("click", closePanel);
        widget.querySelector("[data-live-target]")?.addEventListener("change", (event) => {
            state.target = event.currentTarget.value || "admin";
        });
        widget.querySelector("[data-live-order]")?.addEventListener("change", async (event) => {
            const option = event.currentTarget.selectedOptions?.[0];
            state.activeOrderId = event.currentTarget.value || "";
            state.activeOrderCode = option?.dataset.orderCode || "";
            await loadMessages();
        });
        widget.querySelector("[data-live-form]")?.addEventListener("submit", sendMessage);
        widget.querySelector("[data-live-input]")?.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            widget.querySelector("[data-live-form]")?.requestSubmit();
        });
    }

    function widgetNode() {
        return document.getElementById(selectors.widget);
    }

    function panelNode() {
        return document.getElementById("ofCustomerLivePanel");
    }

    function setConnectionStatus(text, online = false) {
        const widget = widgetNode();
        if (!widget) return;
        const status = widget.querySelector("[data-live-status]");
        const dot = widget.querySelector(".of-live-dot");
        if (status) status.textContent = text;
        dot?.classList.toggle("is-online", online);
    }

    function togglePanel() {
        if (state.open) closePanel();
        else openPanel();
    }

    async function openPanel() {
        const panel = panelNode();
        const button = widgetNode()?.querySelector(".of-live-fab");
        if (!panel || !button) return;
        state.open = true;
        state.unread = 0;
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        renderBadge();
        await loadOrders();
        await loadMessages();
        panel.querySelector("[data-live-input]")?.focus();
    }

    function closePanel() {
        const panel = panelNode();
        const button = widgetNode()?.querySelector(".of-live-fab");
        state.open = false;
        if (panel) panel.hidden = true;
        if (button) button.setAttribute("aria-expanded", "false");
    }

    function ringButton() {
        const button = widgetNode()?.querySelector(".of-live-fab");
        if (!button) return;
        button.classList.remove("is-ringing");
        void button.offsetWidth;
        button.classList.add("is-ringing");
        window.setTimeout(() => button.classList.remove("is-ringing"), 1300);
    }

    function renderBadge() {
        const badge = widgetNode()?.querySelector(".of-live-badge");
        if (!badge) return;
        badge.hidden = state.unread <= 0;
        badge.textContent = state.unread > 99 ? "99+" : String(state.unread);
    }

    function orderLabel(order) {
        const code = order.order_code || order.code || order.id || order._id || "";
        const status = order.status ? ` - ${order.status}` : "";
        return `${code}${status}`.trim() || "Order";
    }

    function populateOrderSelect() {
        const select = widgetNode()?.querySelector("[data-live-order]");
        if (!select) return;
        const active = state.activeOrderId;
        const options = [`<option value="">General chat</option>`];
        const knownIds = new Set();
        state.orders.forEach((order) => {
            const id = String(order.id || order._id || "").trim();
            if (!id) return;
            knownIds.add(id);
            const code = String(order.order_code || id).trim();
            options.push(`<option value="${escapeHtml(id)}" data-order-code="${escapeHtml(code)}">${escapeHtml(orderLabel(order))}</option>`);
        });
        if (active && !knownIds.has(active)) {
            options.push(`<option value="${escapeHtml(active)}">${escapeHtml(active)}</option>`);
        }
        select.innerHTML = options.join("");
        select.value = active || "";
        const selected = select.selectedOptions?.[0];
        state.activeOrderCode = selected?.dataset.orderCode || state.activeOrderCode || "";
    }

    async function loadOrders() {
        if (!userId()) {
            populateOrderSelect();
            return;
        }
        try {
            const response = await fetch(`/api/orders/user/${encodeURIComponent(userId())}`);
            const data = await response.json();
            state.orders = Array.isArray(data.orders) ? data.orders : [];
            state.orders.sort((left, right) => {
                const a = new Date(left.created_at || left.updated_at || 0).getTime() || 0;
                const b = new Date(right.created_at || right.updated_at || 0).getTime() || 0;
                return b - a;
            });
            if (!state.activeOrderId && state.orders[0]) {
                state.activeOrderId = String(state.orders[0].id || state.orders[0]._id || "").trim();
            }
        } catch (error) {
            console.warn("Could not load customer orders for chat", error);
        }
        populateOrderSelect();
    }

    function messagesUrl() {
        const params = new URLSearchParams({ limit: "80" });
        if (state.activeOrderId) params.set("order_id", state.activeOrderId);
        else if (userId()) params.set("user_id", userId());
        return `/api/chat/messages?${params.toString()}`;
    }

    async function loadMessages() {
        if (!userId() && !state.activeOrderId) {
            state.messages = [];
            renderMessages("Login to load chat history.");
            return;
        }
        state.loadingMessages = true;
        renderMessages();
        try {
            const response = await fetch(messagesUrl());
            const data = await response.json();
            state.messages = Array.isArray(data.messages) ? data.messages : [];
            state.seenMessageIds = new Set(state.messages.map((message) => String(message.id || message._id || "")).filter(Boolean));
        } catch (error) {
            console.warn("Could not load chat history", error);
            renderMessages("Could not load chat history.");
            return;
        } finally {
            state.loadingMessages = false;
        }
        renderMessages();
    }

    function isOwnMessage(message) {
        const id = userId();
        return Boolean(id && String(message.sender_id || "") === id);
    }

    function renderMessages(emptyOverride = "") {
        const box = widgetNode()?.querySelector("[data-live-messages]");
        if (!box) return;
        if (state.loadingMessages) {
            box.innerHTML = `<div class="of-live-empty">Loading chat history...</div>`;
            return;
        }
        if (emptyOverride) {
            box.innerHTML = `<div class="of-live-empty">${escapeHtml(emptyOverride)}</div>`;
            return;
        }
        if (!state.messages.length) {
            box.innerHTML = `<div class="of-live-empty">No messages yet. Start with a short order question.</div>`;
            return;
        }
        box.innerHTML = state.messages.map((message) => {
            const mine = isOwnMessage(message);
            const sender = mine ? "You" : compactText(message.sender_name || message.sender_role, "Staff");
            const order = compactText(message.order_code || message.order_id, "");
            return `
                <article class="of-live-msg${mine ? " is-me" : ""}">
                    <div class="of-live-msg-bubble">${escapeHtml(message.text || message.message || "")}</div>
                    <div class="of-live-msg-meta">
                        <span>${escapeHtml(sender)}</span>
                        ${order ? `<span>${escapeHtml(order)}</span>` : ""}
                        <span>${escapeHtml(formatTime(message.created_at))}</span>
                    </div>
                </article>
            `;
        }).join("");
        box.scrollTop = box.scrollHeight;
    }

    function appendMessage(message) {
        const id = String(message.id || message._id || "").trim();
        if (id && state.seenMessageIds.has(id)) return;
        if (id) state.seenMessageIds.add(id);
        state.messages.push(message);
        if (state.messages.length > 120) state.messages = state.messages.slice(-120);
        renderMessages();
    }

    function connect() {
        if (!("WebSocket" in window)) {
            setConnectionStatus("WebSocket unavailable", false);
            return;
        }
        if (state.ws && [WebSocket.OPEN, WebSocket.CONNECTING].includes(state.ws.readyState)) return;
        window.clearTimeout(state.reconnectTimer);
        const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        const params = new URLSearchParams({
            role: "customer",
            user_id: userId(),
            name: userName(),
        });
        params.set("token", localStorage.getItem("of_access_token") || "");
        setConnectionStatus("Connecting", false);
        state.ws = new WebSocket(`${protocol}//${window.location.host}/ws?${params.toString()}`);
        state.ws.addEventListener("open", () => {
            state.reconnectAttempt = 0;
            setConnectionStatus("Online", true);
        });
        state.ws.addEventListener("message", handleSocketMessage);
        state.ws.addEventListener("close", () => {
            setConnectionStatus("Reconnecting", false);
            scheduleReconnect();
        });
        state.ws.addEventListener("error", () => {
            setConnectionStatus("Connection issue", false);
        });
    }

    function scheduleReconnect() {
        window.clearTimeout(state.reconnectTimer);
        const delay = Math.min(12000, 1200 + state.reconnectAttempt * 1100);
        state.reconnectAttempt += 1;
        state.reconnectTimer = window.setTimeout(connect, delay);
    }

    function handleSocketMessage(event) {
        let data;
        try {
            data = JSON.parse(event.data);
        } catch (error) {
            return;
        }
        if (!data || data.type === "connected") {
            if (data?.type === "connected") setConnectionStatus("Online", true);
            return;
        }
        if (data.type === "chat_message") {
            handleChatMessage(data);
            return;
        }
        handleNotification(data);
    }

    function eventTitle(data) {
        if (data.title) return data.title;
        if (data.type === "order_updated") return "Order updated";
        if (data.type === "customer_order_created") return "Order received";
        if (data.type === "new_order") return "New order";
        return "Live notification";
    }

    function eventMessage(data) {
        return data.message || data.text || [data.order_code, data.status].filter(Boolean).join(" - ");
    }

    function notificationSoundAllowed(data = {}) {
        const wantsSound = data.sound === true || data.sound === "true" || data.sound === 1;
        const type = String(data.type || "").trim();
        const status = String(data.status || "").trim().toLowerCase();
        return wantsSound
            && type === "order_updated"
            && ["arrived", "delivered", "completed"].includes(status);
    }

    function notificationVoiceConfig(data = {}) {
        if (!notificationSoundAllowed(data)) return null;
        return {
            file: "/static/audio/customer-delivery-arrived-km.ogg?v=ratan-male-2",
            text: "អ្នកដឹកបានមកដល់ហើយ!",
            rate: 0.75,
        };
    }

    function handleNotification(data) {
        const message = eventMessage(data);
        const voice = notificationVoiceConfig(data);
        pushToast({
            title: eventTitle(data),
            message,
            sound: Boolean(voice),
            voice,
            kind: "notification",
        });
        ringButton();
        window.dispatchEvent(new CustomEvent("of:realtime-notification", { detail: data }));
        if (typeof window.loadOrders === "function") {
            window.loadOrders().catch?.(() => {});
        }
    }

    function handleChatMessage(data) {
        const own = isOwnMessage(data);
        const relevantOrder = !state.activeOrderId || !data.order_id || data.order_id === state.activeOrderId;
        if (relevantOrder) appendMessage(data);
        if (!own) {
            if (!state.open) {
                state.unread += 1;
                renderBadge();
                ringButton();
            }
            pushToast({
                title: data.sender_name ? `Chat from ${data.sender_name}` : "New chat message",
                message: data.text || data.message,
                sound: false,
                kind: "chat",
            });
        }
    }

    function sendMessage(event) {
        event.preventDefault();
        const input = widgetNode()?.querySelector("[data-live-input]");
        const text = compactText(input?.value, "");
        if (!text) return;
        if (!userId()) {
            pushToast({ title: "Login required", message: "Please login before sending chat messages." });
            return;
        }
        if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
            connect();
            pushToast({ title: "Connecting", message: "Chat is reconnecting. Try again in a moment." });
            return;
        }
        const payload = {
            type: "chat_message",
            text,
            message: text,
            order_id: state.activeOrderId,
            order_code: state.activeOrderCode,
            sender_role: "customer",
            sender_id: userId(),
            sender_name: userName(),
            target: state.target || "admin",
        };
        state.ws.send(JSON.stringify(payload));
        appendMessage({
            id: `local-${Date.now()}`,
            ...payload,
            created_at: new Date().toISOString(),
        });
        if (input) input.value = "";
    }

    function init() {
        injectStyles();
        createWidget();
        document.addEventListener("pointerdown", unlockAudio, { once: true, passive: true });
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape" && state.open) closePanel();
        });
        connect();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
