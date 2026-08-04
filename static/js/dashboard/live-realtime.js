(function () {
    "use strict";

    const ids = {
        widget: "ofDashboardLiveRealtime",
        style: "ofDashboardLiveRealtimeStyles",
        toastRegion: "ofDashboardLiveToastRegion",
    };

    const state = {
        user: readUser(),
        role: currentRole(),
        ws: null,
        reconnectTimer: null,
        reconnectAttempt: 0,
        audioContext: null,
        audioUnlocked: false,
        open: false,
        unread: 0,
        target: "customer",
        targetUserId: "",
        activeOrderId: "",
        activeOrderCode: "",
        threads: [],
        messages: [],
        seenMessageIds: new Set(),
        loadingMessages: false,
    };

    function readUser() {
        try {
            return JSON.parse(localStorage.getItem("of_user") || "null");
        } catch (error) {
            return null;
        }
    }

    function normalizeRole(role) {
        const value = String(role || "").trim().toLowerCase().replace(/[\s_]+/g, "-");
        if (value === "delivery-staff" || value === "driver") return "delivery";
        if (value === "resturante" || value === "resturate") return "restaurant";
        if (value === "staff") return "admin";
        return value || "";
    }

    function currentRole() {
        const bodyRole = document.body?.dataset?.roleDashboard;
        const storedRole = state?.user?.role_name || readUser()?.role_name || "";
        const path = window.location.pathname;
        if (bodyRole) return normalizeRole(bodyRole);
        if (storedRole) return normalizeRole(storedRole);
        if (path.startsWith("/restaurant")) return "restaurant";
        if (path.startsWith("/delivery")) return "delivery";
        if (path.startsWith("/dashboard")) return "admin";
        return "admin";
    }

    function userId() {
        return String(state.user?.id || state.user?._id || "").trim();
    }

    function userName() {
        return String(state.user?.name || state.user?.email || roleLabel(state.role)).trim();
    }

    function roleLabel(role) {
        if (role === "restaurant") return "Restaurant";
        if (role === "delivery") return "Delivery";
        if (role === "customer") return "Customer";
        return "Admin";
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

    function hasFontAwesome() {
        return Boolean(document.querySelector('link[href*="font-awesome"], link[href*="fontawesome"]'));
    }

    function icon(name) {
        if (!hasFontAwesome()) return "";
        return `<i class="fas ${name}" aria-hidden="true"></i>`;
    }

    function injectStyles() {
        if (document.getElementById(ids.style)) return;
        const style = document.createElement("style");
        style.id = ids.style;
        style.textContent = `
            :root {
                --of-dash-live-green: #188451;
                --of-dash-live-red: #c70f18;
                --of-dash-live-ink: #172335;
                --of-dash-live-muted: #64748b;
                --of-dash-live-line: #e5e7eb;
                --of-dash-live-soft: #f8fafc;
            }
            .of-dash-toast-region {
                position: fixed;
                right: 18px;
                bottom: 98px;
                z-index: 10020;
                display: grid;
                width: min(370px, calc(100vw - 24px));
                gap: 8px;
                pointer-events: none;
            }
            .of-dash-toast {
                display: grid;
                grid-template-columns: auto minmax(0, 1fr) auto;
                gap: 10px;
                align-items: start;
                padding: 11px 12px;
                border: 1px solid rgba(199, 15, 24, 0.18);
                border-left: 4px solid var(--of-dash-live-red);
                border-radius: 8px;
                color: var(--of-dash-live-ink);
                background: rgba(255, 255, 255, 0.98);
                box-shadow: 0 18px 42px rgba(15, 23, 42, 0.16);
                font-family: inherit;
                pointer-events: auto;
                animation: ofDashToastIn 180ms ease-out;
            }
            .of-dash-toast-icon {
                display: grid;
                place-items: center;
                width: 28px;
                height: 28px;
                border-radius: 8px;
                color: var(--of-dash-live-red);
                background: #fff1f2;
                font-size: 13px;
                font-weight: 900;
            }
            .of-dash-toast strong,
            .of-dash-toast span {
                min-width: 0;
            }
            .of-dash-toast strong {
                display: block;
                overflow: hidden;
                font-size: 13px;
                font-weight: 900;
                line-height: 1.35;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .of-dash-toast span {
                display: block;
                overflow: hidden;
                margin-top: 2px;
                color: var(--of-dash-live-muted);
                font-size: 12px;
                font-weight: 700;
                line-height: 1.45;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .of-dash-live,
            .of-dash-live button,
            .of-dash-live input,
            .of-dash-live select,
            .of-dash-live textarea,
            .of-dash-toast button {
                font-family: inherit;
            }
            .of-dash-toast button {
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
            .of-dash-live {
                position: fixed;
                right: 18px;
                bottom: 18px;
                z-index: 10010;
                color: var(--of-dash-live-ink);
            }
            .of-dash-fab {
                position: relative;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                min-width: 136px;
                height: 46px;
                gap: 8px;
                border: 0;
                border-radius: 8px;
                padding: 0 15px;
                color: #ffffff;
                background: linear-gradient(135deg, var(--of-dash-live-red), #9f1118);
                box-shadow: 0 16px 34px rgba(199, 15, 24, 0.24);
                cursor: pointer;
                font-size: 13px;
                font-weight: 900;
                letter-spacing: 0;
            }
            .of-dash-fab:hover,
            .of-dash-fab:focus-visible {
                transform: translateY(-1px);
                outline: 3px solid rgba(199, 15, 24, 0.18);
                outline-offset: 3px;
            }
            .of-dash-fab.is-ringing {
                animation: ofDashRing 620ms ease-in-out 2;
            }
            .of-dash-badge {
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
                background: var(--of-dash-live-green);
                font-size: 10px;
                font-weight: 900;
                line-height: 1;
            }
            .of-dash-panel {
                position: absolute;
                right: 0;
                bottom: 58px;
                display: grid;
                grid-template-rows: auto auto auto minmax(150px, 1fr) auto;
                width: min(410px, calc(100vw - 24px));
                max-height: min(660px, calc(100vh - 94px));
                overflow: hidden;
                border: 1px solid rgba(15, 23, 42, 0.12);
                border-radius: 8px;
                background: #ffffff;
                box-shadow: 0 24px 70px rgba(15, 23, 42, 0.24);
            }
            .of-dash-panel[hidden] {
                display: none;
            }
            .of-dash-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 10px;
                padding: 12px 12px 10px;
                border-bottom: 1px solid var(--of-dash-live-line);
                background: linear-gradient(180deg, #ffffff, #fff8f8);
            }
            .of-dash-title {
                min-width: 0;
            }
            .of-dash-title strong {
                display: block;
                overflow: hidden;
                font-size: 14px;
                font-weight: 900;
                text-overflow: ellipsis;
                white-space: nowrap;
            }
            .of-dash-title small {
                display: flex;
                align-items: center;
                gap: 6px;
                margin-top: 2px;
                color: var(--of-dash-live-muted);
                font-size: 11px;
                font-weight: 800;
            }
            .of-dash-dot {
                width: 7px;
                height: 7px;
                border-radius: 50%;
                background: #94a3b8;
            }
            .of-dash-dot.is-online {
                background: var(--of-dash-live-green);
                box-shadow: 0 0 0 4px rgba(24, 132, 81, 0.12);
            }
            .of-dash-close {
                display: grid;
                place-items: center;
                width: 32px;
                height: 32px;
                border: 1px solid var(--of-dash-live-line);
                border-radius: 8px;
                color: #334155;
                background: #ffffff;
                cursor: pointer;
            }
            .of-dash-tools,
            .of-dash-context {
                display: grid;
                gap: 8px;
                padding: 10px 12px;
                border-bottom: 1px solid var(--of-dash-live-line);
                background: var(--of-dash-live-soft);
            }
            .of-dash-tools {
                grid-template-columns: minmax(0, 1fr);
            }
            .of-dash-context {
                grid-template-columns: 0.9fr 1.1fr;
                padding-top: 0;
            }
            .of-dash-tools label,
            .of-dash-context label,
            .of-dash-composer label {
                display: grid;
                gap: 5px;
                min-width: 0;
                color: var(--of-dash-live-muted);
                font-size: 11px;
                font-weight: 900;
            }
            .of-dash-tools select,
            .of-dash-context select,
            .of-dash-context input,
            .of-dash-composer textarea {
                min-width: 0;
                width: 100%;
                border: 1px solid #dbe3ea;
                border-radius: 8px;
                color: var(--of-dash-live-ink);
                background: #ffffff;
                font: inherit;
                font-size: 12px;
                font-weight: 800;
            }
            .of-dash-tools select,
            .of-dash-context select,
            .of-dash-context input {
                height: 34px;
                padding: 0 8px;
            }
            .of-dash-messages {
                display: grid;
                align-content: start;
                gap: 8px;
                min-height: 178px;
                overflow: auto;
                padding: 12px;
                background:
                    linear-gradient(rgba(199, 15, 24, 0.025), rgba(255, 255, 255, 0)),
                    #ffffff;
            }
            .of-dash-empty {
                display: grid;
                place-items: center;
                min-height: 136px;
                color: var(--of-dash-live-muted);
                text-align: center;
                font-size: 12px;
                font-weight: 800;
                line-height: 1.6;
            }
            .of-dash-msg {
                display: grid;
                gap: 3px;
                max-width: 86%;
            }
            .of-dash-msg.is-me {
                justify-self: end;
            }
            .of-dash-msg-bubble {
                border: 1px solid #dbe3ea;
                border-radius: 8px;
                padding: 8px 10px;
                color: var(--of-dash-live-ink);
                background: #f8fafc;
                font-size: 12px;
                font-weight: 750;
                line-height: 1.5;
                overflow-wrap: anywhere;
            }
            .of-dash-msg.is-me .of-dash-msg-bubble {
                border-color: rgba(199, 15, 24, 0.20);
                color: #ffffff;
                background: var(--of-dash-live-red);
            }
            .of-dash-msg-meta {
                display: flex;
                align-items: center;
                gap: 6px;
                color: var(--of-dash-live-muted);
                font-size: 10px;
                font-weight: 800;
            }
            .of-dash-msg.is-me .of-dash-msg-meta {
                justify-content: flex-end;
            }
            .of-dash-composer {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                gap: 8px;
                padding: 10px 12px 12px;
                border-top: 1px solid var(--of-dash-live-line);
                background: #ffffff;
            }
            .of-dash-composer textarea {
                min-height: 40px;
                max-height: 96px;
                resize: vertical;
                padding: 9px 10px;
                line-height: 1.45;
            }
            .of-dash-send {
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
                background: var(--of-dash-live-green);
                cursor: pointer;
                font-size: 12px;
                font-weight: 900;
            }
            .of-dash-send:disabled {
                cursor: not-allowed;
                opacity: 0.58;
            }
            @keyframes ofDashToastIn {
                from { opacity: 0; transform: translateY(8px); }
                to { opacity: 1; transform: translateY(0); }
            }
            @keyframes ofDashRing {
                0%, 100% { transform: rotate(0); }
                20% { transform: rotate(-7deg); }
                40% { transform: rotate(7deg); }
                60% { transform: rotate(-4deg); }
                80% { transform: rotate(4deg); }
            }
            @media (max-width: 680px) {
                .of-dash-live {
                    right: 12px;
                    bottom: 12px;
                }
                .of-dash-fab {
                    min-width: 118px;
                    height: 42px;
                    padding: 0 12px;
                }
                .of-dash-panel {
                    right: 0;
                    bottom: 52px;
                    width: calc(100vw - 24px);
                    max-height: min(620px, calc(100vh - 78px));
                }
                .of-dash-toast-region {
                    right: 12px;
                    bottom: 82px;
                    width: calc(100vw - 24px);
                }
                .of-dash-context {
                    grid-template-columns: 1fr;
                }
            }
        `;
        document.head.appendChild(style);
    }

    function ensureToastRegion() {
        let region = document.getElementById(ids.toastRegion);
        if (region) return region;
        region = document.createElement("div");
        region.id = ids.toastRegion;
        region.className = "of-dash-toast-region";
        region.setAttribute("aria-live", "polite");
        region.setAttribute("aria-atomic", "false");
        document.body.appendChild(region);
        return region;
    }

    function pushToast({ title, message, sound = false, kind = "notification", voice = null }) {
        const cleanTitle = compactText(title, "Live notification");
        const cleanMessage = compactText(message, "");
        if (!cleanTitle && !cleanMessage) return;
        const region = ensureToastRegion();
        const toast = document.createElement("div");
        toast.className = `of-dash-toast is-${kind}`;
        toast.innerHTML = `
            <span class="of-dash-toast-icon">${icon(kind === "chat" ? "fa-comments" : "fa-bell") || "Live"}</span>
            <span>
                <strong>${escapeHtml(cleanTitle)}</strong>
                ${cleanMessage ? `<span>${escapeHtml(cleanMessage)}</span>` : ""}
            </span>
            <button type="button" aria-label="Close notification">${icon("fa-xmark") || "x"}</button>
        `;
        const close = () => toast.remove();
        toast.querySelector("button")?.addEventListener("click", close);
        region.appendChild(toast);
        window.setTimeout(close, 4800);
        if (sound) playSound(voice);
    }

    function unlockAudio() {
        state.audioUnlocked = true;
        window.speechSynthesis?.getVoices?.();
        if (state.audioContext) state.audioContext.resume?.().catch(() => {});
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
            oscillator.type = "triangle";
            oscillator.frequency.setValueAtTime(920, context.currentTime);
            oscillator.frequency.exponentialRampToValueAtTime(640, context.currentTime + 0.17);
            gain.gain.setValueAtTime(0.0001, context.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.08, context.currentTime + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.24);
            oscillator.connect(gain);
            gain.connect(context.destination);
            oscillator.start();
            oscillator.stop(context.currentTime + 0.26);
        } catch (error) {
            console.warn("Dashboard realtime sound failed", error);
        }
    }

    function createWidget() {
        if (document.getElementById(ids.widget)) return;
        const widget = document.createElement("div");
        widget.id = ids.widget;
        widget.className = "of-dash-live";
        widget.innerHTML = `
            <button class="of-dash-fab" type="button" aria-expanded="false" aria-controls="ofDashboardLivePanel">
                ${icon("fa-headset")}
                <span>Staff Chat</span>
                <span class="of-dash-badge" hidden>0</span>
            </button>
            <section id="ofDashboardLivePanel" class="of-dash-panel" hidden aria-label="Staff live chat">
                <header class="of-dash-head">
                    <div class="of-dash-title">
                        <strong>Customer Chat</strong>
                        <small><span class="of-dash-dot"></span><span data-dash-live-status>Connecting</span></small>
                    </div>
                    <button class="of-dash-close" type="button" aria-label="Close staff chat">${icon("fa-xmark") || "x"}</button>
                </header>
                <div class="of-dash-tools">
                    <label>
                        <span>Thread</span>
                        <select data-dash-thread>
                            <option value="">No thread selected</option>
                        </select>
                    </label>
                </div>
                <div class="of-dash-context">
                    <label>
                        <span>To</span>
                        <select data-dash-target>
                            <option value="customer">Customer</option>
                            <option value="admin">Admin</option>
                            <option value="restaurant">Restaurant</option>
                            <option value="delivery">Delivery</option>
                        </select>
                    </label>
                    <label>
                        <span>Order ID</span>
                        <input data-dash-order type="text" placeholder="Order context">
                    </label>
                </div>
                <div class="of-dash-messages" data-dash-messages aria-live="polite"></div>
                <form class="of-dash-composer" data-dash-form>
                    <label>
                        <span>Message</span>
                        <textarea data-dash-input maxlength="1000" placeholder="Reply to customer" rows="1"></textarea>
                    </label>
                    <button class="of-dash-send" type="submit">${icon("fa-paper-plane")}<span>Send</span></button>
                </form>
            </section>
        `;
        document.body.appendChild(widget);
        bindWidget(widget);
        renderBadge();
        renderMessages();
    }

    function bindWidget(widget) {
        widget.querySelector(".of-dash-fab")?.addEventListener("click", togglePanel);
        widget.querySelector(".of-dash-close")?.addEventListener("click", closePanel);
        widget.querySelector("[data-dash-target]")?.addEventListener("change", (event) => {
            state.target = event.currentTarget.value || "customer";
        });
        widget.querySelector("[data-dash-thread]")?.addEventListener("change", async (event) => {
            const option = event.currentTarget.selectedOptions?.[0];
            state.activeOrderId = event.currentTarget.value || "";
            state.activeOrderCode = option?.dataset.orderCode || "";
            state.targetUserId = option?.dataset.customerId || "";
            const orderInput = widget.querySelector("[data-dash-order]");
            if (orderInput) orderInput.value = state.activeOrderId;
            await loadMessages();
        });
        widget.querySelector("[data-dash-order]")?.addEventListener("change", async (event) => {
            state.activeOrderId = compactText(event.currentTarget.value, "");
            state.activeOrderCode = "";
            await loadMessages();
        });
        widget.querySelector("[data-dash-form]")?.addEventListener("submit", sendMessage);
        widget.querySelector("[data-dash-input]")?.addEventListener("keydown", (event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            widget.querySelector("[data-dash-form]")?.requestSubmit();
        });
    }

    function widgetNode() {
        return document.getElementById(ids.widget);
    }

    function panelNode() {
        return document.getElementById("ofDashboardLivePanel");
    }

    function setConnectionStatus(text, online = false) {
        const widget = widgetNode();
        if (!widget) return;
        const status = widget.querySelector("[data-dash-live-status]");
        const dot = widget.querySelector(".of-dash-dot");
        if (status) status.textContent = text;
        dot?.classList.toggle("is-online", online);
    }

    function togglePanel() {
        if (state.open) closePanel();
        else openPanel();
    }

    async function openPanel() {
        const panel = panelNode();
        const button = widgetNode()?.querySelector(".of-dash-fab");
        if (!panel || !button) return;
        state.open = true;
        state.unread = 0;
        panel.hidden = false;
        button.setAttribute("aria-expanded", "true");
        renderBadge();
        await loadThreads();
        await loadMessages();
        panel.querySelector("[data-dash-input]")?.focus();
    }

    function closePanel() {
        const panel = panelNode();
        const button = widgetNode()?.querySelector(".of-dash-fab");
        state.open = false;
        if (panel) panel.hidden = true;
        if (button) button.setAttribute("aria-expanded", "false");
    }

    function renderBadge() {
        const badge = widgetNode()?.querySelector(".of-dash-badge");
        if (!badge) return;
        badge.hidden = state.unread <= 0;
        badge.textContent = state.unread > 99 ? "99+" : String(state.unread);
    }

    function ringButton() {
        const button = widgetNode()?.querySelector(".of-dash-fab");
        if (!button) return;
        button.classList.remove("is-ringing");
        void button.offsetWidth;
        button.classList.add("is-ringing");
        window.setTimeout(() => button.classList.remove("is-ringing"), 1300);
    }

    function threadCustomerId(thread) {
        const last = thread.last_message || {};
        if (normalizeRole(last.sender_role) === "customer") return String(last.sender_id || "").trim();
        if (normalizeRole(last.target) === "customer") return String(last.target_user_id || "").trim();
        return String(last.target_user_id || "").trim();
    }

    function threadLabel(thread) {
        const last = thread.last_message || {};
        const order = last.order_code || thread.order_id || "General";
        const sender = last.sender_name || roleLabel(last.sender_role) || "Customer";
        const text = compactText(last.text || last.message, "");
        return `${order} - ${sender}${text ? `: ${text}` : ""}`;
    }

    function populateThreads() {
        const select = widgetNode()?.querySelector("[data-dash-thread]");
        if (!select) return;
        const current = state.activeOrderId;
        const options = [`<option value="">No thread selected</option>`];
        const knownIds = new Set();
        state.threads.forEach((thread) => {
            const orderId = String(thread.order_id || thread.last_message?.order_id || "").trim();
            if (!orderId) return;
            knownIds.add(orderId);
            const last = thread.last_message || {};
            const code = String(last.order_code || orderId).trim();
            const customerId = threadCustomerId(thread);
            options.push(`
                <option value="${escapeHtml(orderId)}" data-order-code="${escapeHtml(code)}" data-customer-id="${escapeHtml(customerId)}">
                    ${escapeHtml(threadLabel(thread))}
                </option>
            `);
        });
        if (current && !knownIds.has(current)) {
            options.push(`<option value="${escapeHtml(current)}">${escapeHtml(current)}</option>`);
        }
        select.innerHTML = options.join("");
        select.value = current || "";
    }

    async function loadThreads() {
        try {
            const response = await fetch(`/api/chat/threads?role=${encodeURIComponent(state.role)}&limit=30`);
            const data = await response.json();
            state.threads = Array.isArray(data.threads) ? data.threads : [];
            if (!state.activeOrderId && state.threads[0]) {
                const first = state.threads[0];
                state.activeOrderId = String(first.order_id || first.last_message?.order_id || "").trim();
                state.activeOrderCode = String(first.last_message?.order_code || state.activeOrderId).trim();
                state.targetUserId = threadCustomerId(first);
                const orderInput = widgetNode()?.querySelector("[data-dash-order]");
                if (orderInput) orderInput.value = state.activeOrderId;
            }
        } catch (error) {
            console.warn("Could not load chat threads", error);
        }
        populateThreads();
    }

    function messagesUrl() {
        const params = new URLSearchParams({ limit: "90" });
        if (state.activeOrderId) params.set("order_id", state.activeOrderId);
        else if (state.targetUserId) params.set("user_id", state.targetUserId);
        return `/api/chat/messages?${params.toString()}`;
    }

    async function loadMessages() {
        if (!state.activeOrderId && !state.targetUserId) {
            state.messages = [];
            renderMessages();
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
            console.warn("Could not load staff chat history", error);
            renderMessages("Could not load chat history.");
            return;
        } finally {
            state.loadingMessages = false;
        }
        renderMessages();
    }

    function isOwnMessage(message) {
        const id = userId();
        const role = normalizeRole(message.sender_role);
        return Boolean((id && String(message.sender_id || "") === id) || (role && role === state.role && !message.sender_id));
    }

    function renderMessages(emptyOverride = "") {
        const box = widgetNode()?.querySelector("[data-dash-messages]");
        if (!box) return;
        if (state.loadingMessages) {
            box.innerHTML = `<div class="of-dash-empty">Loading chat history...</div>`;
            return;
        }
        if (emptyOverride) {
            box.innerHTML = `<div class="of-dash-empty">${escapeHtml(emptyOverride)}</div>`;
            return;
        }
        if (!state.messages.length) {
            box.innerHTML = `<div class="of-dash-empty">Choose a customer thread or enter an order ID.</div>`;
            return;
        }
        box.innerHTML = state.messages.map((message) => {
            const mine = isOwnMessage(message);
            const sender = mine ? "You" : compactText(message.sender_name || roleLabel(message.sender_role), "Customer");
            const order = compactText(message.order_code || message.order_id, "");
            return `
                <article class="of-dash-msg${mine ? " is-me" : ""}">
                    <div class="of-dash-msg-bubble">${escapeHtml(message.text || message.message || "")}</div>
                    <div class="of-dash-msg-meta">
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
        if (state.messages.length > 140) state.messages = state.messages.slice(-140);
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
            role: state.role,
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

    function notificationTitle(data) {
        if (data.title) return data.title;
        if (data.type === "new_order") return "New order";
        if (data.type === "order_updated") return "Order updated";
        if (data.type === "payment_status_updated") return "Payment updated";
        return "Live notification";
    }

    function notificationMessage(data) {
        return data.message || data.text || [data.order_code, data.status || data.payment_status].filter(Boolean).join(" - ");
    }

    function notificationSoundAllowed(data = {}) {
        const wantsSound = data.sound === true || data.sound === "true" || data.sound === 1;
        if (!wantsSound) return false;
        const type = String(data.type || "").trim();
        const status = String(data.status || "").trim().toLowerCase();
        if (state.role === "restaurant" || state.role === "admin") {
            return type === "new_order" || type === "delivery_unclaimed";
        }
        if (state.role === "delivery") {
            return type === "order_updated" && status === "out for delivery";
        }
        return false;
    }

    function notificationVoiceConfig(data = {}) {
        if (!notificationSoundAllowed(data)) return null;
        const type = String(data.type || "").trim();
        const status = String(data.status || "").trim().toLowerCase();
        if ((state.role === "restaurant" || state.role === "admin") && type === "new_order") {
            return {
                file: "/static/audio/restaurant-new-order-km.ogg?v=ratan-male-2",
                text: "មានការបញ្ជាទិញថ្មី!",
                rate: 0.76,
            };
        }
        if ((state.role === "restaurant" || state.role === "admin") && type === "delivery_unclaimed") {
            return {
                file: "/static/audio/restaurant-no-delivery-km.ogg?v=ratan-male-2",
                text: "មិនទាន់មានអ្នកដឹកទទួល Order ទេ! សូមពិនិត្យមើល។",
                rate: 0.74,
            };
        }
        if (state.role === "delivery" && type === "order_updated" && status === "out for delivery") {
            return {
                file: "/static/audio/delivery-order-ready-km.ogg?v=ratan-male-2",
                text: "មាន Order ថ្មីសម្រាប់ដឹក! សូមចូលមើល។",
                rate: 0.76,
            };
        }
        return null;
    }

    function handleNotification(data) {
        const voice = notificationVoiceConfig(data);
        pushToast({
            title: notificationTitle(data),
            message: notificationMessage(data),
            sound: Boolean(voice),
            voice,
            kind: "notification",
        });
        ringButton();
        window.dispatchEvent(new CustomEvent("of:dashboard-realtime", { detail: data }));
        if (typeof window.refreshDashboardRealtimeAlerts === "function") {
            window.refreshDashboardRealtimeAlerts().catch?.(() => {});
        }
        if (typeof window.refreshRoleRealtimeAlerts === "function") {
            window.refreshRoleRealtimeAlerts().catch?.(() => {});
        }
        if (typeof window.loadOrders === "function") {
            window.loadOrders().catch?.(() => {});
        }
    }

    function currentMessageMatches(data) {
        if (!state.activeOrderId) return true;
        return !data.order_id || data.order_id === state.activeOrderId;
    }

    function handleChatMessage(data) {
        const own = isOwnMessage(data);
        if (currentMessageMatches(data)) appendMessage(data);
        if (!own) {
            if (!state.open) {
                state.unread += 1;
                renderBadge();
                ringButton();
            }
            pushToast({
                title: data.sender_name ? `Chat from ${data.sender_name}` : "Customer chat",
                message: data.text || data.message,
                sound: false,
                kind: "chat",
            });
        }
        loadThreads();
    }

    function sendMessage(event) {
        event.preventDefault();
        const widget = widgetNode();
        const input = widget?.querySelector("[data-dash-input]");
        const orderInput = widget?.querySelector("[data-dash-order]");
        const text = compactText(input?.value, "");
        if (!text) return;
        state.activeOrderId = compactText(orderInput?.value, state.activeOrderId);
        if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
            connect();
            pushToast({ title: "Connecting", message: "Chat is reconnecting. Try again in a moment." });
            return;
        }
        const target = state.target || "customer";
        const payload = {
            type: "chat_message",
            text,
            message: text,
            order_id: state.activeOrderId,
            order_code: state.activeOrderCode,
            sender_role: state.role,
            sender_id: userId(),
            sender_name: userName(),
            target,
            target_user_id: target === "customer" ? state.targetUserId : "",
        };
        state.ws.send(JSON.stringify(payload));
        appendMessage({
            id: `local-${Date.now()}`,
            ...payload,
            created_at: new Date().toISOString(),
        });
        if (input) input.value = "";
    }

    function shouldInit() {
        const path = window.location.pathname;
        return path.startsWith("/dashboard")
            || path.startsWith("/restaurant")
            || path.startsWith("/delivery")
            || document.body?.dataset?.roleDashboard;
    }

    function init() {
        state.role = currentRole();
        if (!shouldInit()) return;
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
