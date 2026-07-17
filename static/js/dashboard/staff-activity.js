const StaffActivityPages = {
    "/dashboard/staff/login-history": {
        title: "ប្រវត្តិ Login",
        subtitle: "បង្ហាញអ្នកប្រើប្រាស់ និងពេលចូលប្រើចុងក្រោយដែលអាចរកបានពីទិន្នន័យប្រព័ន្ធ។",
        tableTitle: "បញ្ជី Login / Account Access",
        navId: "nav-staff-login-history",
        mode: "login",
    },
    "/dashboard/staff/activity-history": {
        title: "ប្រវត្តិ Insert / Update / Delete",
        subtitle: "សង្ខេបសកម្មភាពប្រព័ន្ធថ្មីៗពី notifications និង orders។",
        tableTitle: "សកម្មភាពប្រព័ន្ធថ្មីៗ",
        navId: "nav-staff-activity-history",
        mode: "activity",
    },
    "/dashboard/staff/working-hours": {
        title: "ពេលវេលាធ្វើការ",
        subtitle: "តារាងម៉ោងធ្វើការសម្រាប់ staff និង delivery team។",
        tableTitle: "តារាងម៉ោងធ្វើការ",
        navId: "nav-staff-working-hours",
        mode: "hours",
    },
    "/dashboard/staff/status": {
        title: "ស្ថានភាព Active / Inactive",
        subtitle: "ពិនិត្យស្ថានភាពបុគ្គលិក អ្នកដឹកជញ្ជូន និងម្ចាស់ហាង។",
        tableTitle: "ស្ថានភាពអ្នកប្រើប្រាស់",
        navId: "nav-staff-status",
        mode: "status",
    },
};

const StaffRoles = new Set(["Admin", "Staff", "Delivery", "Delivery Staff", "Restaurant"]);

let staffActivityConfig = null;
let staffActivityData = {
    users: [],
    orders: [],
    notifications: [],
    loginHistory: [],
};

document.addEventListener("DOMContentLoaded", () => {
    initStaffActivityPage();
});

async function initStaffActivityPage() {
    if (!checkAccess(["Admin"])) return;

    staffActivityConfig = StaffActivityPages[window.location.pathname] || StaffActivityPages["/dashboard/staff/activity-history"];
    document.title = `${staffActivityConfig.title} - GROUP3 Admin`;
    document.getElementById("staffPageTitle").textContent = staffActivityConfig.title;
    document.getElementById("staffPageSubtitle").textContent = staffActivityConfig.subtitle;
    document.getElementById("staffTableTitle").textContent = staffActivityConfig.tableTitle;
    document.getElementById(staffActivityConfig.navId)?.classList.add("active");

    document.querySelectorAll(".staff-mini-tabs a").forEach((link) => {
        link.classList.toggle("active", link.getAttribute("href") === window.location.pathname);
    });

    document.querySelector("#refreshStaffActivity")?.addEventListener("click", async () => {
        await loadStaffActivityData();
        renderStaffActivity();
        toast("Staff activity refreshed");
    });

    await loadStaffActivityData();
    renderStaffActivity();
}

async function loadStaffActivityData() {
    const [users, orders, notifications, loginHistory] = await Promise.all([
        api("/users").catch(() => ({ users: [] })),
        api("/orders").catch(() => ({ orders: [] })),
        api("/notifications").catch(() => ({ notifications: [] })),
        api("/auth/login-history").catch(() => ({ login_history: [] })),
    ]);
    staffActivityData.users = users.users || [];
    staffActivityData.orders = orders.orders || [];
    staffActivityData.notifications = notifications.notifications || [];
    staffActivityData.loginHistory = loginHistory.login_history || [];
}

function staffUsers() {
    return staffActivityData.users.filter((user) => StaffRoles.has(user.role_name));
}

function activeStaffUsers() {
    return staffUsers().filter((user) => String(user.status || "Active").toLowerCase() === "active");
}

function recentDate(user) {
    return user.last_login_at || user.updated_at || user.created_at || "";
}

function renderStaffActivity() {
    renderStaffStats();
    if (staffActivityConfig.mode === "login") renderLoginHistory();
    if (staffActivityConfig.mode === "activity") renderActivityHistory();
    if (staffActivityConfig.mode === "hours") renderWorkingHours();
    if (staffActivityConfig.mode === "status") renderStaffStatus();
}

function renderStaffStats() {
    const users = staffUsers();
    const active = activeStaffUsers();
    const inactive = users.length - active.length;
    const recentOrders = staffActivityData.orders.filter((order) => dateKey(order.created_at) === todayKey()).length;
    const unreadNotifications = staffActivityData.notifications.filter((item) => Number(item.is_read || 0) === 0).length;

    const cards = [
        { label: "Staff Accounts", value: users.length },
        { label: "Active", value: active.length },
        { label: "Inactive", value: inactive },
        { label: staffActivityConfig.mode === "activity" ? "Unread Notifications" : "Orders Today", value: staffActivityConfig.mode === "activity" ? unreadNotifications : recentOrders },
    ];

    document.querySelector("#staffStats").innerHTML = cards.map((card) => `
        <article class="staff-kpi-card">
            <span>${escapeHtml(card.label)}</span>
            <strong>${numberLabel(card.value)}</strong>
        </article>
    `).join("");
}

function renderLoginHistory() {
    if (staffActivityData.loginHistory.length) {
        renderTable(
            ["Date", "Name", "Role", "Result", "IP", "Email"],
            staffActivityData.loginHistory.map((row) => [
                formatOrderDate(row.created_at),
                `<strong>${escapeHtml(row.name || "-")}</strong><span>${escapeHtml(row.reason || "-")}</span>`,
                roleBadge(row.role_name || "-"),
                resultBadge(row.success),
                escapeHtml(row.ip_address || "-"),
                escapeHtml(row.email || "-"),
            ]),
            "មិនទាន់មាន login history ទេ។"
        );
        return;
    }

    const rows = [...staffUsers()].sort((left, right) => String(recentDate(right)).localeCompare(String(recentDate(left))));
    renderTable(
        ["Name", "Role", "Status", "Last Access", "Email"],
        rows.map((user) => [
            `<strong>${escapeHtml(user.name)}</strong><span>${escapeHtml(user.phone || "-")}</span>`,
            roleBadge(user.role_name),
            statusBadge(user.status),
            formatOrderDate(recentDate(user)),
            escapeHtml(user.email || "-"),
        ]),
        "មិនទាន់មានបុគ្គលិកក្នុងប្រព័ន្ធទេ។"
    );
}

function renderActivityHistory() {
    const notifications = staffActivityData.notifications.slice(0, 30);
    renderTable(
        ["Date", "Action", "Order", "Message"],
        notifications.map((item) => [
            formatOrderDate(item.created_at),
            `<strong>${escapeHtml(item.title || "System Activity")}</strong>`,
            escapeHtml(item.order_code || item.order_id || "-"),
            escapeHtml(item.message || "-"),
        ]),
        "មិនទាន់មាន activity history ទេ។"
    );
}

function renderWorkingHours() {
    const rows = staffUsers().map((user) => {
        const isDelivery = /delivery/i.test(user.role_name || "");
        const shift = isDelivery ? "09:00 AM - 09:00 PM" : "08:00 AM - 05:00 PM";
        const days = isDelivery ? "Mon - Sun" : "Mon - Sat";
        return [
            `<strong>${escapeHtml(user.name)}</strong><span>${escapeHtml(user.email || "-")}</span>`,
            roleBadge(user.role_name),
            days,
            shift,
            statusBadge(user.status),
        ];
    });

    renderTable(
        ["Name", "Role", "Working Days", "Shift", "Status"],
        rows,
        "មិនទាន់មាន staff សម្រាប់បង្ហាញ working hours ទេ។"
    );
}

function renderStaffStatus() {
    const rows = staffUsers().map((user) => [
        `<strong>${escapeHtml(user.name)}</strong><span>${escapeHtml(user.email || "-")}</span>`,
        roleBadge(user.role_name),
        statusBadge(user.status),
        formatOrderDate(user.created_at),
        formatOrderDate(user.updated_at || user.created_at),
    ]);

    renderTable(
        ["Name", "Role", "Status", "Created", "Last Updated"],
        rows,
        "មិនទាន់មាន user status data ទេ។"
    );
}

function renderTable(headers, rows, emptyText) {
    const node = document.querySelector("#staffActivityTable");
    if (!rows.length) {
        node.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`;
        return;
    }

    node.innerHTML = `
        <table>
            <thead>
                <tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr>
            </thead>
            <tbody>
                ${rows.map((row) => `
                    <tr>${row.map((cell) => `<td>${cell}</td>`).join("")}</tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function roleBadge(role) {
    return `<span class="badge" style="display:inline-flex; margin:0; color:#475569; background:#e2e8f0;">${escapeHtml(role || "-")}</span>`;
}

function statusBadge(status = "Active") {
    const active = String(status || "Active").toLowerCase() === "active";
    const color = active ? "#166534" : "#991b1b";
    const background = active ? "#dcfce7" : "#fee2e2";
    return `<span class="badge" style="display:inline-flex; margin:0; color:${color}; background:${background};">${escapeHtml(status || "Active")}</span>`;
}

function resultBadge(success) {
    const color = success ? "#166534" : "#991b1b";
    const background = success ? "#dcfce7" : "#fee2e2";
    return `<span class="badge" style="display:inline-flex; margin:0; color:${color}; background:${background};">${success ? "Success" : "Failed"}</span>`;
}

function dateKey(value) {
    return String(value || "").slice(0, 10);
}

function todayKey() {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
