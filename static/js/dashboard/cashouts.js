/* ─── Driver Cashout / Withdrawal Requests ─── */
function cashoutEscape(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function cashoutMessage(message) {
    if (typeof toast === "function") toast(message);
    else if (typeof roleToast === "function") roleToast(message);
    else window.alert(message);
}

function cashoutStatusBadge(status) {
    const value = String(status || "Pending");
    const labels = {
        Pending: "កំពុងរង់ចាំ",
        Processing: "កំពុងដំណើរការ",
        Finalizing: "កំពុងបញ្ចប់",
        Completed: "បានបង់រួច",
        Rejected: "បដិសេធ",
    };
    const label = labels[value] || value;
    return `<span class="badge ${cashoutEscape(value.toLowerCase())}">${cashoutEscape(label)}</span>`;
}

function cashoutDate(value) {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value).slice(0, 16);
    return date.toLocaleDateString("km-KH", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

function cashoutActions(request) {
    const requestId = cashoutEscape(request.id);
    if (request.status === "Pending") {
        return `<div class="withdrawal-actions">
            <button class="withdrawal-decision-btn approve" type="button" data-cashout-action="approve" data-request-id="${requestId}">
                <i class="fas fa-check"></i> អនុម័ត
            </button>
            <button class="withdrawal-decision-btn reject" type="button" data-cashout-action="reject" data-request-id="${requestId}">
                <i class="fas fa-times"></i> បដិសេធ
            </button>
        </div>`;
    }
    if (request.status === "Processing") {
        return `<div class="withdrawal-actions">
            <input type="file" accept="image/jpeg,image/png,image/webp" data-cashout-proof="${requestId}" aria-label="Payment proof image">
            <button class="withdrawal-decision-btn approve" type="button" data-cashout-action="pay" data-request-id="${requestId}">
                <i class="fas fa-money-bill-wave"></i> បង់លុយ
            </button>
        </div>`;
    }
    const proof = request.payment_proof_url
        ? `<a href="${cashoutEscape(request.payment_proof_url)}" target="_blank" rel="noopener"><i class="fas fa-receipt"></i> មើលបង្កាន់ដៃ</a><br>`
        : "";
    return `${proof}<span>${cashoutEscape(request.payment_reference || request.admin_note || "-")}</span>`;
}

function renderCashoutRequests(requests) {
    const panel = document.querySelector("#roleCashoutPanel");
    if (!panel) return;
    if (!requests.length) {
        panel.innerHTML = `<div class="dashboard-empty-state">
            <i class="fas fa-wallet" style="font-size:48px;color:#cbd5e1;margin-bottom:8px;"></i>
            <strong>មិនមានសំណើដកប្រាក់នៅឡើយទេ</strong>
            <span>សំណើដកប្រាក់របស់អ្នកដឹកជញ្ជូននឹងបង្ហាញនៅទីនេះ។</span>
        </div>`;
        return;
    }
    const priority = { Pending: 0, Processing: 1, Finalizing: 2, Completed: 3, Rejected: 4 };
    const sorted = [...requests].sort((left, right) => (priority[left.status] ?? 9) - (priority[right.status] ?? 9));

    const pendingCount = sorted.filter((r) => r.status === "Pending").length;
    const completedCount = sorted.filter((r) => r.status === "Completed").length;
    const totalAmount = sorted.reduce((sum, r) => sum + Number(r.amount || 0), 0);

    panel.innerHTML = `
        <div class="cashout-stats" style="display:flex;gap:16px;padding:16px;flex-wrap:wrap;">
            <div class="cashout-stat-card" style="flex:1;min-width:140px;background:linear-gradient(135deg,#fef3c7,#fde68a);border-radius:12px;padding:16px;">
                <div style="font-size:12px;color:#92400e;font-weight:600;text-transform:uppercase;">កំពុងរង់ចាំ</div>
                <div style="font-size:28px;font-weight:700;color:#78350f;">${pendingCount}</div>
            </div>
            <div class="cashout-stat-card" style="flex:1;min-width:140px;background:linear-gradient(135deg,#d1fae5,#a7f3d0);border-radius:12px;padding:16px;">
                <div style="font-size:12px;color:#065f46;font-weight:600;text-transform:uppercase;">បានបង់រួច</div>
                <div style="font-size:28px;font-weight:700;color:#064e3b;">${completedCount}</div>
            </div>
            <div class="cashout-stat-card" style="flex:1;min-width:140px;background:linear-gradient(135deg,#dbeafe,#bfdbfe);border-radius:12px;padding:16px;">
                <div style="font-size:12px;color:#1e40af;font-weight:600;text-transform:uppercase;">ទឹកប្រាក់សរុប</div>
                <div style="font-size:28px;font-weight:700;color:#1e3a8a;">$${totalAmount.toFixed(2)}</div>
            </div>
        </div>
        <div class="withdrawal-table-wrap"><table class="withdrawal-table">
            <thead><tr>
                <th>កាលបរិច្ឆេទ</th>
                <th>អ្នកដឹកជញ្ជូន</th>
                <th>គណនីទទួល</th>
                <th>ចំនួនទឹកប្រាក់</th>
                <th>ស្ថានភាព</th>
                <th>សកម្មភាព</th>
            </tr></thead>
            <tbody>${sorted.map((request) => `<tr>
                <td>${cashoutDate(request.requested_at || request.created_at)}</td>
                <td>
                    <strong>${cashoutEscape(request.driver_name || "អ្នកដឹកជញ្ជូន")}</strong><br>
                    <span>${cashoutEscape(request.driver_email || request.driver_id)}</span>
                </td>
                <td>
                    <strong>${cashoutEscape(request.bank_name || "Bank / E-Wallet")}</strong><br>
                    <span>${cashoutEscape(request.account_name || "")} · ${cashoutEscape(request.account_number || "-")}</span>
                    ${request.payout_qr_url ? `<br><a href="${cashoutEscape(request.payout_qr_url)}" target="_blank" rel="noopener"><i class="fas fa-qrcode"></i> QR Code</a>` : ""}
                </td>
                <td><strong style="font-size:16px;color:#059669;">$${Number(request.amount || 0).toFixed(2)}</strong></td>
                <td>${cashoutStatusBadge(request.status)}</td>
                <td>${cashoutActions(request)}</td>
            </tr>`).join("")}</tbody>
        </table></div>`;
}

async function fetchCashoutRequests() {
    try {
        const data = await api("/users/driver/cashout-requests");
        renderCashoutRequests(data.requests || []);
    } catch (error) {
        console.error("Error fetching cashout requests:", error);
        const panel = document.querySelector("#roleCashoutPanel");
        if (panel) {
            panel.innerHTML = `<div class="dashboard-empty-state">
                <i class="fas fa-exclamation-triangle" style="font-size:48px;color:#f59e0b;margin-bottom:8px;"></i>
                <strong>មិនអាចទាញយកទិន្នន័យបានទេ</strong>
                <span>${cashoutEscape(error.message)}</span>
            </div>`;
        }
    }
}

async function updateCashoutRequest(requestId, action, body) {
    const response = await api(`/users/driver/cashout-requests/${encodeURIComponent(requestId)}/${action}`, {
        method: "PATCH",
        body,
    });
    cashoutMessage(response.message || "សំណើដកប្រាក់បានធ្វើបច្ចុប្បន្នភាព។");
    await fetchCashoutRequests();
}

document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-cashout-action]");
    if (!button) return;
    const requestId = button.dataset.requestId;
    const action = button.dataset.cashoutAction;
    if (!requestId || !action) return;
    try {
        if (action === "approve") {
            if (!window.confirm("តើអ្នកប្រាកដជាចង់អនុម័តសំណើដកប្រាក់នេះមែនទេ?")) return;
            await updateCashoutRequest(requestId, action, JSON.stringify({}));
            return;
        }
        if (action === "reject") {
            const note = window.prompt("សូមបញ្ចូលមូលហេតុនៃការបដិសេធ:") || "";
            await updateCashoutRequest(requestId, action, JSON.stringify({ note }));
            return;
        }
        const reference = window.prompt("សូមបញ្ចូល reference នៃការទូទាត់ (ធនាគារ/ទូរស័ព្ទ):") || "";
        const proof = document.querySelector(`[data-cashout-proof="${CSS.escape(requestId)}"]`)?.files?.[0];
        if (!reference || !proof) {
            cashoutMessage("សូមបញ្ចូល reference និង រូបភាពបង្កាន់ដៃ។");
            return;
        }
        const formData = new FormData();
        formData.set("payment_reference", reference);
        formData.set("payment_proof", proof);
        await updateCashoutRequest(requestId, action, formData);
    } catch (error) {
        cashoutMessage(error.message);
    }
});

document.addEventListener("DOMContentLoaded", fetchCashoutRequests);
