/**
 * Admin system settings page.
 */
const SETTINGS_DEFAULTS = {
    delivery_fee: 0.01,
    free_delivery_item_count: 3,
    monthly_free_delivery_price: 5,
    monthly_free_delivery_min_order: 10,
    loyalty_points_per_order: 5,
    points_per_dollar: 100,
    delivery_wait_seconds: 300,
    cod_failed_limit: 3,
    low_stock_threshold: 5,
};

let currentSettings = { ...SETTINGS_DEFAULTS };

function settingsSummaryHtml(settings) {
    const waitMinutes = Math.max(Math.round(Number(settings.delivery_wait_seconds || 0) / 60), 1);
    return `
        <article class="settings-card">
            <span><i class="fas fa-truck-fast" aria-hidden="true"></i> Delivery</span>
            <strong>${money(settings.delivery_fee)}</strong>
            <small>Free from ${numberLabel(settings.free_delivery_item_count)} items</small>
        </article>
        <article class="settings-card">
            <span><i class="fas fa-calendar-check" aria-hidden="true"></i> FreeDelivery Pass</span>
            <strong>${money(settings.monthly_free_delivery_price)}</strong>
            <small>Monthly pass, min order ${money(settings.monthly_free_delivery_min_order)}</small>
        </article>
        <article class="settings-card">
            <span><i class="fas fa-coins" aria-hidden="true"></i> Loyalty</span>
            <strong>${numberLabel(settings.loyalty_points_per_order)} pts</strong>
            <small>${numberLabel(settings.points_per_dollar)} pts = $1</small>
        </article>
        <article class="settings-card">
            <span><i class="fas fa-clock" aria-hidden="true"></i> Waiting</span>
            <strong>${numberLabel(waitMinutes)} min</strong>
            <small>Before delivery can fail</small>
        </article>
        <article class="settings-card">
            <span><i class="fas fa-box-open" aria-hidden="true"></i> Alerts</span>
            <strong>${numberLabel(settings.low_stock_threshold)}</strong>
            <small>Low stock threshold</small>
        </article>
    `;
}

function renderSettings(settings = currentSettings) {
    currentSettings = { ...SETTINGS_DEFAULTS, ...(settings || {}) };
    const summary = document.querySelector("#settingsSummary");
    if (summary) summary.innerHTML = settingsSummaryHtml(currentSettings);

    const form = document.querySelector("#settingsForm");
    if (!form) return;
    form.elements.delivery_fee.value = Number(currentSettings.delivery_fee || 0).toFixed(2);
    form.elements.free_delivery_item_count.value = Number(currentSettings.free_delivery_item_count || 0);
    form.elements.monthly_free_delivery_price.value = Number(currentSettings.monthly_free_delivery_price || 0).toFixed(2);
    form.elements.monthly_free_delivery_min_order.value = Number(currentSettings.monthly_free_delivery_min_order || 0).toFixed(2);
    form.elements.loyalty_points_per_order.value = Number(currentSettings.loyalty_points_per_order || 0);
    form.elements.points_per_dollar.value = Number(currentSettings.points_per_dollar || 100);
    form.elements.delivery_wait_minutes.value = Math.max(Math.round(Number(currentSettings.delivery_wait_seconds || 300) / 60), 1);
    form.elements.cod_failed_limit.value = Number(currentSettings.cod_failed_limit || 3);
    form.elements.low_stock_threshold.value = Number(currentSettings.low_stock_threshold || 0);
}

function formSettingsPayload(form) {
    const data = new FormData(form);
    const waitMinutes = Math.max(Number(data.get("delivery_wait_minutes") || 1), 1);
    return {
        delivery_fee: Number(data.get("delivery_fee") || 0),
        free_delivery_item_count: Number(data.get("free_delivery_item_count") || 0),
        monthly_free_delivery_price: Number(data.get("monthly_free_delivery_price") || 0),
        monthly_free_delivery_min_order: Number(data.get("monthly_free_delivery_min_order") || 0),
        loyalty_points_per_order: Number(data.get("loyalty_points_per_order") || 0),
        points_per_dollar: Number(data.get("points_per_dollar") || 100),
        delivery_wait_seconds: Math.round(waitMinutes * 60),
        cod_failed_limit: Number(data.get("cod_failed_limit") || 1),
        low_stock_threshold: Number(data.get("low_stock_threshold") || 0),
    };
}

async function loadSettings() {
    const data = await api("/settings", { cache: "no-store" });
    renderSettings(data.settings || SETTINGS_DEFAULTS);
}

async function saveSettings(form) {
    const payload = formSettingsPayload(form);
    const data = await api("/settings", {
        method: "PATCH",
        body: JSON.stringify(payload),
    });
    renderSettings(data.settings || payload);
    state.settings = data.settings || payload;
    toast("Settings saved successfully");
}

function bindSettingsPage() {
    const form = document.querySelector("#settingsForm");
    form?.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
            await saveSettings(form);
        } catch (error) {
            toast(error.message);
        }
    });

    document.querySelector("#settingsResetDefaults")?.addEventListener("click", () => {
        renderSettings(SETTINGS_DEFAULTS);
        toast("Default values loaded. Click Save Settings to apply.");
    });
}

async function initSettingsPage() {
    if (!checkAccess(["Admin"])) return;
    bindSettingsPage();
    try {
        await loadSettings();
    } catch (error) {
        toast(error.message);
        renderSettings(SETTINGS_DEFAULTS);
    }
}

initSettingsPage();
