/**
 * Product management module — CRUD for menu items and categories.
 */
const foodsState = {
    search: "",
    editingFoodId: "",
};

async function loadFoodManagementData() {
    const [categories, foods] = await Promise.all([
        api("/categories?include_inactive=true").catch(() => ({ categories: [] })),
        api("/foods?include_inactive=true").catch(() => ({ foods: [] })),
    ]);
    state.categories = categories.categories || [];
    state.foods = foods.foods || [];
}

function foodForm() {
    return document.querySelector("#dashboardFoodForm");
}

function syncProductHeader() {
    document.title = "Products - Dashboard";
    document.querySelector(".dashboard-kicker").innerHTML = "Module &middot; Products";
    document.querySelector(".dashboard-header h1").textContent = "Product Management";
    document.querySelector(".dashboard-header p").textContent = "Insert, update, delete, and control menu stock from one dashboard.";
}

function setFoodFormMode(food = null) {
    const form = foodForm();
    foodsState.editingFoodId = food ? food.id : "";
    document.querySelector("#dashboardFoodFormTitle").textContent = food ? "Edit Product" : "Add Product";
    const submitButton = document.querySelector("#dashboardFoodSubmit");
    if (submitButton) {
        submitButton.textContent = food ? "Update product" : "Save product";
    }
    document.querySelector("#dashboardFoodCancel").hidden = !food;
    form.elements.food_id.value = food ? food.id : "";
}

function resetFoodForm() {
    const form = foodForm();
    form.reset();
    setFoodFormMode(null);
    renderCategoryOptions();
    form.elements.delivery_time.value = "5-20 min";
    form.elements.status.value = "Active";
}

function renderCategoryOptions(selectedId = "") {
    const select = document.querySelector("#dashboardFoodForm select[name='category_id']");
    if (!state.categories.length) {
        select.innerHTML = `<option value="" disabled selected>Add a category first</option>`;
        return;
    }
    select.innerHTML = state.categories.map((category) => {
        const inactive = category.status === "Inactive" ? " (Inactive)" : "";
        return `<option value="${escapeHtml(category.id)}">${escapeHtml(category.name)}${inactive}</option>`;
    }).join("");
    if (selectedId) select.value = selectedId;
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
                        <td><button class="ghost-btn" type="button" data-toggle-category="${escapeHtml(category.id)}">
                            ${category.status === "Active" ? "Disable" : "Enable"}
                        </button></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderFoodTable() {
    const node = document.querySelector("#dashboardFoodTable");
    const needle = foodsState.search.toLowerCase();
    const foods = state.foods.filter((food) => {
        const haystack = `${food.name} ${food.description || ""} ${food.category_name || ""} ${food.status || ""}`.toLowerCase();
        return haystack.includes(needle);
    });
    if (!foods.length) {
        node.innerHTML = `<div class="empty">No products found.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead>
                <tr>
                    <th>Product</th>
                    <th>Category</th>
                    <th>Price</th>
                    <th>Stock</th>
                    <th>Status</th>
                    <th>Action</th>
                </tr>
            </thead>
            <tbody>
                ${foods.map((food) => {
                    const discount = discountPercent(food);
                    return `
                    <tr>
                        <td><strong>${escapeHtml(food.name)}</strong><br><span>${escapeHtml(food.detail || food.description || "")}</span></td>
                        <td>${escapeHtml(food.category_name || "-")}</td>
                        <td><div class="dashboard-price-stack">
                            ${discount ? `<span>${money(originalPrice(food))}</span>` : ""}
                            <strong>${money(food.price)}</strong>
                            ${discount ? `<em>${discount}% off</em>` : ""}
                        </div></td>
                        <td>${numberLabel(food.stock)}</td>
                        <td><span class="badge ${statusClass(food.status)}">${escapeHtml(food.status)}</span></td>
                        <td>
                            <div class="row-actions">
                                <button class="status-btn secondary" type="button" data-edit-food="${escapeHtml(food.id)}">Edit</button>
                                <button class="ghost-btn" type="button" data-toggle-food="${escapeHtml(food.id)}">
                                    ${food.status === "Active" ? "Disable" : "Enable"}
                                </button>
                                <button class="ghost-btn danger-btn" type="button" data-delete-food="${escapeHtml(food.id)}">Delete</button>
                            </div>
                        </td>
                    </tr>`;
                }).join("")}
            </tbody>
        </table>
    `;
}

function renderFoodsPage() {
    const editingFood = state.foods.find((item) => item.id === foodsState.editingFoodId);
    renderCategoryOptions(editingFood ? editingFood.category_id : "");
    renderCategoryTable();
    renderFoodTable();
}

async function createCategory(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    try {
        await api("/categories", {
            method: "POST",
            body: JSON.stringify({
                name: form.get("name"),
                description: form.get("description"),
            }),
        });
        formNode.reset();
        await loadFoodManagementData();
        renderFoodsPage();
        toast("Category saved");
    } catch (error) {
        toast(error.message);
    }
}

function buildFoodPayload(formNode) {
    const form = new FormData(formNode);
    const originalPrice = form.get("original_price");
    return {
        category_id: form.get("category_id"),
        name: form.get("name"),
        description: form.get("description"),
        price: Number(form.get("price")),
        original_price: originalPrice === "" ? null : Number(originalPrice),
        discount_percent: Number(form.get("discount_percent") || 0),
        delivery_time: form.get("delivery_time") || "5-20 min",
        stock: Number(form.get("stock")),
        image: form.get("image"),
        detail: form.get("detail"),
        status: form.get("status") || "Active",
    };
}

async function saveFood(event) {
    event.preventDefault();
    const formNode = event.currentTarget;
    const foodId = formNode.elements.food_id.value;
    const payload = buildFoodPayload(formNode);
    const path = foodId ? `/foods/${foodId}` : "/foods";
    const method = foodId ? "PUT" : "POST";
    try {
        await api(path, { method, body: JSON.stringify(payload) });
        resetFoodForm();
        await loadFoodManagementData();
        renderFoodsPage();
        toast(foodId ? "Product updated" : "Product saved");
    } catch (error) {
        toast(error.message);
    }
}

function editFood(foodId) {
    const food = state.foods.find((item) => item.id === foodId);
    if (!food) return;
    const form = foodForm();
    setFoodFormMode(food);
    renderCategoryOptions(food.category_id || "");
    form.elements.category_id.value = food.category_id || "";
    form.elements.name.value = food.name || "";
    form.elements.price.value = Number(food.price || 0);
    form.elements.original_price.value = food.original_price ?? "";
    form.elements.discount_percent.value = Number(food.discount_percent || 0);
    form.elements.delivery_time.value = food.delivery_time || "5-20 min";
    form.elements.stock.value = Number(food.stock || 0);
    form.elements.status.value = food.status || "Active";
    form.elements.image.value = food.image || "";
    form.elements.description.value = food.description || "";
    form.elements.detail.value = food.detail || "";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function toggleFood(foodId) {
    const food = state.foods.find((item) => item.id === foodId);
    if (!food) return;
    try {
        await api(`/foods/${food.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: food.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadFoodManagementData();
        renderFoodsPage();
        toast("Product status updated");
    } catch (error) {
        toast(error.message);
    }
}

async function deleteFood(foodId) {
    const food = state.foods.find((item) => item.id === foodId);
    if (!food) return;
    if (!window.confirm(`Delete product "${food.name}"?`)) return;
    try {
        await api(`/foods/${food.id}`, { method: "DELETE" });
        if (foodsState.editingFoodId === food.id) resetFoodForm();
        await loadFoodManagementData();
        renderFoodsPage();
        toast("Product deleted");
    } catch (error) {
        toast(error.message);
    }
}

async function toggleCategory(categoryId) {
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category) return;
    try {
        await api(`/categories/${category.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: category.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadFoodManagementData();
        renderFoodsPage();
        toast("Category status updated");
    } catch (error) {
        toast(error.message);
    }
}

function wireFoodsEvents() {
    document.querySelector("#dashboardCategoryForm")?.addEventListener("submit", createCategory);
    foodForm().addEventListener("submit", saveFood);
    document.querySelector("#dashboardFoodCancel").addEventListener("click", resetFoodForm);
    document.querySelector("#dashboardFoodSearch").addEventListener("input", (event) => {
        foodsState.search = event.target.value;
        renderFoodTable();
    });
    document.querySelector("#dashboardFoodTable").addEventListener("click", (event) => {
        const edit = event.target.closest("button[data-edit-food]");
        const toggle = event.target.closest("button[data-toggle-food]");
        const remove = event.target.closest("button[data-delete-food]");
        if (edit) editFood(edit.dataset.editFood);
        if (toggle) toggleFood(toggle.dataset.toggleFood);
        if (remove) deleteFood(remove.dataset.deleteFood);
    });
    document.querySelector("#dashboardCategoryTable")?.addEventListener("click", (event) => {
        const button = event.target.closest("button[data-toggle-category]");
        if (button) toggleCategory(button.dataset.toggleCategory);
    });
}

async function initFoods() {
    if (!checkAccess()) return;
    initSidebar("foods");
    syncProductHeader();
    wireFoodsEvents();
    try {
        await loadFoodManagementData();
        resetFoodForm();
        renderFoodsPage();
    } catch (error) {
        toast(error.message);
    }
}

initFoods();
