const API_URL = "/api";

const state = {
    user: JSON.parse(localStorage.getItem("of_user") || "null"),
};

function toast(message) {
    const node = document.querySelector("#toast");
    if (!node) return;
    node.textContent = message;
    node.classList.add("show");
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => node.classList.remove("show"), 3000);
}

async function api(path, options = {}) {
    const url = `${API_URL}${path}`;
    const headers = { ...(options.headers || {}) };
    const token = localStorage.getItem("of_access_token");
    if (token && !headers.Authorization) headers.Authorization = `Bearer ${token}`;
    if (!(options.body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
    }

    const response = await fetch(url, {
        headers,
        ...options,
    });
    const text = await response.text();
    let data;
    try {
        data = text ? JSON.parse(text) : {};
    } catch (error) {
        throw new Error(`API returned non-JSON for ${path} (${response.status}) from ${url}`);
    }
    if (!response.ok || data.success === false) {
        throw new Error(data.error || data.detail || "Request failed");
    }
    return data;
}

function createReviewItemHTML(item) {
    const fallbackImage = `https://placehold.co/200x200/e7efe8/1d252c?text=${encodeURIComponent(item.food_name)}`;
    return `
        <div class="review-item" data-food-id="${item.food_id}">
            <img src="${item.image || fallbackImage}" alt="${item.food_name}" onerror="this.src='${fallbackImage}'">
            <div class="review-item-info">
                <h3>${item.food_name}</h3>
                <form class="review-form">
                    <div class="rating-stars" data-rating="0">
                        <i class="fa-regular fa-star" data-value="1"></i>
                        <i class="fa-regular fa-star" data-value="2"></i>
                        <i class="fa-regular fa-star" data-value="3"></i>
                        <i class="fa-regular fa-star" data-value="4"></i>
                        <i class="fa-regular fa-star" data-value="5"></i>
                    </div>
                    <textarea name="comment" placeholder="សរសេរមតិយោបល់របស់អ្នកនៅទីនេះ..."></textarea>
                    <div class="review-upload">
                        <label class="review-upload-label"><i class="fas fa-camera"></i><span>បន្ថែមរូបភាព</span>
                            <input type="file" name="image" accept="image/png, image/jpeg, image/webp">
                        </label>
                    </div>
                    <button type="submit" class="submit-review-btn">បញ្ជូនមតិ</button>
                </form>
            </div>
        </div>
    `;
}

async function submitReview(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('.submit-review-btn');
    const reviewItem = form.closest('.review-item');
    const foodId = reviewItem.dataset.foodId;
    const rating = Number(form.querySelector('.rating-stars').dataset.rating);
    const comment = form.querySelector('textarea[name="comment"]').value;
    const imageFile = form.querySelector('input[name="image"]').files[0];
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order_id");

    if (rating === 0) {
        toast("សូមជ្រើសរើសចំនួនดาวก่อนបញ្ជូន");
        return;
    }

    button.disabled = true;
    button.textContent = "កំពុងបញ្ជូន...";

    const formData = new FormData();
    formData.append("order_id", orderId);
    formData.append("food_id", foodId);
    formData.append("rating", rating);
    if (state.user?.id) {
        formData.append("user_id", state.user.id);
    }
    if (comment) {
        formData.append("comment", comment);
    }
    if (imageFile) {
        formData.append("image", imageFile);
    }

    try {
        await api("/reviews", { method: "POST", body: formData });
        toast("មតិយោបល់ត្រូវបានបញ្ជូនដោយជោគជ័យ!");
        reviewItem.innerHTML = `<p>សូមអរគុណសម្រាប់ការវាយតម្លៃ <strong>${reviewItem.querySelector('h3').textContent}</strong>!</p>`;

        // Check if all items are reviewed
        if (!document.querySelector('.review-item form')) {
            document.getElementById('reviewItemsContainer').hidden = true;
            document.getElementById('reviewThanks').hidden = false;
        }

    } catch (error) {
        toast(error.message);
        button.disabled = false;
        button.textContent = "បញ្ជូនមតិ";
    }
}

function handleStarClick(event) {
    const star = event.target.closest('.fa-star');
    if (!star) return;

    const starsContainer = star.parentElement;
    const rating = parseInt(star.dataset.value, 10);
    starsContainer.dataset.rating = rating;

    starsContainer.querySelectorAll('.fa-star').forEach(s => {
        const starValue = parseInt(s.dataset.value, 10);
        s.classList.toggle('selected', starValue <= rating);
        s.classList.toggle('fa-solid', starValue <= rating);
        s.classList.toggle('fa-regular', starValue > rating);
    });
}

function canReviewOrder(order) {
    return ["Arrived", "Delivered", "Completed"].includes(String(order?.status || ""));
}

async function initReviewPage() {
    const params = new URLSearchParams(window.location.search);
    const orderId = params.get("order_id");
    const container = document.getElementById("reviewItemsContainer");

    if (!orderId) {
        container.innerHTML = "<p>រកមិនឃើញលេខកូដបញ្ជាទិញទេ។</p>";
        return;
    }

    try {
        const data = await api(`/orders/${orderId}`);
        const order = data.order;
        if (!canReviewOrder(order)) {
            container.innerHTML = `
                <div class="review-thanks">
                    <h2>អាចវាយតម្លៃបានបន្ទាប់ពីការដឹកដល់</h2>
                    <p>Order ${order.order_code || ""} កំពុងស្ថិតនៅស្ថានភាព <strong>${order.status || "Pending"}</strong>។</p>
                    <a href="/payment-success.html?order_id=${encodeURIComponent(orderId)}" class="button" style="display:inline-block; margin-top:20px; padding:10px 20px; background:#e9151f; color:#fff; border-radius:7px; text-decoration:none;">តាមដាន Order</a>
                </div>
            `;
            return;
        }
        container.innerHTML = order.items.map(createReviewItemHTML).join("");
        container.addEventListener('click', handleStarClick);
        container.querySelectorAll('.review-form').forEach(form => form.addEventListener('submit', submitReview));
        
        // Show general reviews container
        document.getElementById("generalReviewsContainer").style.display = "block";
        document.getElementById("generalReviewsContainer").addEventListener('click', handleStarClick);
        
        // Handle general reviews form submission
        document.getElementById("generalReviewsForm").addEventListener('submit', async (e) => {
            e.preventDefault();
            const form = e.currentTarget;
            const btn = document.getElementById("submitGeneralBtn");
            const restaurantRating = Number(document.getElementById("restaurantStars").dataset.rating);
            const deliveryRating = Number(document.getElementById("deliveryStars").dataset.rating);
            
            if (restaurantRating === 0 && deliveryRating === 0 && !form.feedback_comment.value && !form.complaint_comment.value) {
                toast("សូមបញ្ចូលព័ត៌មានវាយតម្លៃយ៉ាងហោចណាស់មួយ!");
                return;
            }

            btn.disabled = true;
            btn.textContent = "កំពុងបញ្ជូន...";
            
            const submitGeneralReview = async (type, rating, comment, imageFile) => {
                const formData = new FormData();
                formData.append("order_id", orderId);
                formData.append("review_type", type);
                if (rating) formData.append("rating", rating);
                if (state.user?.id) formData.append("user_id", state.user.id);
                if (comment) formData.append("comment", comment);
                if (imageFile) formData.append("image", imageFile);
                await api("/reviews", { method: "POST", body: formData });
            };

            try {
                const promises = [];
                if (restaurantRating > 0 || form.restaurant_comment.value || form.restaurant_image.files[0]) {
                    promises.push(submitGeneralReview("restaurant", restaurantRating, form.restaurant_comment.value, form.restaurant_image.files[0]));
                }
                if (deliveryRating > 0 || form.delivery_comment.value || form.delivery_image.files[0]) {
                    promises.push(submitGeneralReview("delivery", deliveryRating, form.delivery_comment.value, form.delivery_image.files[0]));
                }
                if (form.feedback_comment.value) {
                    promises.push(submitGeneralReview("feedback", 5, form.feedback_comment.value, null)); // default rating 5 for positive feedback
                }
                if (form.complaint_comment.value || form.complaint_image.files[0]) {
                    promises.push(submitGeneralReview("complaint", 1, form.complaint_comment.value, form.complaint_image.files[0])); // default rating 1 for complaint
                }

                if (promises.length > 0) {
                    await Promise.all(promises);
                }
                
                toast("មតិយោបល់ទូទៅត្រូវបានបញ្ជូនដោយជោគជ័យ!");
                document.getElementById('generalReviewsContainer').hidden = true;
                
                if (!document.querySelector('.review-item form')) {
                    document.getElementById('reviewItemsContainer').hidden = true;
                    document.getElementById('reviewThanks').hidden = false;
                }
            } catch (error) {
                toast(error.message);
                btn.disabled = false;
                btn.textContent = "បញ្ជូនមតិយោបល់ទាំងអស់";
            }
        });

    } catch (error) {
        container.innerHTML = `<p>មិនអាចទាញយកព័ត៌មានការបញ្ជាទិញបានទេ: ${error.message}</p>`;
    }
}

// Ensure reviewThanks displays if both food forms and general form are done
const originalSubmitReview = submitReview;
submitReview = async (event) => {
    await originalSubmitReview(event);
    if (!document.querySelector('.review-item form') && document.getElementById('generalReviewsContainer').hidden) {
        document.getElementById('reviewItemsContainer').hidden = true;
        document.getElementById('reviewThanks').hidden = false;
    }
};

initReviewPage();
