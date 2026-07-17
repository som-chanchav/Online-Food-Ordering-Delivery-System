/**
 * Separate product pages for insert, update, and delete workflows.
 */
const productPageState = {
    foods: [],
    categories: [],
    indexSearch: "",
    updateSearch: "",
    deleteSearch: "",
    editingCategoryId: "",
    stockFilter: "all",
};

const DEFAULT_PRODUCT_LOW_STOCK_LIMIT = 5;

function productLowStockLimit() {
    return Number(state.settings?.low_stock_threshold ?? DEFAULT_PRODUCT_LOW_STOCK_LIMIT);
}

async function loadProductData() {
    const [categories, foods, settings] = await Promise.all([
        api("/categories?include_inactive=true", { cache: "no-store" }).catch(() => ({ categories: [] })),
        api("/foods?include_inactive=true", { cache: "no-store" }).catch(() => ({ foods: [] })),
        api("/settings/public", { cache: "no-store" }).catch(() => ({ settings: null })),
    ]);
    productPageState.categories = categories.categories || [];
    productPageState.foods = foods.foods || [];
    state.settings = settings.settings || state.settings;
}

function productPageMode() {
    return document.querySelector("[data-product-page]")?.dataset.productPage || "";
}

function productCategoryOptions(selectedId = "") {
    if (!productPageState.categories.length) {
        return `<option value="" disabled selected>មិនទាន់មានប្រភេទ</option>`;
    }
    return productPageState.categories.map((category) => {
        const selected = String(category.id) === String(selectedId) ? "selected" : "";
        const inactive = category.status === "Inactive" ? " (Inactive)" : "";
        return `<option value="${escapeHtml(category.id)}" ${selected}>${escapeHtml(category.name)}${inactive}</option>`;
    }).join("");
}

function fillCategorySelect(form, selectedId = "") {
    const select = form?.querySelector("select[name='category_id']");
    if (select) select.innerHTML = productCategoryOptions(selectedId);
}

function buildProductFormData(formNode) {
    const form = new FormData(formNode);
    // FastAPI expects numbers, not empty strings for optional number fields
    if (form.get("original_price") === "") form.set("original_price", "0");
    if (form.get("discount_percent") === "") form.set("discount_percent", "0");
    ["variations_json", "addons_json"].forEach((field) => {
        const value = String(form.get(field) || "").trim();
        if (!value) form.delete(field);
    });
    return form;
}

function filteredProducts(searchValue) {
    const needle = searchValue.toLowerCase();
    return productPageState.foods.filter((food) => {
        const status = String(food.status || "").toLowerCase();
        if (productPageState.stockFilter === "active" && status !== "active") return false;
        if (productPageState.stockFilter === "inactive" && status === "active") return false;
        if (productPageState.stockFilter === "low" && food.stock > productLowStockLimit()) return false;
        if (productPageState.stockFilter === "high" && food.stock < 20) return false;

        const haystack = `${food.name} ${food.category_name || ""} ${food.description || ""} ${food.status || ""}`.toLowerCase();
        return haystack.includes(needle);
    });
}

function productPriceHtml(food) {
    const discount = discountPercent(food);
    return `
        <div class="dashboard-price-stack">
            ${discount ? `<span>${money(originalPrice(food))}</span>` : ""}
            <strong>${money(food.price)}</strong>
            ${discount ? `<em>ចុះ ${discount}%</em>` : ""}
        </div>
    `;
}

function productSummaryHtml(food, showCategory = true) {
    const category = showCategory ? `<br><span>${escapeHtml(food.category_name || "មិនទាន់មានប្រភេទ")}</span>` : "";
    const image = food.image ? `<img src="${escapeHtml(food.image)}" alt="${escapeHtml(food.name)}" class="table-product-img">` : `<div class="table-product-img-placeholder"><i class="fas fa-image"></i></div>`;
    return `
        <div class="table-product-identity">
            ${image}
            <div>
                <strong>${escapeHtml(food.name)}</strong>${category}
            </div>
        </div>
    `;
}

function productIdFromUrl() {
    const params = new URLSearchParams(window.location.search);
    if (params.has("choose")) {
        sessionStorage.removeItem("selectedProductForUpdate");
        return "";
    }
    return params.get("id") || sessionStorage.getItem("selectedProductForUpdate") || "";
}

function productDashboardHref(path) {
    return typeof dashboardPathForCurrentRole === "function" ? dashboardPathForCurrentRole(path) : path;
}

function storeSelectedProduct(foodId) {
    if (foodId) sessionStorage.setItem("selectedProductForUpdate", foodId);
}

function renderFoodStats() {
    const node = document.querySelector("#foodStatsGrid");
    if (!node) return;

    const total = productPageState.foods.length;
    const active = productPageState.foods.filter((f) => String(f.status || "").toLowerCase() === "active").length;
    const inactive = total - active;
    const highStock = productPageState.foods.filter((f) => f.stock >= 20).length;
    const lowStock = productPageState.foods.filter((f) => f.stock <= productLowStockLimit()).length;

    const filter = productPageState.stockFilter;

    node.innerHTML = `
        <article class="product-kpi-card ${filter === 'all' ? 'active' : ''}" data-stock-filter="all">
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                    <span>Product សរុប</span>
                    <strong>${total}</strong>
                </div>
                <div style="padding:12px; background:#eff6ff; border-radius:12px; color:#3b82f6; font-size:20px;">
                    <i class="fas fa-utensils"></i>
                </div>
            </div>
        </article>
        <article class="product-kpi-card ${filter === 'active' ? 'active' : ''}" data-stock-filter="active">
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                    <span>Product Active</span>
                    <strong>${active}</strong>
                </div>
                <div style="padding:12px; background:#ecfdf5; border-radius:12px; color:#10b981; font-size:20px;">
                    <i class="fas fa-check-circle"></i>
                </div>
            </div>
        </article>
        <article class="product-kpi-card ${filter === 'inactive' ? 'active' : ''}" data-stock-filter="inactive">
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                    <span>Product Inactive</span>
                    <strong>${inactive}</strong>
                </div>
                <div style="padding:12px; background:#f8fafc; border-radius:12px; color:#64748b; font-size:20px;">
                    <i class="fas fa-pause-circle"></i>
                </div>
            </div>
        </article>
        <article class="product-kpi-card ${filter === 'high' ? 'active' : ''}" data-stock-filter="high">
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                    <span>ស្តុកច្រើនជាងគេ (>=20)</span>
                    <strong>${highStock}</strong>
                </div>
                <div style="padding:12px; background:#ecfdf5; border-radius:12px; color:#10b981; font-size:20px;">
                    <i class="fas fa-box-open"></i>
                </div>
            </div>
        </article>
        <article class="product-kpi-card ${filter === 'low' ? 'active' : ''}" data-stock-filter="low">
            <div style="display:flex; justify-content:space-between; align-items:flex-start;">
                <div>
                    <span>ស្តុកជិតអស់ (&lt;=${productLowStockLimit()})</span>
                    <strong>${lowStock}</strong>
                </div>
                <div style="padding:12px; background:#fef2f2; border-radius:12px; color:#ef4444; font-size:20px;">
                    <i class="fas fa-exclamation-triangle"></i>
                </div>
            </div>
        </article>
    `;

    node.querySelectorAll(".product-kpi-card").forEach((card) => {
        card.addEventListener("click", () => {
            productPageState.stockFilter = card.dataset.stockFilter;
            renderFoodStats();
            renderProductIndexTable();
        });
    });
}

function renderProductHub() {
    renderFoodStats();
    renderProductIndexTable();
}

function renderProductIndexTable() {
    const node = document.querySelector("#productIndexTable");
    if (!node) return;
    const foods = filteredProducts(productPageState.indexSearch);
    const countNode = document.querySelector("#totalProductCount");
    if (countNode) countNode.textContent = `បង្ហាញ ${foods.length} / សរុប ${productPageState.foods.length} Products`;
    node.innerHTML = `
        <table>
            <thead><tr><th>មុខម្ហូប</th><th>ប្រភេទ</th><th>តម្លៃ</th><th>ស្តុក</th><th>ស្ថានភាព</th><th>សកម្មភាព</th></tr></thead>
            <tbody>
                ${foods.map((food) => `
                    <tr data-food-id="${escapeHtml(food.id)}">
                        <td>${productSummaryHtml(food, false)}</td>
                        <td>${escapeHtml(food.category_name || "-")}</td>
                        <td>${productPriceHtml(food)}</td>
                        <td>${numberLabel(food.stock)}</td>
                        <td><span class="badge ${statusClass(food.status)}">${escapeHtml(food.status)}</span></td>
                          <td>
                              <div class="row-actions">
                                  <a class="status-btn secondary product-link-btn" href="${productDashboardHref(`/dashboard/foods/update?id=${encodeURIComponent(food.id)}`)}" data-open-update="${escapeHtml(food.id)}" style="display:inline-flex; align-items:center; gap:6px; padding:6px 12px; border-radius:6px; font-weight:500;">
                                      <i class="fas fa-edit"></i> កែប្រែ
                                  </a>
                                  <button class="ghost-btn danger-btn product-link-btn" type="button" data-delete-product="${escapeHtml(food.id)}" style="display:inline-flex; align-items:center; gap:6px; padding:6px 12px; border-radius:6px; font-weight:500;">
                                      <i class="fas fa-trash-alt"></i> លុប
                                  </button>
                              </div>
                          </td>
                    </tr>
                `).join("")}
                ${foods.length ? "" : `
                    <tr>
                        <td colspan="6"><div class="empty">រកមិនឃើញមុខម្ហូបទេ។</div></td>
                    </tr>
                `}
            </tbody>
        </table>
    `;
}

function renderUpdateTable() {
    const node = document.querySelector("#productUpdateTable");
    if (!node) return;
    const foods = filteredProducts(productPageState.updateSearch);
    if (!foods.length) {
        node.innerHTML = `<div class="empty">រកមិនឃើញមុខម្ហូបទេ។</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead><tr><th>មុខម្ហូប</th><th>តម្លៃ</th><th>ស្តុក</th><th>ស្ថានភាព</th><th>សកម្មភាព</th></tr></thead>
            <tbody>
                ${foods.map((food) => `
                    <tr data-food-id="${escapeHtml(food.id)}">
                        <td>${productSummaryHtml(food)}</td>
                        <td>${productPriceHtml(food)}</td>
                        <td>${numberLabel(food.stock)}</td>
                        <td><span class="badge ${statusClass(food.status)}">${escapeHtml(food.status)}</span></td>
                        <td><a class="status-btn secondary product-link-btn" href="${productDashboardHref(`/dashboard/foods/update?id=${encodeURIComponent(food.id)}`)}" data-open-update="${escapeHtml(food.id)}">កែ</a></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function renderDeleteTable() {
    const node = document.querySelector("#productDeleteTable");
    if (!node) return;
    const foods = filteredProducts(productPageState.deleteSearch);
    if (!foods.length) {
        node.innerHTML = `<div class="empty">រកមិនឃើញមុខម្ហូបទេ។</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead><tr><th>មុខម្ហូប</th><th>តម្លៃ</th><th>ស្តុក</th><th>ស្ថានភាព</th><th>សកម្មភាព</th></tr></thead>
            <tbody>
                ${foods.map((food) => `
                    <tr>
                        <td>${productSummaryHtml(food)}</td>
                        <td>${productPriceHtml(food)}</td>
                        <td>${numberLabel(food.stock)}</td>
                        <td><span class="badge ${statusClass(food.status)}">${escapeHtml(food.status)}</span></td>
                        <td><button class="ghost-btn danger-btn" type="button" data-delete-product="${escapeHtml(food.id)}">លុប</button></td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function categoryStatusLabel(status) {
    return status === "Active" ? "កំពុងប្រើ" : "បានបិទ";
}

function renderProductCategoryTable() {
    const node = document.querySelector("#productCategoryTable");
    if (!node) return;
    if (!productPageState.categories.length) {
        node.innerHTML = `<div class="empty">មិនទាន់មានប្រភេទម្ហូបទេ។</div>`;
        return;
    }
    node.innerHTML = `
        <table>
            <thead><tr><th>ប្រភេទម្ហូប</th><th>ស្ថានភាព</th><th>សកម្មភាព</th></tr></thead>
            <tbody>
                ${productPageState.categories.map((category) => `
                    <tr>
                        <td><strong>${escapeHtml(category.name)}</strong><br><span>${escapeHtml(category.description || "")}</span></td>
                        <td><span class="badge ${statusClass(category.status)}">${categoryStatusLabel(category.status)}</span></td>
                        <td>
                            <div class="row-actions">
                                <button class="status-btn secondary" type="button" data-edit-category="${escapeHtml(category.id)}">កែ</button>
                                <button class="ghost-btn" type="button" data-toggle-category="${escapeHtml(category.id)}">
                                    ${category.status === "Active" ? "បិទ" : "បើក"}
                                </button>
                            </div>
                        </td>
                    </tr>
                `).join("")}
            </tbody>
        </table>
    `;
}

function categoryForm() {
    return document.querySelector("#productCategoryForm");
}

function setProductCategoryFormMode(category = null) {
    const form = categoryForm();
    if (!form) return;
    productPageState.editingCategoryId = category ? category.id : "";
    form.elements.category_id.value = category ? category.id : "";
    document.querySelector("#productCategoryFormTitle").textContent = category ? "កែប្រភេទម្ហូប" : "បន្ថែមប្រភេទម្ហូប";
    document.querySelector("#productCategorySubmit").textContent = category ? "កែប្រែ" : "រក្សាទុក";
    document.querySelector("#productCategoryCancel").hidden = !category;
}

function resetProductCategoryForm() {
    const form = categoryForm();
    if (!form) return;
    form.reset();
    setProductCategoryFormMode(null);
}

async function saveProductCategory(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const categoryId = form.elements.category_id.value;
    const payload = {
        name: form.elements.name.value,
        description: form.elements.description.value,
    };
    try {
        await api(categoryId ? `/categories/${categoryId}` : "/categories", {
            method: categoryId ? "PUT" : "POST",
            body: JSON.stringify(payload),
        });
        await loadProductData();
        resetProductCategoryForm();
        renderProductCategoryTable();
        toast(categoryId ? "បានកែប្រភេទម្ហូប" : "បានបន្ថែមប្រភេទម្ហូប");
    } catch (error) {
        toast(error.message);
    }
}

function editProductCategory(categoryId) {
    const category = productPageState.categories.find((item) => String(item.id) === String(categoryId));
    const form = categoryForm();
    if (!category || !form) return;
    setProductCategoryFormMode(category);
    form.elements.name.value = category.name || "";
    form.elements.description.value = category.description || "";
    form.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function toggleProductCategory(categoryId) {
    const category = productPageState.categories.find((item) => String(item.id) === String(categoryId));
    if (!category) return;
    try {
        await api(`/categories/${category.id}`, {
            method: "PUT",
            body: JSON.stringify({ status: category.status === "Active" ? "Inactive" : "Active" }),
        });
        await loadProductData();
        renderProductCategoryTable();
        toast("បានកែស្ថានភាពប្រភេទម្ហូប");
    } catch (error) {
        toast(error.message);
    }
}

function resetInsertForm() {
    const form = document.querySelector("#productInsertForm");
    if (!form) return;
    form.reset();
    fillCategorySelect(form);
    applyInsertDefaults(form);
}

function applyInsertDefaults(form) {
    if (!form) return;
    form.elements.delivery_time.value = "5-20 min";
    form.elements.status.value = "Active";
    showImagePreview(form, "");
    updateInsertSummary(form);
}

async function insertProduct(event) {
    event.preventDefault();
    const form = event.currentTarget;
    try {
        const formData = buildProductFormData(form);
        await api("/foods", {
            method: "POST",
            body: formData,
            // Let the browser set the Content-Type for multipart/form-data
            headers: {
                "Content-Type": null,
            },
        });
        await loadProductData();
        resetInsertForm();
        toast("បានបន្ថែមមុខម្ហូប");
    } catch (error) {
        toast(error.message);
    }
}

function showImagePreview(form, imageUrl) {
    const preview = form?.querySelector("#imagePreview") || document.querySelector("#imagePreview");
    if (!preview) return;
    const field = preview.closest(".product-image-field");
    const area = preview.closest(".image-upload-area");
    if (imageUrl) {
        preview.src = imageUrl;
        preview.style.display = "block";
        field?.classList.add("has-preview");
        area?.classList.add("has-preview");
    } else {
        preview.removeAttribute("src");
        preview.style.display = "none";
        field?.classList.remove("has-preview");
        area?.classList.remove("has-preview");
    }
}

function updateInsertSummary(form = document.querySelector("#productInsertForm")) {
    if (!form) return;
    const category = form.elements.category_id?.selectedOptions?.[0]?.textContent || "-";
    const status = form.elements.status?.value || "Active";
    const stock = Number(form.elements.stock?.value || 0);
    const discount = Number(form.elements.discount_percent?.value || 0);
    const delivery = form.elements.delivery_time?.value || "5-20 min";

    const setText = (selector, value) => {
        const node = document.querySelector(selector);
        if (node) node.textContent = value;
    };

    setText("#insertSummaryCategory", category);
    setText("#insertSummaryStatus", status);
    setText("#insertSummaryStock", `${numberLabel(stock)} ${stock === 1 ? "item" : "items"}`);
    setText("#insertSummaryDiscount", `${numberLabel(discount)}%`);
    setText("#insertSummaryDelivery", delivery);
}

function populatePremiumSummary(food) {
    const summaryList = document.querySelector("#productSummaryList");
    if (!summaryList) return;

    const summaryData = [
        { label: "Category", value: food.category_name || "-" },
        { label: "Status", value: `<span class="badge ${statusClass(food.status)}">${food.status}</span>` },
        { label: "Stock", value: numberLabel(food.stock) },
        { label: "Price", value: `<strong>${money(food.price)}</strong>` },
        { label: "Discount", value: `${discountPercent(food)}%` },
        { label: "Rating", value: `${ratingLabel(food.rating)} (${reviewCountLabel(food.review_count)})` },
        { label: "Created", value: formatOrderDate(food.created_at) },
        { label: "Updated", value: formatOrderDate(food.updated_at || food.created_at) },
    ];

    summaryList.innerHTML = summaryData.map(item => `
        <li><span>${item.label}</span><span>${item.value}</span></li>
    `).join('');
}

function updateUpdateSummary(form = document.querySelector("#productUpdateForm")) {
    const summaryList = document.querySelector("#productSummaryList");
    if (!summaryList || !form) return;

    const category = form.elements.category_id?.selectedOptions?.[0]?.textContent || "-";
    const status = form.elements.status?.value || "Active";
    const stock = Number(form.elements.stock?.value || 0);
    const price = Number(form.elements.price?.value || 0);
    const discount = Number(form.elements.discount_percent?.value || 0);
    const delivery = form.elements.delivery_time?.value || "-";
    const productId = form.elements.food_id?.value || "-";

    const summaryData = [
        { label: "Category", value: category },
        { label: "Status", value: `<span class="badge ${statusClass(status)}">${escapeHtml(status)}</span>` },
        { label: "Stock", value: `${numberLabel(stock)} ${stock === 1 ? "item" : "items"}` },
        { label: "Price", value: `<strong>${money(price)}</strong>` },
        { label: "Discount", value: `${numberLabel(discount)}%` },
        { label: "Delivery Time", value: delivery },
        { label: "Product ID", value: `<small>${escapeHtml(productId)}</small>` },
    ];

    summaryList.innerHTML = summaryData.map((item) => `
        <li><span>${item.label}</span><span>${item.value}</span></li>
    `).join("");
}

function populatePremiumMeta(food) {
    const updatedDate = document.querySelector("#meta-updated-date");
    const productId = document.querySelector("#meta-product-id");
    if (updatedDate) updatedDate.textContent = formatOrderDate(food.updated_at || food.created_at);
    if (productId) productId.textContent = food.id;
    const statusBadge = document.querySelector("#meta-status-badge .badge");
    if (statusBadge) {
        statusBadge.textContent = food.status;
        statusBadge.className = `badge ${statusClass(food.status)}`;
    }
}

function showUpdateForm(foodId) {
    const food = productPageState.foods.find((item) => String(item.id) === String(foodId));
    const form = document.querySelector("#productUpdateForm");
    if (!food || !form) return;
    storeSelectedProduct(food.id);
    fillCategorySelect(form, food.category_id || "");
    form.elements.food_id.value = food.id;
    form.elements.category_id.value = food.category_id || "";
    form.elements.name.value = food.name || "";
    form.elements.price.value = Number(food.price || 0);
    form.elements.original_price.value = food.original_price ?? "";
    form.elements.discount_percent.value = Number(food.discount_percent || 0);
    form.elements.stock.value = Number(food.stock || 0);
    form.elements.delivery_time.value = food.delivery_time || "5-20 min";
    form.elements.status.value = food.status || "Active";
    form.elements.image_url.value = food.image || "";
    showImagePreview(form, food.image);
    form.elements.description.value = food.description || "";
    form.elements.detail.value = food.detail || "";
    if (form.elements.variations_json) {
        form.elements.variations_json.value = JSON.stringify(food.variations || [], null, 2);
    }
    if (form.elements.addons_json) {
        form.elements.addons_json.value = JSON.stringify(food.addons || [], null, 2);
    }

    populatePremiumMeta(food);
    updateUpdateSummary(form);
    const editorHeader = document.querySelector("#productUpdateFormContainer .premium-header .header-content");
    if (editorHeader) {
        const title = editorHeader.querySelector("h1");
        const subtitle = editorHeader.querySelector("p");
        const breadcrumb = editorHeader.querySelector("#updateBreadcrumbLabel");
        if (title) title.textContent = `Update ${food.name}`;
        if (subtitle) subtitle.textContent = `Edit price, stock, image, and availability for "${food.name}".`;
        if (breadcrumb) breadcrumb.textContent = food.name || "Update Product";
    }

    document.querySelector("#productUpdateSelectPanel").hidden = true;
    document.querySelector("#productUpdateFormContainer").hidden = false;
    if (window.lucide) lucide.createIcons();
    document.querySelector("#productUpdateFormContainer").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function updateProduct(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const foodId = form.elements.food_id.value;
    if (!foodId) {
        toast("សូមជ្រើសរើសមុខម្ហូបជាមុន");
        return;
    }
    try {
        const formData = buildProductFormData(form);
        const result = await api(`/foods/${encodeURIComponent(foodId)}`, {
            method: "PUT",
            body: formData,
            headers: {
                "Content-Type": null,
            },
        });
        await loadProductData();
        if (result.food) {
            const index = productPageState.foods.findIndex((item) => String(item.id) === String(foodId));
            if (index >= 0) productPageState.foods[index] = result.food;
        }
        renderUpdateTable();
        showUpdateForm(foodId);
        toast("បានកែមុខម្ហូប");
    } catch (error) {
        toast(error.message);
    }
}

async function deleteProduct(foodId, triggerButton = null) {
    const food = productPageState.foods.find((item) => String(item.id) === String(foodId));
    if (!foodId) {
        toast("រកមិនឃើញ ID មុខម្ហូប");
        return;
    }
    const foodName = food?.name || "this product";
    if (!window.confirm(`តើអ្នកចង់លុប "${foodName}" មែនទេ?\n\nOK = លុប\nCancel = មិនលុប`)) return;
    if (triggerButton) {
        triggerButton.disabled = true;
        triggerButton.textContent = "កំពុងលុប...";
    }
    try {
        await api(`/foods/${encodeURIComponent(foodId)}`, { method: "DELETE" });
        await loadProductData();
        if (productPageMode() === "delete") {
            renderDeleteTable();
        } else {
            renderProductIndexTable();
        }
        toast("បានលុបមុខម្ហូប");
    } catch (error) {
        if (/not found/i.test(error.message || "")) {
            await loadProductData();
            if (productPageMode() === "delete") {
                renderDeleteTable();
            } else {
                renderProductIndexTable();
            }
            toast("មុខម្ហូបត្រូវបានលុបរួច ឬរកមិនឃើញ");
            return;
        }
        if (triggerButton) {
            triggerButton.disabled = false;
            triggerButton.textContent = "លុប";
        }
        toast(error.message);
    }
}

function handleProductDeleteClick(event) {
    const button = event.target.closest("button[data-delete-product]");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    const foodId = button.dataset.deleteProduct || button.closest("tr[data-food-id]")?.dataset.foodId || "";
    deleteProduct(foodId, button);
}

function bindProductDeleteButtons() {
    if (document.documentElement.dataset.productDeleteBound === "true") return;
    document.documentElement.dataset.productDeleteBound = "true";
    document.addEventListener("click", handleProductDeleteClick, true);
}

function wireInsertPage() {
    const form = document.querySelector("#productInsertForm");
    fillCategorySelect(form);
    resetInsertForm();
    form.addEventListener("submit", insertProduct);
    form.addEventListener("input", () => updateInsertSummary(form));
    form.addEventListener("change", () => updateInsertSummary(form));
    form.addEventListener("reset", () => {
        window.setTimeout(() => applyInsertDefaults(form), 0);
    });

    const imageInput = document.querySelector('input[name="image_file"][form="productInsertForm"]') || form.querySelector('input[name="image_file"]');
    imageInput?.addEventListener("change", (event) => {
        const file = event.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                showImagePreview(form, e.target.result);
            };
            reader.readAsDataURL(file);
        } else {
            showImagePreview(form, "");
        }
    });
    document.querySelector("[data-trigger-insert-image]")?.addEventListener("click", () => imageInput?.click());
    document.querySelector("[data-clear-insert-image]")?.addEventListener("click", () => {
        if (imageInput) imageInput.value = "";
        showImagePreview(form, "");
    });
    updateInsertSummary(form);
}

function wireProductHub() {
    renderProductHub();
    document.querySelector("#productIndexSearch").addEventListener("input", (event) => {
        productPageState.indexSearch = event.target.value;
        renderProductIndexTable();
    });
    document.querySelector("#productIndexTable").addEventListener("click", (event) => {
        const link = event.target.closest("a[data-open-update]");
        if (link) storeSelectedProduct(link.dataset.openUpdate);
    });
}

function wireCategoryPage() {
    renderProductCategoryTable();
    resetProductCategoryForm();
    categoryForm()?.addEventListener("submit", saveProductCategory);
    document.querySelector("#productCategoryCancel")?.addEventListener("click", resetProductCategoryForm);
    document.querySelector("#productCategoryTable")?.addEventListener("click", (event) => {
        const edit = event.target.closest("button[data-edit-category]");
        const toggle = event.target.closest("button[data-toggle-category]");
        if (edit) editProductCategory(edit.dataset.editCategory);
        if (toggle) toggleProductCategory(toggle.dataset.toggleCategory);
    });
}

function wireUpdatePage() {
    const form = document.querySelector("#productUpdateForm");
    fillCategorySelect(form);
    renderUpdateTable();
    document.querySelector("#productUpdateSearch").addEventListener("input", (event) => {
        productPageState.updateSearch = event.target.value;
        renderUpdateTable();
    });
    form.addEventListener("submit", updateProduct);
    form.addEventListener("input", () => updateUpdateSummary(form));
    form.addEventListener("change", () => updateUpdateSummary(form));
    document.querySelector("#productUpdateTable").addEventListener("click", (event) => {
        const link = event.target.closest("a[data-open-update]");
        if (link) storeSelectedProduct(link.dataset.openUpdate);
    });
    const imageInput = document.querySelector('input[name="image_file"][form="productUpdateForm"]') || form.querySelector('input[name="image_file"]');
    imageInput?.addEventListener("change", (event) => {
        const file = event.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (e) => {
                showImagePreview(form, e.target.result);
            };
            reader.readAsDataURL(file);
        } else {
            showImagePreview(form, form.elements.image_url.value || "");
        }
    });
    document.querySelector("[data-trigger-update-image]")?.addEventListener("click", () => imageInput?.click());
    document.querySelector("[data-clear-update-image]")?.addEventListener("click", () => {
        if (imageInput) imageInput.value = "";
        form.elements.image_url.value = "";
        showImagePreview(form, "");
    });
    const selectedId = productIdFromUrl();
    if (selectedId && !productPageState.foods.find(f => f.id === selectedId)) {
        sessionStorage.removeItem("selectedProductForUpdate");
        toast("រកមិនឃើញមុខម្ហូបដែលបានជ្រើស");
    }
}

function wireDeletePage() {
    const selectedId = productIdFromUrl();
    if (selectedId) {
        const selectedFood = productPageState.foods.find((food) => food.id === selectedId);
        if (selectedFood) {
            productPageState.deleteSearch = selectedFood.name;
            document.querySelector("#productDeleteSearch").value = selectedFood.name;
        }
    }
    renderDeleteTable();
    document.querySelector("#productDeleteSearch").addEventListener("input", (event) => {
        productPageState.deleteSearch = event.target.value;
        renderDeleteTable();
    });
    document.querySelector("#productDeleteTable").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-delete-product]");
        if (button) event.preventDefault();
    });
}

function renderCurrentProductPage() {
    const mode = productPageMode();
    if (mode === "hub") renderProductHub();
    if (mode === "categories") renderProductCategoryTable();
    if (mode === "update") {
        renderUpdateTable();
        const formFoodId = document.querySelector("#productUpdateForm")?.elements.food_id?.value || productIdFromUrl();
        if (formFoodId) showUpdateForm(formFoodId);
    }
    if (mode === "delete") renderDeleteTable();
    if (mode === "insert") {
        const form = document.querySelector("#productInsertForm");
        fillCategorySelect(form);
        updateInsertSummary(form);
    }
}

async function refreshProductPageFromServer() {
    try {
        await loadProductData();
        renderCurrentProductPage();
    } catch (error) {
        toast(error.message);
    }
}

async function initProductPages() {
    if (!checkAccess()) return;
    try {
        bindProductDeleteButtons();
        await loadProductData();
        const mode = productPageMode();
        if (mode === "hub") wireProductHub();
        if (mode === "insert") wireInsertPage();
        if (mode === "categories") wireCategoryPage();
        if (mode === "update") {
            wireUpdatePage();
            if (productIdFromUrl()) showUpdateForm(productIdFromUrl());
        }
        if (mode === "delete") wireDeletePage();
    } catch (error) {
        toast(error.message);
    }
}

window.addEventListener("pageshow", (event) => {
    if (event.persisted) refreshProductPageFromServer();
});

initProductPages();
