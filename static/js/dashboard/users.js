document.addEventListener("DOMContentLoaded", () => {
    if (!checkAccess(["admin"])) return;

    const roleSlug = window.location.pathname.split("/").filter(Boolean).pop() || "";
    const roleMap = {
        customers: { apiRole: "Customer", title: "គ្រប់គ្រងអតិថិជន", navId: "nav-customers" },
        staff: { apiRole: "Staff", title: "គ្រប់គ្រងបុគ្គលិក", navId: "nav-staff" },
        delivery: { apiRole: "Delivery Staff", title: "គ្រប់គ្រងអ្នកដឹកជញ្ជូន", navId: "nav-delivery" },
        restaurants: { apiRole: "Restaurant", title: "គ្រប់គ្រងម្ចាស់ភោជនីយដ្ឋាន", navId: "nav-restaurants" },
    };
    const currentRoleInfo = roleMap[roleSlug] || {
        apiRole: "",
        title: "គ្រប់គ្រងអ្នកប្រើប្រាស់",
        navId: null,
    };

    const pageTitle = document.getElementById("pageTitle");
    if (pageTitle) pageTitle.textContent = currentRoleInfo.title;
    document.title = `${currentRoleInfo.title} - GROUP3 Admin`;
    if (currentRoleInfo.navId) document.getElementById(currentRoleInfo.navId)?.classList.add("active");

    const modal = document.getElementById("userModal");
    const addBtn = document.getElementById("addUserBtn");
    const closeBtns = document.querySelectorAll(".close-modal");
    const form = document.getElementById("userForm");
    const modalTitle = document.getElementById("modalTitle");
    const passwordHelp = document.getElementById("passwordHelp");
    const userPasswordInput = document.getElementById("userPassword");
    const userAvatarInput = document.getElementById("userAvatar");
    const userAvatarPreview = document.getElementById("userAvatarPreview");
    const userAvatarFileName = document.getElementById("userAvatarFileName");
    const tableContainer = document.getElementById("userTable");
    const totalUserCount = document.getElementById("totalUserCount");
    const userSearch = document.getElementById("userSearch");

    let allUsers = [];

    async function authFetch(url, options = {}) {
        const headers = { ...(options.headers || {}) };
        const token = localStorage.getItem("of_access_token");
        if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
        return fetch(url, { ...options, headers });
    }

    function normalizeRoleName(role) {
        return String(role || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
    }

    function roleMatchesCurrentPage(user) {
        if (!currentRoleInfo.apiRole) return true;
        const expected = normalizeRoleName(currentRoleInfo.apiRole);
        const actual = normalizeRoleName(user.role_name);
        if (expected === "delivery staff") return ["delivery staff", "delivery", "driver"].includes(actual);
        if (expected === "restaurant") return ["restaurant", "restaurant owner", "owner"].includes(actual);
        return actual === expected;
    }

    function escapeHtml(value) {
        return String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function avatarInitials(name) {
        const words = String(name || "U").trim().split(/\s+/).filter(Boolean);
        return words.slice(0, 2).map((word) => word[0]).join("").toUpperCase() || "U";
    }

    function avatarUrl(user) {
        return user.avatar_url || user.avatar || "";
    }

    function userAvatarHtml(user) {
        const src = avatarUrl(user);
        if (src) return `<span class="user-avatar"><img src="${escapeHtml(src)}" alt=""></span>`;
        return `<span class="user-avatar">${escapeHtml(avatarInitials(user.name))}</span>`;
    }

    function setAvatarPreview(src, name = "") {
        if (!userAvatarPreview) return;
        if (src) {
            userAvatarPreview.innerHTML = `<img src="${escapeHtml(src)}" alt="${escapeHtml(name || "User")}">`;
        } else {
            userAvatarPreview.innerHTML = '<i class="fas fa-user"></i>';
        }
    }

    function resetAvatarInput(src = "", name = "") {
        if (userAvatarInput) userAvatarInput.value = "";
        if (userAvatarFileName) {
            userAvatarFileName.textContent = src ? "រក្សារូបបច្ចុប្បន្ន" : "មិនទាន់ជ្រើសរូប";
        }
        setAvatarPreview(src, name);
    }

    function openAddModal() {
        form.reset();
        document.getElementById("userId").value = "";
        resetAvatarInput();
        if (currentRoleInfo.apiRole) document.getElementById("userRole").value = currentRoleInfo.apiRole;
        modalTitle.textContent = "បន្ថែមអ្នកប្រើប្រាស់ថ្មី";
        userPasswordInput.required = true;
        passwordHelp.style.display = "none";
        modal.classList.add("active");
    }

    function closeModal() {
        modal.classList.remove("active");
    }

    function renderTable(users) {
        if (!tableContainer) return;
        if (!users || users.length === 0) {
            tableContainer.innerHTML = '<div class="empty">មិនមានទិន្នន័យទេ</div>';
            return;
        }

        const rows = users.map((user) => {
            const statusColor = user.status === "Active" ? "green" : "gray";
            return `
                <tr>
                    <td>
                        <div class="user-name-cell">
                            ${userAvatarHtml(user)}
                            <strong>${escapeHtml(user.name)}</strong>
                        </div>
                    </td>
                    <td>${escapeHtml(user.email)}</td>
                    <td>${escapeHtml(user.phone || "-")}</td>
                    <td><span class="badge" style="background:#e2e8f0; color:#475569;">${escapeHtml(user.role_name)}</span></td>
                    <td><span class="badge" style="background:${statusColor}; color:white;">${escapeHtml(user.status || "Active")}</span></td>
                    <td>
                        <button class="btn edit-btn" data-id="${escapeHtml(user.id)}" style="background:#f59e0b; color:white; padding:6px 12px; margin-right:8px; font-size:12px;">កែប្រែ</button>
                        <button class="btn delete-btn" data-id="${escapeHtml(user.id)}" style="background:#ef4444; color:white; padding:6px 12px; font-size:12px;">លុប</button>
                    </td>
                </tr>
            `;
        }).join("");

        tableContainer.innerHTML = `
            <table width="100%" cellspacing="0" cellpadding="0" style="text-align:left;">
                <thead>
                    <tr>
                        <th>អ្នកប្រើប្រាស់</th>
                        <th>អ៊ីមែល</th>
                        <th>លេខទូរស័ព្ទ</th>
                        <th>តួនាទី</th>
                        <th>ស្ថានភាព</th>
                        <th>សកម្មភាព</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        `;

        document.querySelectorAll(".edit-btn").forEach((btn) => {
            btn.addEventListener("click", (event) => openEditModal(event.currentTarget.dataset.id));
        });
        document.querySelectorAll(".delete-btn").forEach((btn) => {
            btn.addEventListener("click", (event) => deleteUser(event.currentTarget.dataset.id));
        });
    }

    async function loadUsers() {
        tableContainer.innerHTML = '<div class="empty">កំពុងទាញយកទិន្នន័យ...</div>';
        const params = new URLSearchParams();
        if (currentRoleInfo.apiRole) params.set("role_name", currentRoleInfo.apiRole);
        const url = params.toString() ? `/api/users?${params.toString()}` : "/api/users";

        try {
            const response = await authFetch(url, { cache: "no-store" });
            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.detail || data.error || "Failed to load");
            }
            allUsers = Array.isArray(data.users) ? data.users : [];
            if (currentRoleInfo.apiRole && allUsers.length === 0) {
                const fallbackResponse = await authFetch("/api/users", { cache: "no-store" });
                const fallbackData = await fallbackResponse.json();
                if (fallbackResponse.ok && fallbackData.success && Array.isArray(fallbackData.users)) {
                    allUsers = fallbackData.users.filter(roleMatchesCurrentPage);
                }
            }
            totalUserCount.textContent = allUsers.length;
            renderTable(allUsers);
        } catch (error) {
            tableContainer.innerHTML = `<div class="empty" style="color:red;">ទាញយកទិន្នន័យមិនបាន: ${escapeHtml(error.message)}</div>`;
        }
    }

    function openEditModal(id) {
        const user = allUsers.find((item) => item.id === id);
        if (!user) return;

        document.getElementById("userId").value = user.id;
        document.getElementById("userName").value = user.name || "";
        document.getElementById("userEmail").value = user.email || "";
        document.getElementById("userPhone").value = user.phone || "";
        document.getElementById("userRole").value = user.role_name || "Customer";
        document.getElementById("userStatus").value = user.status || "Active";
        resetAvatarInput(avatarUrl(user), user.name);

        userPasswordInput.required = false;
        passwordHelp.style.display = "block";
        modalTitle.textContent = "កែប្រែព័ត៌មានអ្នកប្រើប្រាស់";
        modal.classList.add("active");
    }

    async function saveUser(event) {
        event.preventDefault();
        const id = document.getElementById("userId").value;
        const payload = new FormData();
        payload.append("name", document.getElementById("userName").value);
        payload.append("email", document.getElementById("userEmail").value);
        payload.append("phone", document.getElementById("userPhone").value);
        payload.append("role_name", document.getElementById("userRole").value);
        payload.append("status", document.getElementById("userStatus").value);

        const password = document.getElementById("userPassword").value;
        if (password) payload.append("password", password);

        const avatarFile = userAvatarInput?.files?.[0];
        if (avatarFile) payload.append("avatar", avatarFile);

        saveBtn.disabled = true;
        saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> រក្សាទុក...';
        try {
            const response = await authFetch(id ? `/api/users/${id}` : "/api/users", {
                method: id ? "PUT" : "POST",
                body: payload,
            });
            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.detail || data.error || "រក្សាទុកមិនបាន");
            }
            closeModal();
            toast(id ? "បានកែប្រែដោយជោគជ័យ" : "បានបន្ថែមដោយជោគជ័យ");
            await loadUsers();
        } catch (error) {
            alert(error.message || "Request failed");
        } finally {
            saveBtn.disabled = false;
            saveBtn.innerHTML = 'រក្សាទុក';
        }
    }

    async function deleteUser(id) {
        if (!confirm("តើអ្នកប្រាកដជាចង់លុបអ្នកប្រើប្រាស់នេះទេ?")) return;
        try {
            const response = await authFetch(`/api/users/${id}`, { method: "DELETE" });
            const data = await response.json();
            if (!response.ok || !data.success) {
                throw new Error(data.detail || data.error || "លុបមិនបាន");
            }
            toast("បានលុបដោយជោគជ័យ");
            await loadUsers();
        } catch (error) {
            alert(error.message || "Request failed");
        }
    }

    addBtn?.addEventListener("click", openAddModal);
    closeBtns.forEach((btn) => btn.addEventListener("click", closeModal));
    userAvatarInput?.addEventListener("change", () => {
        const file = userAvatarInput.files?.[0];
        if (!file) {
            resetAvatarInput();
            return;
        }
        if (userAvatarFileName) userAvatarFileName.textContent = file.name;
        setAvatarPreview(URL.createObjectURL(file), file.name);
    });
    userSearch?.addEventListener("input", (event) => {
        const value = event.target.value.toLowerCase();
        renderTable(allUsers.filter((user) => (
            String(user.name || "").toLowerCase().includes(value)
            || String(user.email || "").toLowerCase().includes(value)
            || String(user.phone || "").includes(value)
        )));
    });
    form?.addEventListener("submit", saveUser);

    loadUsers();
});
