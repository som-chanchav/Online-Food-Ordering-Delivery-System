// Food Detail - Redesigned Version
(function() {
    "use strict";
    
    var API = "/api";
    var foods = [];
    var food = null;
    var qty = 1;
    var cart = [];
    var favorites = [];
    
    try { cart = JSON.parse(localStorage.getItem("of_cart") || "[]"); } catch(e) {}
    try { favorites = JSON.parse(localStorage.getItem("of_favorites") || "[]"); } catch(e) {}
    
    function $(id) { return document.getElementById(id); }
    
    function money(v) { return "$" + Number(v || 0).toFixed(2); }
    
    function esc(t) {
        if (!t) return "";
        var s = String(t);
        var c38 = String.fromCharCode(38);
        var c60 = String.fromCharCode(60);
        var c62 = String.fromCharCode(62);
        var c34 = String.fromCharCode(34);
        s = s.split(c38).join(c38 + "amp;");
        s = s.split(c60).join(c38 + "lt;");
        s = s.split(c62).join(c38 + "gt;");
        s = s.split(c34).join(c38 + "quot;");
        return s;
    }
    
    function fallback(n) {
        return "https://placehold.co/900x650/e7efe8/1d252c?text=" + encodeURIComponent(n || "Food");
    }
    
    function stars(r) {
        r = Number(r || 0);
        var h = "";
        for (var i = 1; i <= 5; i++) {
            if (r >= i) h += '<i class="fas fa-star"></i>';
            else if (r >= i - 0.5) h += '<i class="fas fa-star-half-alt"></i>';
            else h += '<i class="far fa-star"></i>';
        }
        return h;
    }

    function isDrinkFood(f) {
        var text = String((f && f.name || "") + " " + (f && f.category_name || "") + " " + (f && f.description || "") + " " + (f && f.detail || "")).toLowerCase();
        return text.indexOf("drink") !== -1 ||
            text.indexOf("juice") !== -1 ||
            text.indexOf("tea") !== -1 ||
            text.indexOf("cola") !== -1 ||
            text.indexOf("soda") !== -1 ||
            text.indexOf("smoothie") !== -1 ||
            text.indexOf("milk") !== -1 ||
            text.indexOf("coffee") !== -1 ||
            text.indexOf("ភេសជ្ជៈ") !== -1;
    }

    function getIngredientChips(f) {
        var name = String(f && f.name || "").toLowerCase();
        var category = String(f && f.category_name || "").toLowerCase();
        if (isDrinkFood(f)) {
            if (name.indexOf("cola") !== -1 || name.indexOf("soda") !== -1) {
                return ["ភេសជ្ជៈត្រជាក់", "កាបូនស្រស់", "ផឹកភ្លាមឆ្ងាញ់"];
            }
            if (name.indexOf("tea") !== -1 || name.indexOf("milk") !== -1) {
                return ["តែឈ្ងុយ", "ទឹកកកត្រជាក់", "ស្ករល្មម"];
            }
            return ["ផ្លែឈើស្រស់", "ត្រជាក់ឆ្ងាញ់", "ធ្វើថ្មីៗ"];
        }
        if (name.indexOf("margherita") !== -1) {
            return ["Mozzarella ជាប់សរសៃ", "Basil ស្រស់", "Tomato sauce ្ងុយ"];
        }
        if (category.indexOf("pizza") !== -1 || name.indexOf("pizza") !== -1) {
            return ["ឈីសច្រើន", "រសជាតិអ៊ីតាលី", "ដុតក្តៅៗ"];
        }
        if (category.indexOf("burger") !== -1 || name.indexOf("burger") !== -1) {
            return ["សាច់គោ", "នំប៉័ង Brioche", "ឈីស Mozzarella"];
        }
        return ["រៀបចំថ្មីៗ", "រសជាតិឆ្ងាញ់", "ដឹកជូនរហ័ស"];
    }

    function getIngredientIcons(f) {
        var name = String(f && f.name || "").toLowerCase();
        var category = String(f && f.category_name || "").toLowerCase();
        if (isDrinkFood(f)) {
            if (name.indexOf("cola") !== -1 || name.indexOf("soda") !== -1) {
                return [
                    { icon: "fas fa-glass-whiskey", color: "#06b6d4", label: "ភេសជ្ជៈត្រជាក់" },
                    { icon: "fas fa-snowflake", color: "#38bdf8", label: "ទឹកកក" },
                    { icon: "fas fa-bolt", color: "#f59e0b", label: "កាបូនស្រស់" },
                    { icon: "fas fa-wine-bottle", color: "#2563eb", label: "ដបត្រជាក់" },
                    { icon: "fas fa-cubes", color: "#94a3b8", label: "ត្រជាក់ខ្លាំង" },
                    { icon: "fas fa-check-circle", color: "#22c55e", label: "ផឹកភ្លាម" }
                ];
            }
            if (name.indexOf("tea") !== -1 || name.indexOf("milk") !== -1) {
                return [
                    { icon: "fas fa-mug-hot", color: "#a16207", label: "តែឈ្ងុយ" },
                    { icon: "fas fa-snowflake", color: "#38bdf8", label: "ទឹកកក" },
                    { icon: "fas fa-lemon", color: "#facc15", label: "រសជាតិស្រស់" },
                    { icon: "fas fa-cubes", color: "#94a3b8", label: "ស្ករល្មម" },
                    { icon: "fas fa-glass-whiskey", color: "#06b6d4", label: "កែវត្រជាក់" },
                    { icon: "fas fa-leaf", color: "#22c55e", label: "ក្លិនស្រស់" }
                ];
            }
            return [
                { icon: "fas fa-glass-whiskey", color: "#06b6d4", label: "ភេសជ្ជៈ" },
                { icon: "fas fa-apple-alt", color: "#f97316", label: "ផ្លែឈើស្រស់" },
                { icon: "fas fa-snowflake", color: "#38bdf8", label: "ទឹកកក" },
                { icon: "fas fa-cubes", color: "#94a3b8", label: "ស្ករល្មម" },
                { icon: "fas fa-leaf", color: "#22c55e", label: "រសជាតិធម្មជាតិ" },
                { icon: "fas fa-check-circle", color: "#22c55e", label: "ធ្វើថ្មីៗ" }
            ];
        }
        if (category.indexOf("burger") !== -1 || name.indexOf("burger") !== -1) {
            return [
                { icon: "fas fa-drumstick-bite", color: "#ef4444", label: "សាច់គោ" },
                { icon: "fas fa-bread-slice", color: "#f59e0b", label: "Brioche" },
                { icon: "fas fa-cheese", color: "#eab308", label: "Mozzarella" },
                { icon: "fas fa-apple-alt", color: "#22c55e", label: "បន្លែស្រស់" },
                { icon: "fas fa-pepper-hot", color: "#ef4444", label: "ម្ទេស" },
                { icon: "fas fa-wine-bottle", color: "#7c3aed", label: "BBQ Sauce" }
            ];
        }
        if (category.indexOf("pizza") !== -1 || name.indexOf("pizza") !== -1) {
            return [
                { icon: "fas fa-cheese", color: "#eab308", label: "Mozzarella" },
                { icon: "fas fa-leaf", color: "#22c55e", label: "Basil" },
                { icon: "fas fa-apple-alt", color: "#ef4444", label: "Tomato" },
                { icon: "fas fa-bread-slice", color: "#f59e0b", label: "នំប៉័ង" },
                { icon: "fas fa-pepper-hot", color: "#ef4444", label: "ម្ទេស" },
                { icon: "fas fa-wine-bottle", color: "#7c3aed", label: "Olive Oil" }
            ];
        }
        return [
            { icon: "fas fa-drumstick-bite", color: "#ef4444", label: "សាច់" },
            { icon: "fas fa-bread-slice", color: "#f59e0b", label: "នំប៉័ង" },
            { icon: "fas fa-cheese", color: "#eab308", label: "ឈីស" },
            { icon: "fas fa-apple-alt", color: "#22c55e", label: "បន្លែ" },
            { icon: "fas fa-leaf", color: "#22c55e", label: "គ្រឿងទេស" },
            { icon: "fas fa-wine-bottle", color: "#7c3aed", label: "ទឹកជ្រលក់" }
        ];
    }

    function getExtraInfoRows(f) {
        var name = String(f && f.name || "").toLowerCase();
        var category = String(f && f.category_name || "").toLowerCase();
        if (isDrinkFood(f)) {
            if (name.indexOf("cola") !== -1 || name.indexOf("soda") !== -1) {
                return [
                    ["ប្រភេទ", "Soft Drink"],
                    ["រសជាតិ", "កាបូនត្រជាក់"],
                    ["ទឹកកក", "បន្ថែមបាន"],
                    ["កម្រិតស្ករ", "ធម្មតា"],
                    ["សេវាកម្ម", "ផឹកត្រជាក់ភ្លាម"]
                ];
            }
            if (name.indexOf("tea") !== -1 || name.indexOf("milk") !== -1) {
                return [
                    ["ប្រភេទ", name.indexOf("milk") !== -1 ? "Milk Tea" : "Iced Tea"],
                    ["តែ", "ឈ្ងុយស្រស់"],
                    ["ទឹកកក", "ត្រជាក់ល្មម"],
                    ["កម្រិតស្ករ", "តាមចំណូលចិត្ត"],
                    ["សេវាកម្ម", "ក្រឡុកថ្មីៗ"]
                ];
            }
            return [
                ["ប្រភេទ", name.indexOf("smoothie") !== -1 ? "Smoothie" : "Fresh Juice"],
                ["ផ្លែឈើ", "ស្រស់រាល់ថ្ងៃ"],
                ["ទឹកកក", "ត្រជាក់ល្មម"],
                ["កម្រិតស្ករ", "តាមចំណូលចិត្ត"],
                ["សេវាកម្ម", "ធ្វើថ្មីៗ"]
            ];
        }
        if (category.indexOf("pizza") !== -1 || name.indexOf("pizza") !== -1) {
            return [
                ["ម្សៅ Pizza", "Hand-tossed"],
                ["ឈីស", "Mozzarella"],
                ["ទឹកជ្រលក់", "Tomato Sauce"],
                ["គ្រឿងទេស", "Italian Herbs"],
                ["ដុត", "ក្តៅៗ"]
            ];
        }
        if (category.indexOf("asian") !== -1 || name.indexOf("rice") !== -1 || name.indexOf("noodle") !== -1) {
            return [
                ["ប្រភេទ", "Asian Bowl"],
                ["អង្ករ/មី", "ស្រស់ក្តៅ"],
                ["ប្រូតេអ៊ីន", "តាមមុខម្ហូប"],
                ["បន្លែ", "បន្លែស្រស់"],
                ["ទឹកជ្រលក់", "Signature Sauce"]
            ];
        }
        return [
            ["ប្រភេទសាច់", "Australian"],
            ["នំប៉័ង", "Brioche"],
            ["ឈីស", "Mozzarella"],
            ["បន្លែបៃតង", "បន្លែស្រស់"],
            ["ទឹកជ្រលក់", "BBQ Sauce"]
        ];
    }

    function getSubtitle(f) {
        var name = String(f && f.name || "").toLowerCase();
        var category = String(f && f.category_name || "").toLowerCase();
        if (isDrinkFood(f)) {
            return f && f.detail ? f.detail : "Cold, refreshing drink prepared fresh";
        }
        if (name.indexOf("margherita") !== -1) {
            return "Fresh basil, mozzarella, tomato sauce";
        }
        if (category.indexOf("burger") !== -1 || name.indexOf("burger") !== -1) {
            return "Angus beef, brioche bun, cheddar cheese, fresh vegetables";
        }
        if (category.indexOf("pizza") !== -1 || name.indexOf("pizza") !== -1) {
            return "Hand-tossed dough, fresh mozzarella, Italian herbs";
        }
        return "Freshly prepared with quality ingredients";
    }

    function toast(m) {
        var n = $("toast");
        if (n) {
            n.textContent = m;
            n.classList.add("show");
            setTimeout(function() { n.classList.remove("show"); }, 2600);
        }
    }
    
    function saveCart() {
        localStorage.setItem("of_cart", JSON.stringify(cart));
        var c = cart.reduce(function(s, i) { return s + (i.qty || 0); }, 0);
        var el = $("cartCount");
        if (el) el.textContent = c;
    }
    
    function saveFav() {
        localStorage.setItem("of_favorites", JSON.stringify(favorites));
    }
    
    function isFav(id) {
        return favorites.indexOf(String(id)) !== -1;
    }
    
    function addCart(f, q) {
        if (!f) return;
        q = q || 1;
        var ex = cart.find(function(i) { return i.food_id === f.id; });
        if (ex) { ex.qty += q; }
        else { cart.push({ food_id: f.id, food_name: f.name, price: Number(f.price || 0), qty: q, image: f.image }); }
        saveCart();
        toast(f.name + " added to cart");
    }
    
    function toggleFav() {
        if (!food) return;
        var id = String(food.id);
        if (isFav(id)) { favorites = favorites.filter(function(f) { return f !== id; }); }
        else { favorites.push(id); }
        saveFav();
        render();
    }

    function updateQtyTotal() {
        var el = $("fdQtyTotal");
        if (!el || !food) return;
        el.textContent = money(Number(food.price || 0) * qty);
    }
    
    function setQty(d) {
        qty = Math.max(1, qty + d);
        var el = $("detailQty");
        if (el) el.textContent = qty;
        updateQtyTotal();
    }
    
    function render() {
        if (!food) return;
        
        var disc = Number(food.discount_percent || 0);
        if (disc <= 0) {
            var p = Number(food.price || 0), o = Number(food.original_price || 0);
            if (o > p) disc = Math.round((1 - p / o) * 100);
        }
        var hasDisc = disc > 0 && Number(food.original_price || 0) > Number(food.price || 0);
        var img = food.image || fallback(food.name);
        var fav = isFav(food.id);
        
        var imgEl = $("detailPageImage");
        if (imgEl) { imgEl.src = img; imgEl.alt = food.name; imgEl.onerror = function() { this.src = fallback(food.name); }; }
        
        var bc = $("fdBreadcrumbCategory");
        if (bc) bc.textContent = food.category_name || "Menu";
        var bn = $("fdBreadcrumbName");
        if (bn) bn.textContent = food.name;
        
        var t = $("detailPageTitle");
        if (t) t.textContent = food.name;

        // Subtitle
        var sub = $("fdSubtitle");
        if (sub) sub.textContent = getSubtitle(food);

        // Ingredient chips
        var chips = $("fdIngredientChips");
        if (chips) {
            var chipLabels = getIngredientChips(food);
            chips.innerHTML = chipLabels.map(function(label) {
                return '<span><i class="fas fa-check"></i>' + esc(label) + '</span>';
            }).join("");
        }

        // Ingredient icons
        var icons = $("fdIngredientIcons");
        if (icons) {
            var ingIcons = getIngredientIcons(food);
            icons.innerHTML = ingIcons.map(function(ing) {
                return '<div class="fd-ing-item"><i class="' + ing.icon + '" style="color:' + ing.color + '"></i><span>' + esc(ing.label) + '</span></div>';
            }).join("");
        }

        var extra = $("fdExtraInfoGrid");
        if (extra) {
            extra.innerHTML = getExtraInfoRows(food).map(function(row) {
                return '<div class="fd-extra-info-row"><span>' + esc(row[0]) + '</span><strong>' + esc(row[1]) + '</strong></div>';
            }).join("");
        }
        
        var rv = Number(food.rating || 4.6).toFixed(1);
        var rc = Number(food.review_count || 128);
        var rcStr = rc >= 1000 ? Math.round(rc / 1000) + "k" : String(Math.round(rc));
        
        var rve = $("fdRatingValue");
        if (rve) rve.textContent = rv;
        var rce = $("fdReviewCount");
        if (rce) rce.textContent = "(" + rcStr + " ពិនិត្យ)";
        
        var pe = $("detailPagePrice");
        if (pe) pe.textContent = money(food.price);
        
        var dt = $("fdDeliveryTime");
        if (dt) dt.textContent = food.delivery_time || "30-45 min";
        
        var fb = $("detailFavoriteBtn");
        if (fb) {
            fb.classList.toggle("active", fav);
            var hi = fb.querySelector("i");
            if (hi) hi.className = fav ? "fas fa-heart" : "far fa-heart";
        }
        
        var qe = $("detailQty");
        if (qe) qe.textContent = qty;
        updateQtyTotal();
        
        var ab = $("detailPageAddBtn");
        if (ab) {
            ab.disabled = Number(food.stock || 0) <= 0;
            ab.innerHTML = Number(food.stock || 0) <= 0 ? '<i class="fas fa-ban"></i> Out of stock' : '<i class="fas fa-shopping-cart"></i> Add to cart';
        }
        
        var se = $("detailStatus");
        if (se) se.hidden = true;
        var pe2 = $("foodDetailPage");
        if (pe2) pe2.hidden = false;
        
        renderReviews();
        renderRelated();
    }

    function renderReviews() {
        var node = $("fdReviewsList");
        if (!node) return;

        // Sample reviews matching the reference image
        var reviews = [
            {
                name: "Sok Dara",
                date: "2 days ago",
                stars: 5,
                text: "អាហារឆ្ងាញ់ យើងពេញចិត្ត",
                avatar: null,
                thumb: food ? (food.image || fallback(food.name)) : ""
            },
            {
                name: "Chenda",
                date: "1 week ago",
                stars: 4,
                text: "សាច់ឆ្ាញ់ យើងសូមពេញចិត្ត ខ្ញុំចូលចិត្ត",
                avatar: null,
                thumb: food ? (food.image || fallback(food.name)) : ""
            },
            {
                name: "Vuthy",
                date: "2 weeks ago",
                stars: 5,
                text: "ម្ហូបឆ្ងាញ់ពិតៗ យើងពេញចិត្តណាស់",
                avatar: null,
                thumb: food ? (food.image || fallback(food.name)) : ""
            }
        ];

        var html = "";
        for (var i = 0; i < reviews.length; i++) {
            var r = reviews[i];
            var initial = r.name.charAt(0);
            html += '<div class="fd-rev-item">';
            html += '<div class="fd-rev-avatar" style="background:#f3f4f6;color:#6b7280;display:flex;align-items:center;justify-content:center;font-weight:700;">' + initial + '</div>';
            html += '<div class="fd-rev-body">';
            html += '<div class="fd-rev-top">';
            html += '<strong>' + esc(r.name) + '</strong>';
            html += '<div class="fd-rev-stars">' + stars(r.stars) + '</div>';
            html += '</div>';
            html += '<small class="fd-rev-time">' + esc(r.date) + '</small>';
            html += '<p class="fd-rev-text">' + esc(r.text) + '</p>';
            html += '</div>';
            if (r.thumb) {
                html += '<img class="fd-rev-photo" src="' + esc(r.thumb) + '" alt="" loading="lazy" onerror="this.src=' + JSON.stringify(fallback(food.name)) + '">';
            }
            html += '</div>';
        }
        node.innerHTML = html;
    }
    
    function renderRelated() {
        if (!food || !foods.length) return;
        var rel = foods.filter(function(f) {
            return String(f.id) !== String(food.id) && f.status !== "Inactive" && f.category_id === food.category_id;
        }).slice(0, 12);
        
        var node = $("relatedFoods");
        if (!node) return;
        
        if (!rel.length) {
            node.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:20px;color:#9ca3af;">No related items</div>';
            return;
        }
        
        var html = "";
        for (var i = 0; i < rel.length; i++) {
            var f = rel[i];
            var img = f.image || fallback(f.name);
            html += '<div class="fd-related-item">';
            html += '<a href="/food-detail.html?id=' + f.id + '" style="text-decoration:none;color:inherit;">';
            html += '<img src="' + esc(img) + '" alt="' + esc(f.name) + '" loading="lazy" onerror="this.src=' + JSON.stringify(fallback(f.name)) + '">';
            html += '</a>';
            html += '<div class="fd-related-item-info">';
            html += '<div class="fd-related-item-name">' + esc(f.name) + '</div>';
            html += '<div class="fd-related-item-price">';
            html += '<strong>' + money(f.price) + '</strong>';
            html += '<button type="button" data-related-add="' + f.id + '"' + (f.stock <= 0 ? ' disabled style="opacity:0.5;cursor:not-allowed;"' : '') + '>';
            html += '<i class="fas fa-plus" style="font-size:12px;"></i>';
            html += '</button></div></div></div>';
        }
        node.innerHTML = html;
    }
    
    function load() {
        var params = new URLSearchParams(window.location.search);
        var id = params.get("id");
        
        console.log("Loading food detail for id:", id);
        
        if (!id) {
            var se = $("detailStatus");
            if (se) se.textContent = "Food detail not found.";
            return;
        }
        
        fetch(API + "/foods?include_inactive=true")
            .then(function(resp) { return resp.json(); })
            .then(function(data) {
                console.log("API response:", data);
                foods = data.foods || [];
                food = null;
                for (var i = 0; i < foods.length; i++) {
                    if (String(foods[i].id) === String(id)) {
                        food = foods[i];
                        break;
                    }
                }
                
                if (!food) {
                    console.log("Food not found. Available foods:", foods.map(function(f) { return f.id; }));
                    var se = $("detailStatus");
                    if (se) se.textContent = "Food detail not found. ID: " + id;
                    return;
                }
                
                if (food.status === "Inactive") {
                    var se = $("detailStatus");
                    if (se) se.textContent = "This food is no longer available.";
                    return;
                }
                
                console.log("Found food:", food);
                render();
            })
            .catch(function(err) {
                console.error("Error loading foods:", err);
                var se = $("detailStatus");
                if (se) se.textContent = "Error loading food detail: " + err.message;
            });
    }
    
    function init() {
        var fb = $("detailFavoriteBtn");
        if (fb) fb.addEventListener("click", toggleFav);
        
        var qm = $("detailQtyMinus");
        if (qm) qm.addEventListener("click", function() { setQty(-1); });
        
        var qp = $("detailQtyPlus");
        if (qp) qp.addEventListener("click", function() { setQty(1); });
        
        var ab = $("detailPageAddBtn");
        if (ab) ab.addEventListener("click", function() { if (food) addCart(food, qty); });

        var bn = $("fdBuyNowBtn");
        if (bn) bn.addEventListener("click", function() { if (food) { addCart(food, qty); window.location.href = "/checkout.html"; } });
        
        var rf = $("relatedFoods");
        if (rf) {
            rf.addEventListener("click", function(e) {
                var btn = e.target.closest("button[data-related-add]");
                if (!btn) return;
                var f = foods.find(function(i) { return String(i.id) === String(btn.dataset.relatedAdd); });
                if (f) addCart(f, 1);
            });
        }
        
        var mc = $("mobileCartBar");
        if (mc) mc.addEventListener("click", function() { window.location.href = "/checkout.html"; });
        
        load();
    }
    
    // Wait for DOM to be ready
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init);
    } else {
        init();
    }
})();
