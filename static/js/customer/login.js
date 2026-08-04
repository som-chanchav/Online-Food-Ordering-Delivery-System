const API = "/api";

const state = {
    user: JSON.parse(localStorage.getItem("of_user") || "null"),
    pendingRegisterEmail: "",
    pendingResetEmail: "",
};

let showAuthView = () => {};

const DASHBOARD_ROUTES = {
    admin: "/dashboard",
    restaurant: "/restaurant/dashboard",
    customer: "/",
    "delivery staff": "/delivery/orders",
    delivery: "/delivery/orders",
};

let loginAudioPrimed = false;

function primeLoginAudioPermission() {
    if (loginAudioPrimed) return;
    loginAudioPrimed = true;
    localStorage.setItem("of_audio_prime_requested", "1");

    [
        "/static/audio/restaurant-new-order-km.ogg?v=ratan-male-2",
        "/static/audio/restaurant-no-delivery-km.ogg?v=ratan-male-2",
        "/static/audio/delivery-order-ready-km.ogg?v=ratan-male-2",
        "/static/audio/customer-delivery-arrived-km.ogg?v=ratan-male-2",
    ].forEach((src) => {
        const audio = new Audio(src);
        audio.preload = "auto";
        audio.muted = true;
        audio.volume = 0;
        audio.play().catch(() => {});
    });

    try {
        const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextCtor) return;
        const context = new AudioContextCtor();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, context.currentTime);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.03);
        context.resume?.().catch(() => {});
    } catch (error) {
        console.warn("Login audio prime failed:", error);
    }
}

["pointerdown", "keydown", "touchstart"].forEach((eventName) => {
    window.addEventListener(eventName, primeLoginAudioPermission, { once: true, passive: true });
});

function normalizeRole(role) {
    return String(role || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function toast(message) {
    const node = document.querySelector("#toast");
    node.textContent = String(message || "Request failed");
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 2600);
}

function apiErrorMessage(data, fallback = "Request failed") {
    const detail = data?.detail || data?.error;
    if (Array.isArray(detail)) {
        return detail
            .map((item) => item?.msg || item?.message || item?.detail || "")
            .filter(Boolean)
            .join(", ") || fallback;
    }
    if (detail && typeof detail === "object") {
        return detail.msg || detail.message || JSON.stringify(detail);
    }
    return detail || fallback;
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
        throw new Error(apiErrorMessage(data));
    }
    return data;
}

function saveUser(user, accessToken = "") {
    state.user = user;
    localStorage.setItem("of_user", JSON.stringify(user));
    if (accessToken) localStorage.setItem("of_access_token", accessToken);
    // The renderAccount function was removed as it targeted elements not on this page.
}

function redirectForUser(user) {
    const next = new URLSearchParams(window.location.search).get("next") || "";
    if (next.startsWith("/") && !next.startsWith("//")) {
        window.location.href = next;
        return;
    }
    window.location.href = DASHBOARD_ROUTES[normalizeRole(user?.role_name)] || "/";
}

function clearOtpHint(selector) {
    const node = document.querySelector(selector);
    if (!node) return;
    node.textContent = "";
}

function isEmailRegisteredError(error) {
    return String(error?.message || "").toLowerCase().includes("email already registered");
}

function showExistingAccountHelp(email) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (cleanEmail) {
        const loginEmail = document.querySelector("#email");
        const forgotEmail = document.querySelector("#forgotEmail");
        if (loginEmail) loginEmail.value = cleanEmail;
        if (forgotEmail) forgotEmail.value = cleanEmail;
    }
    toast("Email នេះមាន account រួចហើយ។ សូម Login ឬចុច Forgot Password។");
    showAuthView("loginView");
}

async function login(event) {
    event.preventDefault();
    primeLoginAudioPermission();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || "").trim().toLowerCase();
    const password = String(form.get("password") || "");
    if (!email || !password) {
        toast("Please enter email and password.");
        return;
    }
    try {
        const data = await api("/auth/login", {
            method: "POST",
            body: JSON.stringify({
                email,
                password,
            }),
        });
        saveUser(data.user, data.access_token);
        toast("Logged in");
        window.setTimeout(() => {
            redirectForUser(data.user);
        }, 650);
    } catch (error) {
        toast(error.message);
    }
}

async function register(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") || "").trim();
    const email = String(form.get("email") || "").trim().toLowerCase();
    const phone = String(form.get("phone") || "").trim();
    const referredByCode = String(form.get("referred_by_code") || "").trim().toUpperCase();
    const password = String(form.get("password") || "");
    if (!name || !email || !password) {
        toast("Please fill in name, email, and password.");
        return;
    }
    if (password.length < 6) {
        toast("Password must be at least 6 characters.");
        return;
    }
    try {
        const data = await api("/auth/register", {
            method: "POST",
            body: JSON.stringify({
                name,
                email,
                phone,
                password,
                role_name: "Customer",
                referred_by_code: referredByCode,
            }),
        });
        state.pendingRegisterEmail = data.email || email;
        document.querySelector("#registerOtpEmail").value = state.pendingRegisterEmail;
        document.querySelector("#registerOtpEmailText").textContent = state.pendingRegisterEmail;
        document.querySelector("#registerOtp").value = "";
        clearOtpHint("#registerOtpDebug");
        toast(data.message || "OTP sent to your Gmail.");
        showAuthView("registerOtpView");
    } catch (error) {
        if (isEmailRegisteredError(error)) {
            showExistingAccountHelp(email);
            return;
        }
        toast(error.message);
    }
}

async function verifyRegister(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email") || state.pendingRegisterEmail || "").trim().toLowerCase();
    const otp = String(form.get("otp") || "").trim();
    if (!email || !otp) {
        toast("Please enter the OTP from Gmail.");
        return;
    }
    try {
        const data = await api("/auth/register/verify", {
            method: "POST",
            body: JSON.stringify({ email, otp }),
        });
        saveUser(data.user, data.access_token);
        toast("Gmail verified. Account created.");
        window.setTimeout(() => {
            redirectForUser(data.user);
        }, 650);
    } catch (error) {
        if (isEmailRegisteredError(error)) {
            showExistingAccountHelp(email);
            return;
        }
        toast(error.message);
    }
}

async function resendOtp(kind, button) {
    const isRegister = kind === "register";
    const email = isRegister
        ? String(document.querySelector("#registerOtpEmail")?.value || state.pendingRegisterEmail || "").trim().toLowerCase()
        : String(document.querySelector("#resetEmail")?.value || state.pendingResetEmail || document.querySelector("#forgotEmail")?.value || "").trim().toLowerCase();
    if (!email) {
        toast(isRegister ? "Please start registration again." : "Please enter your Gmail first.");
        showAuthView(isRegister ? "registerView" : "forgotView");
        return;
    }

    if (button) button.disabled = true;
    try {
        const data = await api(isRegister ? "/auth/register/resend" : "/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email }),
        });
        if (isRegister) {
            state.pendingRegisterEmail = data.email || email;
            document.querySelector("#registerOtpEmail").value = state.pendingRegisterEmail;
            document.querySelector("#registerOtpEmailText").textContent = state.pendingRegisterEmail;
            document.querySelector("#registerOtp").value = "";
            clearOtpHint("#registerOtpDebug");
            showAuthView("registerOtpView");
        } else {
            state.pendingResetEmail = data.email || email;
            document.querySelector("#resetEmail").value = state.pendingResetEmail;
            document.querySelector("#resetOtpEmailText").textContent = state.pendingResetEmail;
            document.querySelector("#resetToken").value = "";
            document.querySelector("#resetOtp").value = "";
            document.querySelector("#resetOtpGroup").hidden = false;
            document.querySelector("#resetOtp").required = true;
            clearOtpHint("#resetOtpDebug");
            showAuthView("resetView");
        }
        toast(data.message || "A new OTP has been sent.");
    } catch (error) {
        toast(error.message);
    } finally {
        if (button) {
            window.setTimeout(() => {
                button.disabled = false;
            }, 1200);
        }
    }
}

async function forgotPassword(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get("email") || "").trim().toLowerCase();
    if (!email) {
        toast("Please enter your Gmail.");
        return;
    }
    try {
        const data = await api("/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email }),
        });
        toast(data.message);
        form.reset();
        state.pendingResetEmail = data.email || email;
        document.querySelector("#resetEmail").value = state.pendingResetEmail;
        document.querySelector("#resetOtpEmailText").textContent = state.pendingResetEmail;
        document.querySelector("#resetToken").value = "";
        document.querySelector("#resetOtp").value = "";
        document.querySelector("#resetOtpGroup").hidden = false;
        document.querySelector("#resetOtp").required = true;
        clearOtpHint("#resetOtpDebug");
        showAuthView("resetView");
    } catch (error) {
        toast(error.message);
    }
}

async function resetPassword(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") || "");
    const confirm = String(form.get("confirm_password") || "");
    if (password !== confirm) {
        toast("Passwords do not match.");
        return;
    }
    if (password.length < 6) {
        toast("Password must be at least 6 characters.");
        return;
    }
    const token = String(form.get("token") || "").trim();
    const email = String(form.get("email") || state.pendingResetEmail || "").trim().toLowerCase();
    const otp = String(form.get("otp") || "").trim();
    if (!token && (!email || !otp)) {
        toast("Please enter the OTP from Gmail.");
        return;
    }
    try {
        const data = await api("/auth/reset-password", {
            method: "POST",
            body: JSON.stringify(token ? { token, password } : { email, otp, password }),
        });
        toast(data.message);
        window.location.href = "/login"; // Redirect to clean login page
    } catch (error) {
        toast(error.message);
    }
}

function loadGoogleResult() {
    const params = new URLSearchParams(window.location.search);
    const encodedUser = params.get("user");
    const accessToken = params.get("access_token") || "";
    if (!encodedUser) return false;
    try {
        const user = JSON.parse(decodeURIComponent(encodedUser));
        saveUser(user, accessToken);
        toast("Logged in with Google");
        window.history.replaceState({}, document.title, "/login");
        window.setTimeout(() => {
            redirectForUser(user);
        }, 650);
    } catch (error) {
        toast("Could not finish Google login");
    }
    return true;
}

function wireEvents() {
    const container = document.querySelector('.login-container');

    function showView(viewId) {
        container.querySelectorAll('.form-container').forEach(view => {
            view.classList.toggle('active', view.id === viewId);
        });
    }
    showAuthView = showView;

    // Handle clicks on links to switch views
    container.addEventListener('click', (event) => {
        const target = event.target.closest('[data-view-target]');
        if (target) {
            event.preventDefault();
            showView(target.dataset.viewTarget);
        }

        const demoLogin = event.target.closest('[data-demo-login]');
        if (demoLogin) {
            event.preventDefault();
            const [email, password] = demoLogin.dataset.demoLogin.split("|");
            const loginForm = document.querySelector("#loginForm");
            document.querySelector("#email").value = email;
            document.querySelector("#password").value = password;
            if (typeof loginForm?.requestSubmit === "function") {
                loginForm.requestSubmit();
            } else {
                loginForm?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
            }
        }

        const toggle = event.target.closest("[data-password-toggle]");
        if (toggle) {
            event.preventDefault();
            const input = document.getElementById(toggle.dataset.passwordToggle);
            if (!input) return;
            const shouldShow = input.type === "password";
            input.type = shouldShow ? "text" : "password";
            toggle.setAttribute("aria-pressed", String(shouldShow));
            toggle.setAttribute("aria-label", shouldShow ? "Hide password" : "Show password");
            const icon = toggle.querySelector("i");
            if (icon) {
                icon.classList.toggle("fa-eye", !shouldShow);
                icon.classList.toggle("fa-eye-slash", shouldShow);
            }
            input.focus({ preventScroll: true });
        }

        const resend = event.target.closest("[data-resend-otp]");
        if (resend) {
            event.preventDefault();
            resendOtp(resend.dataset.resendOtp, resend);
        }
    });

    // Check for reset token on page load
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get('reset_token');
    if (resetToken) {
        showView('resetView');
        document.querySelector('#resetToken').value = resetToken;
        document.querySelector("#resetOtpGroup").hidden = true;
        document.querySelector("#resetOtp").required = false;
        document.querySelector("#resetOtpEmailText").textContent = "your Gmail";
    }

    const refCode = params.get('ref');
    if (refCode) {
        showView('registerView');
        const refInput = document.querySelector('#registerReferredBy');
        if (refInput) refInput.value = refCode;
    }

    // Wire up form submissions
    document.querySelector('#loginForm')?.addEventListener('submit', login);
    document.querySelector('#registerForm')?.addEventListener('submit', register);
    document.querySelector('#registerOtpForm')?.addEventListener('submit', verifyRegister);
    document.querySelector('#forgotForm')?.addEventListener('submit', forgotPassword);
    document.querySelector('#resetForm')?.addEventListener('submit', resetPassword);
}

function init() {
    wireEvents();

    const authNotice = sessionStorage.getItem("of_auth_notice");
    if (authNotice) {
        sessionStorage.removeItem("of_auth_notice");
        toast(authNotice);
    }

    if (loadGoogleResult()) return;

    // Visiting /login means the user wants to sign in or switch roles.
    if (state.user) {
        state.user = null;
        localStorage.removeItem("of_user");
        localStorage.removeItem("of_access_token");
    }
}

init();
