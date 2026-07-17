/**
 * Foods management module — CRUD for menu items and categories.
 */
const foodsState = { search: "" };

function renderCategoryOptions() {
    const select = document.querySelector("#dashboardFoodForm select[name='category_id']");
    const active = state.categories.filter((category) => category.status !== "Inactive");
    select.innerHTML = active.map((category) => `<option value="${category.id}">${category.name}</option>`).join("");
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
                        <td><strong>${category.name}</strong><br><span>${category.description || ""}</span></td>
                        <td><span class="badge">${category.status}</span></td>
                        <td><button class="ghost-btn" type="button" data-toggle-category="${category.id}">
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
        const haystack = `${food.name} ${food.description || ""} ${food.category_name || ""}`.toLowerCase();
        return haystack.includes(needle);
    });
    if (!foods.length) {
        node.innerHTML = `<div class="empty">No food items found.</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead><tr><th>Food</th><th>Category</th><th>Price</th><th>Stock</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
                ${foods.map((food) => {
                    const discount = discountPercent(food);
                    return `
                    <tr>
                        <td><strong>${food.name}</strong><br><span>${food.detail || food.description || ""}</span></td>
                        <td>${food.category_name || "-"}</td>
                        <td><div class="dashboard-price-stack">
                            ${discount ? `<span>${money(originalPrice(food))}</span>` : ""}
                            <strong>${money(food.price)}</strong>
                            ${discount ? `<em>${discount}% off</em>` : ""}
                        </div></td>
                        <td>${food.stock}</td>
                        <td><span class="badge">${food.status}</span></td>
                        <td><button class="ghost-btn" type="button" data-toggle-food="${food.id}">
                            ${food.status === "Active" ? "Disable" : "Enable"}
                        </button></td>
                    </tr>`;
                }).join("")}
            </tbody>
        </table>
    `;
}

async function createCategory(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
        await api("/categories", { method: "POST", body: JSON.stringify({ name: form.get("name"), description: form.get("description") }) });
        event.currentTarget.reset();
        await loadDashboardData();
        renderCategoryOptions(); renderCategoryTable(); renderFoodTable();
        toast("Category saved");
    } catch (error) { toast(error.message); }
}

async function createFood(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
        category_id: form.get("category_id"), name: form.get("name"), description: form.get("description"),
        price: Number(form.get("price")), discount_percent: Number(form.get("discount_percent") || 0),
        delivery_time: form.get("delivery_time") || "5-20 min", stock: Number(form.get("stock")),
        image: form.get("image"), detail: form.get("detail"),
    };
    if (form.get("original_price")) payload.original_price = Number(form.get("original_price"));
    try {
        await api("/foods", { method: "POST", body: JSON.stringify(payload) });
        event.currentTarget.reset();
        await loadDashboardData();
        renderFoodTable();
        toast("Food saved");
    } catch (error) { toast(error.message); }
}

async function toggleFood(foodId) {
    const food = state.foods.find((item) => item.id === foodId);
    if (!food) return;
    try {
        await api(`/foods/${food.id}`, { method: "PUT", body: JSON.stringify({ status: food.status === "Active" ? "Inactive" : "Active" }) });
        await loadDashboardData(); renderFoodTable(); toast("Food status updated");
    } catch (error) { toast(error.message); }
}

async function toggleCategory(categoryId) {
    const category = state.categories.find((item) => item.id === categoryId);
    if (!category) return;
    try {
        await api(`/categories/${category.id}`, { method: "PUT", body: JSON.stringify({ status: category.status === "Active" ? "Inactive" : "Active" }) });
        await loadDashboardData(); renderCategoryTable(); toast("Category status updated");
    } catch (error) { toast(error.message); }
}

function wireFoodsEvents() {
    document.querySelector("#dashboardCategoryForm").addEventListener("submit", createCategory);
    document.querySelector("#dashboardFoodForm").addEventListener("submit", createFood);
    document.querySelector("#dashboardFoodSearch").addEventListener("input", (event) => {
        foodsState.search = event.target.value; renderFoodTable();
    });
    document.querySelector("#dashboardFoodTable").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-toggle-food]");
        if (button) toggleFood(button.dataset.toggleFood);
    });
    document.querySelector("#dashboardCategoryTable").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-toggle-category]");
        if (button) toggleCategory(button.dataset.toggleCategory);
    });
}

async function initFoods() {
    if (!checkAccess()) return;
    wireFoodsEvents();
    try {
        await loadDashboardData();
        renderCategoryOptions(); renderCategoryTable(); renderFoodTable();
    } catch (error) { toast(error.message); }
}

initFoods();