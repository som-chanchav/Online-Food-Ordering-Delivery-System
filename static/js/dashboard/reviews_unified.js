const ReviewPageConfigs = {
    '/restaurant/reviews': {
        title: 'Review អតិថិជន',
        subtitle: 'គ្រប់គ្រងនិងពិនិត្យមើលការវាយតម្លៃពីអតិថិជន',
        apiType: '',
        navId: 'nav-review-all',
        targetHeader: 'ប្រភេទទិន្នន័យ'
    },
    '/dashboard/reviews': {
        title: 'Review អតិថិជន',
        subtitle: 'គ្រប់គ្រងនិងពិនិត្យមើលការវាយតម្លៃទាំងអស់',
        apiType: '', // Empty means fetch all
        navId: 'nav-review-all',
        targetHeader: 'ប្រភេទទិន្នន័យ'
    },
    '/dashboard/reviews/food': {
        title: 'ការវាយតម្លៃម្ហូប',
        subtitle: 'គ្រប់គ្រងនិងពិនិត្យមើលការវាយតម្លៃមុខម្ហូបពីអតិថិជន',
        apiType: 'food',
        navId: 'nav-review-food',
        targetHeader: 'មុខម្ហូប'
    },
    '/dashboard/reviews/restaurant': {
        title: 'ការវាយតម្លៃភោជនីយដ្ឋាន',
        subtitle: 'គ្រប់គ្រងនិងពិនិត្យមើលការវាយតម្លៃភោជនីយដ្ឋាន',
        apiType: 'restaurant',
        navId: 'nav-review-restaurant',
        targetHeader: 'ភោជនីយដ្ឋាន'
    },
    '/dashboard/reviews/delivery': {
        title: 'ការវាយតម្លៃអ្នកដឹកជញ្ជូន',
        subtitle: 'គ្រប់គ្រងនិងពិនិត្យមើលការវាយតម្លៃអ្នកដឹកជញ្ជូន',
        apiType: 'delivery',
        navId: 'nav-review-delivery',
        targetHeader: 'អ្នកដឹកជញ្ជូន'
    },
    '/dashboard/reviews/feedback': {
        title: 'មតិរបស់អតិថិជន',
        subtitle: 'គ្រប់គ្រងនិងពិនិត្យមើលមតិទូទៅរបស់អតិថិជន',
        apiType: 'feedback',
        navId: 'nav-review-feedback',
        targetHeader: 'ប្រធានបទ'
    },
    '/dashboard/reviews/complaints': {
        title: 'បណ្ដឹងរបស់អតិថិជន',
        subtitle: 'គ្រប់គ្រងនិងដោះស្រាយបណ្ដឹងរបស់អតិថិជន',
        apiType: 'complaint',
        navId: 'nav-review-complaint',
        targetHeader: 'បញ្ហា'
    }
};

[
    ['/restaurant/reviews/food', '/dashboard/reviews/food'],
    ['/restaurant/reviews/restaurant', '/dashboard/reviews/restaurant'],
    ['/restaurant/reviews/delivery', '/dashboard/reviews/delivery'],
    ['/restaurant/reviews/feedback', '/dashboard/reviews/feedback'],
    ['/restaurant/reviews/complaints', '/dashboard/reviews/complaints'],
].forEach(([restaurantPath, dashboardPath]) => {
    ReviewPageConfigs[restaurantPath] = {
        ...ReviewPageConfigs[dashboardPath],
        navId: ReviewPageConfigs[dashboardPath].navId,
    };
});

let currentReviewConfig = null;
let currentReviews = [];
let reviewRefreshTimer = null;
let reviewRealtimeSocket = null;
let lastLiveReviewKey = "";
let lastLiveReviewAt = 0;

document.addEventListener('DOMContentLoaded', () => {
    initReviewPage();
});

window.addEventListener('dashboard:new-review', (event) => {
    handleLiveReviewEvent(event.detail || {});
});

function reviewDashboardUser() {
    try {
        return JSON.parse(localStorage.getItem('of_user') || 'null') || {};
    } catch (error) {
        return {};
    }
}

function reviewWebSocketRole() {
    const user = reviewDashboardUser();
    const role = typeof normalizeRole === 'function' ? normalizeRole(user.role_name) : String(user.role_name || '').toLowerCase();
    if (isRestaurantReviewContext() || role === 'restaurant') return 'restaurant';
    return 'admin';
}

function liveReviewKey(data = {}) {
    return String(data.review_id || `${data.review_type || ''}-${data.order_id || ''}-${data.created_at || ''}-${data.message || ''}`);
}

function handleLiveReviewEvent(data = {}) {
    const key = liveReviewKey(data);
    const now = Date.now();
    if (key && key === lastLiveReviewKey && now - lastLiveReviewAt < 1800) return;
    lastLiveReviewKey = key;
    lastLiveReviewAt = now;

    if (typeof toast === 'function') toast(data.message || 'មាន Review ថ្មីពីអតិថិជន');
    fetchReviews();
}

function setupReviewWebSocket() {
    if (reviewRealtimeSocket || !('WebSocket' in window)) return;
    const user = reviewDashboardUser();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
        role: reviewWebSocketRole(),
        user_id: user.id || user._id || user.user_id || '',
        name: user.name || '',
    });
    params.set('token', localStorage.getItem('of_access_token') || '');
    reviewRealtimeSocket = new WebSocket(`${protocol}//${window.location.host}/ws?${params.toString()}`);

    reviewRealtimeSocket.onmessage = (event) => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'new_review') handleLiveReviewEvent(data);
        } catch (error) {
            console.error('Review WS message error', error);
        }
    };

    reviewRealtimeSocket.onclose = () => {
        reviewRealtimeSocket = null;
        window.setTimeout(setupReviewWebSocket, 3000);
    };
}

function isRestaurantReviewContext() {
    return window.location.pathname.startsWith('/restaurant')
        || (typeof isRestaurantDashboardContext === 'function' && isRestaurantDashboardContext());
}

function cleanReviewPath(path) {
    return (path || '').replace(/\/$/, '') || '/';
}

function restaurantReviewPathForDashboardPath(path) {
    const cleanPath = cleanReviewPath(path);
    if (cleanPath === '/dashboard/reviews') return '/restaurant/reviews';
    if (cleanPath.startsWith('/dashboard/reviews/')) {
        return cleanPath.replace('/dashboard/reviews', '/restaurant/reviews');
    }
    return cleanPath;
}

function syncReviewLinksForRole() {
    if (!isRestaurantReviewContext()) return;
    document.querySelectorAll('.review-tabs a[href^="/dashboard/reviews"], .role-nav a[href^="/dashboard/reviews"]').forEach((link) => {
        const href = link.getAttribute('href');
        const nextHref = restaurantReviewPathForDashboardPath(href);
        if (nextHref && nextHref !== href) {
            link.setAttribute('href', nextHref);
        }
    });
}

function initReviewPage() {
    if (!checkAccess(["Admin", "Restaurant"])) return;

    const path = window.location.pathname;
    const isRestaurant = isRestaurantReviewContext();
    currentReviewConfig = ReviewPageConfigs[path];

    if (!currentReviewConfig) {
        // Fallback or generic
        currentReviewConfig = ReviewPageConfigs['/dashboard/reviews/food'];
    }

    // Update UI headers
    document.getElementById('page-title').textContent = currentReviewConfig.title + (isRestaurant ? ' - storfoode Restaurant' : ' - GROUP3 Admin');
    document.getElementById('main-title').textContent = currentReviewConfig.title;
    document.getElementById('main-subtitle').textContent = currentReviewConfig.subtitle;
    document.getElementById('table-title').textContent = 'បញ្ជី ' + currentReviewConfig.title;

    const rolePill = document.querySelector('.role-header .role-user-pill');
    if (rolePill) {
        rolePill.innerHTML = isRestaurant
            ? '<i class="fas fa-store" aria-hidden="true"></i><span>Restaurant</span>'
            : '<i class="fas fa-star" aria-hidden="true"></i><span>Admin</span>';
    }

    const kicker = document.querySelector('.role-header .role-kicker, .role-header .dashboard-kicker');
    if (kicker && isRestaurant) {
        kicker.textContent = 'storfoode Restaurant';
    }

    syncReviewLinksForRole();

    // Highlight active nav link
    // First, find the matching link by href
    const navLinks = document.querySelectorAll('.role-nav a, .dashboard-tabs a, .review-tabs a');
    navLinks.forEach(link => {
        const href = cleanReviewPath(link.getAttribute('href'));
        // Match the exact path, or if path is just /dashboard/reviews and this is the main reviews link
        if (href === cleanReviewPath(path) || (path === '/dashboard/reviews' && href === '/dashboard/reviews')) {
            link.classList.add('active');
            if (link.closest('.role-nav')) {
                // Apply inline styles to match other dashboard pages
                link.style.background = '#e9151f';
                link.style.color = '#ffffff';
                link.style.borderRight = '3px solid #bd0f18';
            }
        }
    });

    // Update table header specific to the review type
    const tr = document.getElementById('table-header-row');
    if (tr) {
        tr.innerHTML = `
            <th>ល.រ</th>
            <th>អតិថិជន</th>
            <th>កាលបរិច្ឆេទ</th>
            <th>ពិន្ទុ (Rating)</th>
            <th style="width: 30%">មតិយោបល់</th>
            <th class="text-right">សកម្មភាព</th>
        `;
    }

    fetchReviews();
    setupReviewWebSocket();
    if (reviewRefreshTimer) window.clearInterval(reviewRefreshTimer);
    reviewRefreshTimer = window.setInterval(fetchReviews, 30000);
}

async function fetchReviews() {
    try {
        const url = currentReviewConfig.apiType ? `/api/reviews?type=${encodeURIComponent(currentReviewConfig.apiType)}` : `/api/reviews`;
        const needsAllReviews = Boolean(currentReviewConfig.apiType);
        const [data, allReviewsData, ordersData, usersData] = await Promise.all([
            fetchJsonNoStore(url),
            needsAllReviews ? fetchJsonNoStore('/api/reviews') : Promise.resolve(null),
            fetchJsonNoStore('/api/orders').catch(() => ({ orders: [] })),
            fetchJsonNoStore('/api/users').catch(() => ({ users: [] })),
        ]);
        
        if (data.success) {
            const allReviews = needsAllReviews ? (allReviewsData?.reviews || []) : (data.reviews || []);
            renderReviewSignals(allReviews, ordersData.orders || [], usersData.users || []);
            refreshReviewTabCounts(allReviews);
            renderReviewsTable(data.reviews);
        } else {
            document.getElementById('reviews-table-body').innerHTML = `<tr><td colspan="6" class="text-center text-danger">មិនអាចទាញយកទិន្នន័យបានទេ</td></tr>`;
        }
    } catch (error) {
        console.error('Error fetching reviews:', error);
        document.getElementById('reviews-table-body').innerHTML = `<tr><td colspan="6" class="text-center text-danger">មានបញ្ហាក្នុងការភ្ជាប់ទៅកាន់ម៉ាស៊ីនមេ</td></tr>`;
    }
}

window.fetchReviews = fetchReviews;

async function fetchJsonNoStore(url) {
    const response = await fetch(url, {
        cache: 'no-store',
        headers: { 'Cache-Control': 'no-store' },
    });
    return response.json();
}

function reviewTypeKey(review) {
    return String(review?.review_type || 'food').trim().toLowerCase();
}

function isRecentValue(value, hours = 24) {
    if (!value) return false;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return false;
    return Date.now() - date.getTime() <= hours * 60 * 60 * 1000;
}

function refreshReviewTabCounts(reviews) {
    const counts = {
        all: reviews.length,
        food: reviews.filter((review) => reviewTypeKey(review) === 'food').length,
        restaurant: reviews.filter((review) => reviewTypeKey(review) === 'restaurant').length,
        delivery: reviews.filter((review) => reviewTypeKey(review) === 'delivery').length,
        feedback: reviews.filter((review) => reviewTypeKey(review) === 'feedback').length,
        complaints: reviews.filter((review) => reviewTypeKey(review) === 'complaint').length,
    };

    document.querySelectorAll('.review-tabs a').forEach((link) => {
        const href = cleanReviewPath(link.getAttribute('href'));
        let key = 'all';
        if (href.endsWith('/food')) key = 'food';
        if (href.endsWith('/restaurant')) key = 'restaurant';
        if (href.endsWith('/delivery')) key = 'delivery';
        if (href.endsWith('/feedback')) key = 'feedback';
        if (href.endsWith('/complaints')) key = 'complaints';

        let badge = link.querySelector('.review-tab-count');
        if (!badge) {
            badge = document.createElement('span');
            badge.className = 'review-tab-count';
            link.appendChild(badge);
        }
        badge.textContent = String(counts[key] || 0);
    });
}

function renderReviewSignals(reviews, orders, users = []) {
    const node = document.getElementById('reviewSignalGrid');
    if (!node) return;

    const recentReviews = reviews.filter((review) => isRecentValue(review.created_at, 24)).length;
    const feedbackAndComplaints = reviews.filter((review) => ['feedback', 'complaint'].includes(reviewTypeKey(review))).length;
    const recentOrders = orders.filter((order) => isRecentValue(order.created_at, 24)).length;
    const pendingOrders = orders.filter((order) => String(order.status || '').toLowerCase() === 'pending').length;
    const totalUsers = users.length;

    node.innerHTML = `
        <article class="review-signal-card">
            <i class="fas fa-bell" aria-hidden="true"></i>
            <div><span>Review ថ្មី 24h</span><strong>${recentReviews}</strong></div>
        </article>
        <article class="review-signal-card">
            <i class="fas fa-comment-dots" aria-hidden="true"></i>
            <div><span>Feedback / Complaint</span><strong>${feedbackAndComplaints}</strong></div>
        </article>
        <article class="review-signal-card">
            <i class="fas fa-cart-shopping" aria-hidden="true"></i>
            <div><span>Order ថ្មី 24h</span><strong>${recentOrders}</strong></div>
        </article>
        <article class="review-signal-card">
            <i class="fas fa-clock" aria-hidden="true"></i>
            <div><span>Order Pending</span><strong>${pendingOrders}</strong></div>
        </article>
        <article class="review-signal-card">
            <i class="fas fa-users" aria-hidden="true"></i>
            <div><span>អ្នកប្រើប្រាស់</span><strong>${totalUsers}</strong></div>
        </article>
    `;
}

function renderReviewsTable(reviews) {
    const tbody = document.getElementById('reviews-table-body');
    currentReviews = reviews || [];
    
    if (!reviews || reviews.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted">មិនមានទិន្នន័យទេ</td></tr>`;
        return;
    }

    const isRestaurant = isRestaurantReviewContext();

    tbody.innerHTML = reviews.map((review, index) => {
        const dateObj = new Date(review.created_at);
        const dateStr = dateObj.toLocaleDateString('km-KH');
        const timeStr = dateObj.toLocaleTimeString('km-KH', { hour: '2-digit', minute: '2-digit' });
        
        const stars = renderStars(review.rating);
        
        // Use generic names if missing
        const customerName = review.customer_name || review.user_name || 'អតិថិជនមិនស្គាល់ឈ្មោះ';
        const customerPhone = review.customer_phone || review.user_phone || '';
        const customerEmail = review.customer_email || review.user_email || '';
        const orderId = review.order_id || '';
        const reviewId = review._id || review.id || '';
        const orderCount = Number(review.customer_order_count || 0);
        const totalSpent = Number(review.customer_total_spent || 0);
        const lastOrderAt = review.customer_last_order_at ? new Date(review.customer_last_order_at).toLocaleDateString('km-KH') : '';
        const customerAddress = review.customer_address || '';
        
        let typeBadge = '';
        if (review.review_type === 'restaurant') typeBadge = '<span class="badge" style="background:#e9151f;color:white;padding:2px 6px;border-radius:4px;font-size:11px;">ភោជនីយដ្ឋាន</span>';
        else if (review.review_type === 'delivery') typeBadge = '<span class="badge" style="background:#0284c7;color:white;padding:2px 6px;border-radius:4px;font-size:11px;">ការដឹកជញ្ជូន</span>';
        else if (review.review_type === 'feedback') typeBadge = '<span class="badge" style="background:#16a34a;color:white;padding:2px 6px;border-radius:4px;font-size:11px;">មតិទូទៅ</span>';
        else if (review.review_type === 'complaint') typeBadge = '<span class="badge" style="background:#dc2626;color:white;padding:2px 6px;border-radius:4px;font-size:11px;">បណ្ដឹង</span>';
        else typeBadge = '<span class="badge" style="background:#f59e0b;color:white;padding:2px 6px;border-radius:4px;font-size:11px;">ម្ហូប</span>';

        const imgHtml = review.image_url ? `<br><img src="${escapeHtml(review.image_url)}" style="max-width:80px; max-height:80px; border-radius:4px; margin-top:8px; cursor:pointer;" onclick="window.open('${escapeHtml(review.image_url)}')">` : '';

        const deleteBtnHtml = !isRestaurant ? `
                    <button class="btn btn-sm btn-danger-outline" onclick="deleteReview('${escapeHtml(reviewId)}')" title="លុបចោល">
                        <i class="fas fa-trash"></i>
                    </button>
        ` : '';

        return `
            <tr>
                <td>${index + 1}</td>
                <td>
                    <div style="font-weight: 600; color: #1e293b;">${escapeHtml(customerName)}</div>
                    ${customerPhone ? `<div style="font-size: 12px; color: #475569; margin-top: 2px;"><i class="fas fa-phone-alt"></i> ${escapeHtml(customerPhone)}</div>` : ''}
                    ${customerEmail ? `<div style="font-size: 12px; color: #475569; margin-top: 2px;"><i class="fas fa-envelope"></i> ${escapeHtml(customerEmail)}</div>` : ''}
                    <div style="font-size: 12px; color: #0f766e; margin-top: 2px;"><i class="fas fa-clock-rotate-left"></i> ${orderCount} orders / $${totalSpent.toFixed(2)}</div>
                    ${lastOrderAt ? `<div style="font-size: 12px; color: #64748b; margin-top: 2px;"><i class="fas fa-calendar-day"></i> Last: ${escapeHtml(lastOrderAt)}</div>` : ''}
                    ${customerAddress ? `<div style="font-size: 12px; color: #64748b; margin-top: 2px;"><i class="fas fa-location-dot"></i> ${escapeHtml(customerAddress)}</div>` : ''}
                    ${orderId ? `<div style="font-size: 12px; color: #64748b; margin-top: 2px;">Order ID: ${escapeHtml(String(orderId).substring(0, 8))}...</div>` : ''}
                </td>
                <td>
                    <div>${dateStr}</div>
                    <div style="font-size: 12px; color: #9ca3af;">${timeStr}</div>
                </td>
                <td>
                    <div style="color: #fbbf24; font-size: 14px; margin-bottom: 4px;">${stars}</div>
                    ${typeBadge}
                </td>
                <td>
                    <div style="font-size: 13px; line-height: 1.5; color: #475569;">${review.comment ? escapeHtml(review.comment) : '<span class="text-muted italic">គ្មានមតិយោបល់</span>'}</div>
                    ${imgHtml}
                </td>
                <td class="text-right">
                    <button class="btn btn-sm btn-outline" onclick="viewCustomerDetails(${index})" title="មើលព័ត៌មាន user និង history">
                        <i class="fas fa-user"></i> User
                    </button>
                    <button class="btn btn-sm btn-outline" onclick="viewOrderDetails('${escapeHtml(orderId)}')" ${!orderId ? 'disabled title="មិនមានព័ត៌មាន Order ទេ"' : 'title="មើលព័ត៌មានការបញ្ជាទិញ"'}>
                        <i class="fas fa-receipt"></i> វិក្កយបត្រ
                    </button>
                    ${deleteBtnHtml}
                </td>
            </tr>
        `;
    }).join('');
}

function renderStars(rating) {
    if (!rating) return '-';
    let html = '';
    const fullStars = Math.floor(rating);
    const hasHalfStar = rating % 1 >= 0.5;
    
    for (let i = 0; i < fullStars; i++) {
        html += '<i class="fas fa-star"></i>';
    }
    if (hasHalfStar) {
        html += '<i class="fas fa-star-half-alt"></i>';
    }
    const emptyStars = 5 - fullStars - (hasHalfStar ? 1 : 0);
    for (let i = 0; i < emptyStars; i++) {
        html += '<i class="far fa-star"></i>';
    }
    return html;
}

function formatMoneyValue(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function formatDateTimeValue(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return escapeHtml(value);
    return date.toLocaleString('km-KH');
}

function orderHistoryTemplate(order) {
    const items = (order.items || []).map((item) => {
        const subtotal = Number(item.subtotal || 0) > 0 ? ` - ${formatMoneyValue(item.subtotal)}` : '';
        return `<span>${escapeHtml(item.food_name)} x ${escapeHtml(item.qty)}${subtotal}</span>`;
    }).join('');

    return `
        <article style="border:1px solid #e5e7eb; border-radius:8px; padding:12px; background:#fff;">
            <div style="display:flex; justify-content:space-between; gap:12px; align-items:flex-start;">
                <div>
                    <strong style="display:block; color:#172335;">${escapeHtml(order.order_code || order.id || '-')}</strong>
                    <span style="display:block; color:#64748b; font-size:12px; margin-top:3px;">${formatDateTimeValue(order.created_at)}</span>
                </div>
                <strong style="color:#e9151f;">${formatMoneyValue(order.total)}</strong>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; color:#475569; font-size:12px;">
                <span style="background:#f1f5f9; border-radius:999px; padding:3px 8px;">${escapeHtml(order.status || '-')}</span>
                <span style="background:#f1f5f9; border-radius:999px; padding:3px 8px;">${escapeHtml(order.payment_method || '-')} / ${escapeHtml(order.payment_status || '-')}</span>
                ${order.order_type ? `<span style="background:#f1f5f9; border-radius:999px; padding:3px 8px;">${escapeHtml(order.order_type)}</span>` : ''}
            </div>
            ${items ? `<div style="display:grid; gap:3px; margin-top:8px; color:#64748b; font-size:12px;">${items}</div>` : ''}
        </article>
    `;
}

function viewCustomerDetails(index) {
    const review = currentReviews[index];
    if (!review) return;

    const customerName = review.customer_name || review.user_name || 'អតិថិជនមិនស្គាល់ឈ្មោះ';
    const customerPhone = review.customer_phone || review.user_phone || '-';
    const customerEmail = review.customer_email || review.user_email || '-';
    const customerStatus = review.user_status || '-';
    const customerAddress = review.customer_address || '-';
    const orderHistory = review.customer_order_history || [];
    const historyHtml = orderHistory.length
        ? orderHistory.map(orderHistoryTemplate).join('')
        : '<div style="border:1px dashed #cbd5e1; border-radius:8px; padding:16px; color:#64748b; text-align:center;">មិនទាន់មាន order history</div>';
    const mapLink = review.delivery_map_url
        ? `<a href="${escapeHtml(review.delivery_map_url)}" target="_blank" rel="noopener" style="color:#e9151f; font-weight:800; text-decoration:none;">មើលទីតាំង</a>`
        : '';

    const modalHtml = `
        <div id="customerInfoModal" style="position:fixed; inset:0; z-index:10000; display:flex; align-items:center; justify-content:center; background:rgba(15,23,42,.55); padding:18px;">
            <div style="width:min(760px, 96vw); max-height:90vh; overflow:auto; border-radius:12px; background:#fff; box-shadow:0 24px 60px rgba(15,23,42,.24);">
                <div style="position:sticky; top:0; z-index:1; display:flex; justify-content:space-between; gap:12px; align-items:center; border-bottom:1px solid #e5e7eb; padding:16px 18px; background:#fff;">
                    <div>
                        <h3 style="margin:0; color:#172335; font-size:18px;"><i class="fas fa-user-circle"></i> ព័ត៌មាន User</h3>
                        <p style="margin:4px 0 0; color:#64748b; font-size:13px;">ព័ត៌មានអតិថិជន និងប្រវត្តិបញ្ជាទិញ</p>
                    </div>
                    <button onclick="document.getElementById('customerInfoModal').remove()" style="width:34px; height:34px; border:0; border-radius:8px; color:#64748b; background:#f1f5f9; cursor:pointer; font-size:18px;">&times;</button>
                </div>

                <div style="padding:18px; display:grid; gap:16px;">
                    <section style="display:grid; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:10px;">
                        <article style="border:1px solid #e5e7eb; border-radius:8px; padding:12px;"><span style="color:#64748b; font-size:12px;">Orders</span><strong style="display:block; margin-top:5px; color:#172335; font-size:22px;">${Number(review.customer_order_count || 0)}</strong></article>
                        <article style="border:1px solid #e5e7eb; border-radius:8px; padding:12px;"><span style="color:#64748b; font-size:12px;">Total spent</span><strong style="display:block; margin-top:5px; color:#172335; font-size:22px;">${formatMoneyValue(review.customer_total_spent)}</strong></article>
                        <article style="border:1px solid #e5e7eb; border-radius:8px; padding:12px;"><span style="color:#64748b; font-size:12px;">Last order</span><strong style="display:block; margin-top:5px; color:#172335; font-size:14px;">${formatDateTimeValue(review.customer_last_order_at)}</strong></article>
                    </section>

                    <section style="border:1px solid #e5e7eb; border-radius:8px; padding:14px; background:#fbfdff;">
                        <h4 style="margin:0 0 10px; color:#172335;">Contact</h4>
                        <div style="display:grid; grid-template-columns:120px minmax(0, 1fr); gap:8px 12px; color:#475569; font-size:14px;">
                            <strong>ឈ្មោះ</strong><span>${escapeHtml(customerName)}</span>
                            <strong>ទូរស័ព្ទ</strong><span>${escapeHtml(customerPhone)}</span>
                            <strong>Email</strong><span>${escapeHtml(customerEmail)}</span>
                            <strong>Status</strong><span>${escapeHtml(customerStatus)}</span>
                            <strong>Address</strong><span>${escapeHtml(customerAddress)} ${mapLink}</span>
                        </div>
                    </section>

                    <section>
                        <h4 style="margin:0 0 10px; color:#172335;">Order History</h4>
                        <div style="display:grid; gap:10px;">${historyHtml}</div>
                    </section>
                </div>
            </div>
        </div>
    `;

    document.getElementById('customerInfoModal')?.remove();
    document.body.insertAdjacentHTML('beforeend', modalHtml);
}

async function viewOrderDetails(orderId) {
    if (!orderId || orderId === 'undefined') return;
    
    try {
        const response = await fetch(`/api/orders/${orderId}`);
        const data = await response.json();
        
        if (!data.order) {
            alert('រកមិនឃើញទិន្នន័យ Order នេះទេ');
            return;
        }
        
        const order = data.order;
        const itemsHtml = (order.items || []).map(item => `
            <div style="display:flex; justify-content:space-between; margin-bottom:5px;">
                <span>${item.qty}x ${escapeHtml(item.food_name)}</span>
                <span>$${Number(item.subtotal || 0).toFixed(2)}</span>
            </div>
        `).join('');

        const modalHtml = `
            <div id="invoiceModal" style="position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(0,0,0,0.5); z-index:9999; display:flex; align-items:center; justify-content:center;">
                <div style="background:#fff; width:90%; max-width:450px; border-radius:12px; padding:20px; box-shadow:0 10px 25px rgba(0,0,0,0.2);">
                    <div style="display:flex; justify-content:space-between; border-bottom:1px solid #eee; padding-bottom:10px; margin-bottom:15px;">
                        <h3 style="margin:0; color:#1e293b;"><i class="fas fa-receipt"></i> វិក្កយបត្រ (Invoice)</h3>
                        <button onclick="document.getElementById('invoiceModal').remove()" style="background:none; border:none; font-size:18px; cursor:pointer; color:#94a3b8;">&times;</button>
                    </div>
                    
                    <div style="font-size:14px; color:#475569; margin-bottom:15px;">
                        <div style="margin-bottom:5px;"><strong>លេខ Order:</strong> ${escapeHtml(order.order_code || order.id)}</div>
                        <div style="margin-bottom:5px;"><strong>អតិថិជន:</strong> ${escapeHtml(order.customer_name)} (${escapeHtml(order.phone)})</div>
                        <div style="margin-bottom:5px;"><strong>កាលបរិច្ឆេទ:</strong> ${new Date(order.created_at).toLocaleString('km-KH')}</div>
                        <div style="margin-bottom:5px;"><strong>ស្ថានភាព:</strong> ${escapeHtml(order.status)}</div>
                    </div>
                    
                    <div style="background:#f8fafc; padding:10px; border-radius:8px; margin-bottom:15px;">
                        <div style="font-weight:bold; margin-bottom:10px; border-bottom:1px solid #e2e8f0; padding-bottom:5px;">មុខម្ហូប</div>
                        ${itemsHtml}
                    </div>
                    
                    <div style="text-align:right; font-size:16px; font-weight:bold; color:#e9151f;">
                        សរុប (Total): $${Number(order.total || 0).toFixed(2)}
                    </div>
                    
                    <div style="margin-top:20px; text-align:center;">
                        <button onclick="document.getElementById('invoiceModal').remove()" style="background:#e9151f; color:#fff; border:none; padding:8px 24px; border-radius:6px; cursor:pointer; font-weight:bold;">បិទ</button>
                    </div>
                </div>
            </div>
        `;
        
        const existing = document.getElementById('invoiceModal');
        if (existing) existing.remove();
        
        document.body.insertAdjacentHTML('beforeend', modalHtml);
        
    } catch (error) {
        console.error(error);
        alert('មានបញ្ហាក្នុងការទាញយកវិក្កយបត្រ');
    }
}

function deleteReview(id) {
    if (confirm('តើអ្នកពិតជាចង់លុបការវាយតម្លៃនេះមែនទេ?')) {
        alert('មុខងារលុបមិនទាន់បានភ្ជាប់ទៅ API ទេ (ID: ' + id + ')');
    }
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
