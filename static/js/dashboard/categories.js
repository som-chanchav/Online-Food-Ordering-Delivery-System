/**
 * Category management module.
 */
const categoriesState = {
    editingCategoryId: "",
};

async function loadCategoryManagementData() {
    const categories = await api("/categories?include_inactive=true").catch(() => ({ categories: [] }));
    state.categories = categories.categories || [];
}

function categoryForm() {
    return document.querySelector("#dashboardCategoryForm");
}

function setCategoryFormMode(category = null) {
    const form = categoryForm();
    categoriesState.editingCategoryId = category ? category.id : "";
    document.querySelector("#dashboardCategoryFormTitle").textContent = category ? "Edit Category" : "Add Category";
    document.querySelector("#dashboardCategorySubmit").textContent = category ? "Update Category" : "Save Category";
    document.querySelector("#dashboardCategoryCancel").hidden = !category;
    form.elements.category_id.value = category ? category.id : "";
}

function resetCategoryForm() {
    const form = categoryForm();
    form.reset();
    setCategoryFormMode(null);
}

function renderCategoryTable() {
    const node = document.querySelector("#dashboardCategoryTable");
    if (!state.categories.length) {
        node.innerHTML = `<div class="empty">No categories.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead><tr><th>Category</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
                ${state.categories.map((category) => `
                    <tr>
                        <td><strong>${escapeHtml(category.name)}</strong><br><span>${escapeHtml(category.description || "")}</span></td>
                        <td><span class="badge ${statusClass(category.status)}">${escapeHtml(category.status)}</span></td>
                        <td>
                            <div class="row-actions">
                                <button class="status-btn secondary" type="button" data-edit-category="${escapeHtml(category.id)}">Edit</button>
                                <button class="ghost-btn" type="button" data-toggle-category="${escapeHtml(category.id)}">
                                    ${category.status === "Active" ? "Disable" : "Enable"}
                                </button>
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

async function saveCategory(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const categoryId = formNode.elements.category_id.value;
    const payload = {
        name: formNode.elements.name.value,
        description: formNode.elements.description.value,
    };
    const path = categoryId ? `/categories/${categoryId}` : "/categories";
    const method = categoryId ? "PUT" : "POST";
    try {
        await api(path, { method, body: JSON.stringify(payload) });
        resetCategoryForm();
        await loadCategoryManagementData();
        renderCategoryTable();
        toast(categoryId ? "Category updated" : "Category saved");
    } catch (error) {
        toast(error.message);
    }
}

function editCategory(categoryId) {
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category) return;
    const form = categoryForm();
    setCategoryFormMode(category);
    form.elements.name.value = category.name || "";
    form.elements.description.value = category.description || "";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function toggleCategoryStatus(categoryId) {
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category) return;
    try {
        await api(`/categories/${category.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: category.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadCategoryManagementData();
        renderCategoryTable();
        toast("Category status updated");
    } catch (error) {
        toast(error.message);
    }
}

function wireCategoriesEvents() {
    categoryForm().addEventListener("submit", saveCategory);
    document.querySelector("#dashboardCategoryCancel").addEventListener("click", resetCategoryForm);
    document.querySelector("#dashboardCategoryTable").addEventListener("click", (event) => {
        const edit = event.target.closest("button[data-edit-category]");
        const toggle = event.target.closest("button[data-toggle-category]");
        if (edit) editCategory(edit.dataset.editCategory);
        if (toggle) toggleCategoryStatus(toggle.dataset.toggleCategory);
    });
}

async function initCategories() {
    if (!checkAccess()) return;
    initSidebar("foods");
    wireCategoriesEvents();
    try {
        await loadCategoryManagementData();
        resetCategoryForm();
        renderCategoryTable();
    } catch (error) {
        toast(error.message);
    }
}

initCategories();