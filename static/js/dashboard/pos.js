/**
 * POS Counter module — fast cashier checkout.
 */
const posState = {
    cart: [],
    search: "",
    category: "all",
    receipt: null,
};

function activeFoods() {
    return state.foods.filter((food) => food.status === "Active" && Number(food.stock) > 0);
}

function posCartCount() {
    return posState.cart.reduce((sum, item) => sum + item.qty, 0);
}

function posCartTotal() {
    return posState.cart.reduce((sum, item) => sum + item.qty * item.price, 0);
}

function renderPosCategories() {
    const node = document.querySelector("#posCategoryFilters");
    const activeCategories = state.categories.filter((category) => category.status !== "Inactive");
    const categories = [{ id: "all", name: "All" }, ...activeCategories];
    node.innerHTML = categories.map((category) => `
        <button type="button" class="${String(category.id) === String(posState.category) ? "active" : ""}"
            data-pos-category="${category.id}">
            <span class="category-chip-icon">${category.name.slice(0, 2).toUpperCase()}</span>
            <span>${category.name}</span>
        </button>
    `).join("");
}

function renderPosFoodGrid() {
    const node = document.querySelector("#posFoodGrid");
    const needle = posState.search.toLowerCase();
    const foods = activeFoods().filter((food) => {
        const matchesCategory = posState.category === "all" || String(food.category_id) === String(posState.category);
        const haystack = `${food.name} ${food.description || ""} ${food.category_name || ""}`.toLowerCase();
        return matchesCategory && haystack.includes(needle);
    });

    if (!foods.length) {
        node.innerHTML = `<div class="empty">No active menu items match this POS filter.</div>`;
        return;
    }

    node.innerHTML = foods.map((food) => {
        const discount = discountPercent(food);
        return `
            <article class="pos-food-card">
                <img src="${food.image || fallbackImage(food.name)}" alt="${food.name}" loading="lazy"
                    onerror="this.src='${fallbackImage(food.name)}'">
                <div>
                    <span>${food.category_name || "Menu"}</span>
                    <h3>${food.name}</h3>
                    <div class="food-meta">
                        <div class="dashboard-price-stack">
                            ${discount ? `<span>${money(originalPrice(food))}</span>` : ""}
                            <strong>${money(food.price)}</strong>
                        </div>
                        <small>${discount ? `${discount}% off` : `${food.stock} left`}</small>
                    </div>
                    <button class="status-btn" type="button" data-pos-add="${food.id}">Add item</button>
                </div>
            </article>
        `;
    }).join("");
}

function renderPosCart() {
    const count = posCartCount();
    const total = posCartTotal();
    document.querySelector("#posItemCount").textContent = `${count} item${count === 1 ? "" : "s"}`;
    document.querySelector("#posTotalItems").textContent = count;
    document.querySelector("#posTotal").textContent = money(total);
    document.querySelector("#posReceiptCode").textContent = posState.receipt
        ? `Last receipt ${posState.receipt}`
        : "New POS ticket";

    const node = document.querySelector("#posCartItems");
    if (!posState.cart.length) {
        node.innerHTML = `<div class="empty">Tap a menu item to start a POS sale.</div>`;
        return;
    }

    node.innerHTML = posState.cart.map((item) => `
        <article class="pos-cart-row">
            <div>
                <strong>${item.food_name}</strong>
                <span>${money(item.price)} x ${item.qty}</span>
            </div>
            <div class="qty-control">
                <button class="qty-btn" type="button" title="Decrease" data-pos-dec="${item.food_id}">-</button>
                <strong>${item.qty}</strong>
                <button class="qty-btn" type="button" title="Increase" data-pos-inc="${item.food_id}">+</button>
            </div>
            <strong>${money(item.price * item.qty)}</strong>
        </article>
    `).join("");
}

function addPosItem(foodId) {
    const food = state.foods.find((item) => item.id === foodId || item._id === foodId);
    if (!food || food.status !== "Active") return;
    const fid = food.id || food._id;
    const existing = posState.cart.find((item) => item.food_id === fid);
    const nextQty = existing ? existing.qty + 1 : 1;
    if (nextQty > Number(food.stock)) {
        toast("Stock limit reached for this item");
        return;
    }
    if (existing) {
        existing.qty = nextQty;
    } else {
        posState.cart.push({
            food_id: fid,
            food_name: food.name,
            price: Number(food.price),
            stock: Number(food.stock),
            qty: 1,
        });
    }
    posState.receipt = null;
    renderPosCart();
}

function updatePosQty(foodId, delta) {
    const item = posState.cart.find((cartItem) => cartItem.food_id === foodId);
    if (!item) return;
    const nextQty = item.qty + delta;
    if (nextQty < 1) {
        posState.cart = posState.cart.filter((cartItem) => cartItem.food_id !== foodId);
    } else if (nextQty <= item.stock) {
        item.qty = nextQty;
    } else {
        toast("Stock limit reached");
    }
    renderPosCart();
}

function clearPosCart() {
    posState.cart = [];
    posState.receipt = null;
    renderPosCart();
}

async function checkoutPos(event) {
    event.preventDefault();
    if (!posState.cart.length) {
        toast("Add menu items before completing the POS sale");
        return;
    }

    const formNode = event.currentTarget;
    const form = new FormData(formNode);
    try {
        const data = await api("/orders", {
            method: "POST",
            body: JSON.stringify({
                customer_name: form.get("customer_name") || "",
                phone: form.get("phone") || "",
                address: form.get("address") || "",
                order_type: form.get("order_type") || "",
                payment_method: form.get("payment_method") || "",
                payment_status: "Paid",
                items: posState.cart.map((item) => ({ food_id: item.food_id, qty: item.qty })),
            }),
        });
        posState.cart = [];
        posState.receipt = data.order.order_code;
        formNode.reset();
        await loadDashboardData();
        renderPosCategories();
        renderPosFoodGrid();
        renderPosCart();
        toast(`POS receipt ${data.order.order_code} created`);
    } catch (error) {
        toast(error.message);
    }
}

function wirePosEvents() {
    document.querySelector("#posFoodSearch").addEventListener("input", (event) => {
        posState.search = event.target.value;
        renderPosFoodGrid();
    });
    document.querySelector("#posCategoryFilters").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-pos-category]");
        if (!button) return;
        posState.category = button.dataset.posCategory;
        renderPosCategories();
        renderPosFoodGrid();
    });
    document.querySelector("#posFoodGrid").addEventListener("click", (event) => {
        const button = event.target.closest("button[data-pos-add]");
        if (button) addPosItem(button.dataset.posAdd);
    });
    document.querySelector("#posCartItems").addEventListener("click", (event) => {
        const inc = event.target.closest("button[data-pos-inc]");
        const dec = event.target.closest("button[data-pos-dec]");
        if (inc) updatePosQty(inc.dataset.posInc, 1);
        if (dec) updatePosQty(dec.dataset.posDec, -1);
    });
    document.querySelector("#posCheckoutForm").addEventListener("submit", checkoutPos);
    document.querySelector("#posClearBtn").addEventListener("click", clearPosCart);
}

async function initPos() {
    if (!checkAccess()) return;
    wirePosEvents();
    try {
        await loadDashboardData();
        renderPosCategories();
        renderPosFoodGrid();
        renderPosCart();
    } catch (error) {
        toast(error.message);
    }
}

initPos();