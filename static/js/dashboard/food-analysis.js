document.addEventListener("DOMContentLoaded", () => {
    initAnalysisDashboard();
});

let charts = {};

async function initAnalysisDashboard() {
    if (!checkAccess(["Admin", "Restaurant"])) return;

    const periodSelect = document.getElementById("analysisPeriod");
    if (periodSelect) {
        periodSelect.addEventListener("change", (e) => {
            loadAnalysisData(e.target.value);
        });
    }
    
    // Initial load
    await loadAnalysisData("30_days");
}

async function loadAnalysisData(period) {
    try {
        const data = await api(`/analytics/food?period=${encodeURIComponent(period)}`);
        
        renderKPIs(data.kpis);
        renderCharts(data.charts);
        renderTable(data.table);
        
        const csvBtn = document.getElementById("downloadFoodCsv");
        const excelBtn = document.getElementById("downloadFoodExcel");
        const encodedPeriod = encodeURIComponent(period);
        bindAuthorizedDownload(csvBtn, `/analytics/food/export/csv?period=${encodedPeriod}`, `food-analysis-${period}.csv`);
        bindAuthorizedDownload(excelBtn, `/analytics/food/export/excel?period=${encodedPeriod}`, `food-analysis-${period}.xlsx`);
    } catch (err) {
        console.error(err);
        toast("Error loading analytics data: " + err.message);
    }
}

function renderKPIs(kpis) {
    const el = (id, val) => {
        const e = document.getElementById(id);
        if (e) e.textContent = val;
    };
    
    el("kpi-total-menu", kpis.total_menu);
    el("kpi-available-menu", kpis.available_menu);
    el("kpi-out-of-stock", kpis.out_of_stock);
    el("kpi-total-items-sold", kpis.total_items_sold);
    el("kpi-total-revenue", "$" + kpis.total_revenue.toFixed(2));
    el("kpi-total-profit", "$" + kpis.total_profit.toFixed(2));
    el("kpi-best-seller", kpis.best_seller);
    el("kpi-lowest-seller", kpis.lowest_seller);
}

function renderCharts(chartData) {
    // Top 10 Menu - Bar Chart
    updateChart("top10Chart", "bar", chartData.top_10_menu, "Total Sold");
    
    // Category - Pie Chart
    updateChart("categoryChart", "pie", chartData.sales_by_category, "Revenue");
    
}

function updateChart(canvasId, type, data, label) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    
    if (charts[canvasId]) {
        charts[canvasId].destroy();
    }
    
    const ctx = canvas.getContext("2d");
    
    const bgColors = [
        'rgba(255, 99, 132, 0.6)',
        'rgba(54, 162, 235, 0.6)',
        'rgba(255, 206, 86, 0.6)',
        'rgba(75, 192, 192, 0.6)',
        'rgba(153, 102, 255, 0.6)',
        'rgba(255, 159, 64, 0.6)'
    ];
    
    charts[canvasId] = new Chart(ctx, {
        type: type,
        data: {
            labels: data.labels,
            datasets: [{
                label: label,
                data: data.data,
                backgroundColor: type === 'pie' ? bgColors : 'rgba(54, 162, 235, 0.6)',
                borderColor: type === 'pie' ? bgColors.map(c => c.replace('0.6', '1')) : 'rgba(54, 162, 235, 1)',
                borderWidth: 1,
                fill: type === 'line' ? true : false,
                tension: 0.3
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
        }
    });
}

function renderTable(tableData) {
    const tbody = document.getElementById("analyticsTableBody");
    if (!tbody) return;
    
    if (tableData.length === 0) {
        tbody.innerHTML = `<tr><td colspan="12" style="text-align:center;">No data available for this period.</td></tr>`;
        return;
    }
    
    tbody.innerHTML = tableData.map((row, index) => {
        const image = row.image 
            ? `<img src="${row.image}" style="width:40px; height:40px; border-radius:6px; object-fit:cover;">` 
            : `<div style="width:40px; height:40px; border-radius:6px; background:#f3f4f6; display:flex; align-items:center; justify-content:center; font-size:12px; color:#9ca3af;">-</div>`;
            
        return `
            <tr>
                <td>${index + 1}</td>
                <td>
                    <div style="display:flex; align-items:center; gap:8px;">
                        ${image}
                        <strong>${row.name}</strong>
                    </div>
                </td>
                <td>${row.category}</td>
                <td>$${row.price.toFixed(2)}</td>
                <td>${row.sold}</td>
                <td>$${row.revenue.toFixed(2)}</td>
                <td>$${row.cost.toFixed(2)}</td>
                <td>$${row.profit.toFixed(2)}</td>
                <td><span class="badge" style="background:${row.margin_percent >= 30 ? '#10b981' : '#f59e0b'}; color:white; padding:4px 8px; border-radius:12px;">${row.margin_percent}%</span></td>
                <td>${row.stock}</td>
                <td>${row.status}</td>
            </tr>
        `;
    }).join("");
}
