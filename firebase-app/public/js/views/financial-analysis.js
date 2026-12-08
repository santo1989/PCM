// Financial Analysis Dashboard: port of reports/financial_analysis/** (index + partials) and FinancialAnalysisDashboardController.
// The Laravel page fetches /financial-analysis/data; here the same payload is computed in the browser (financial-analysis-logic.js) from the
// month summaries, plus the entries of the chosen range for the Transactions table (bounded, kept for the session).
import { h, spinner, reportNav, chart, dataTable } from '../ui.js';
import * as D from './reportsb-data.js';
import { contextCard, outlookCard, readFooter } from './reportsb-ui.js';
import { dashboardData, transactionRows, budgetMonths, PERIODS } from './financial-analysis-logic.js';
import { resolveDateRange, nf } from '../engine/analysis.js';

const PALETTE = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ac'];
const fmt = (v, dec = 2) => (v === null || v === undefined || Number.isNaN(v) ? '—' : nf(v, dec));
let live = [], timer = null;

export async function render(el, ctx) {
    clearInterval(timer);
    live.forEach((c) => c.destroy()); live = [];
    el.append(spinner());
    D.fresh();
    const d = await D.base(), cats = d.cats.filter((c) => c.type === 'EXPENSE').sort((a, b) => a.name.localeCompare(b.name)), p = ctx.params || {};
    const sel = (cls, id, opts, value) => h('select', { id, class: `form-select form-select-sm ${cls}` }, opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)));
    const periodSel = sel('', 'periodSelect', PERIODS, p.period || 'this_month'), categorySel = sel('', 'categorySelect', [['', 'All Categories'], ...cats.map((c) => [c.id, c.name])], p.category_id || '');
    const startIn = h('input', { type: 'date', id: 'startDateInput', class: 'form-control form-control-sm', value: p.start_date || '', min: d.first, max: d.today });
    const endIn = h('input', { type: 'date', id: 'endDateInput', class: 'form-control form-control-sm', value: p.end_date || '', min: d.first, max: d.today });
    const autoSel = sel('', 'autoRefreshSelect', [['0', 'Off'], ['30', 'Every 30s'], ['60', 'Every 60s'], ['120', 'Every 120s']], '30');
    const updated = h('span', { id: 'lastUpdated' }, '—');

    const kpi = (label, grad, id, extra) => h('div', { class: 'col-xl-3 col-md-6' }, h('div', { class: `stat-card grad-${grad}` }, h('div', { class: 'small opacity-75' }, label), h('div', { class: 'fs-3 fw-bold', id }, '—'), extra));
    const healthLabel = h('div', { class: 'small opacity-75', id: 'kpi-health-label' });
    const box = (title, icon, canvasId, note) => [h('div', { class: 'card-header' }, h('i', { class: `bi ${icon}` }), ` ${title}`), h('div', { class: 'card-body' }, h('div', { style: 'position: relative; height: 260px' }, h('canvas', { id: canvasId })), note)];
    const card = (cols, ...kids) => h('div', { class: cols }, h('div', { class: 'card h-100' }, kids));
    const loading = (cls = 'text-muted small') => h('div', { class: cls }, 'Loading…');
    const healthBox = h('div', { class: 'card-body', style: 'max-height: 340px; overflow-y: auto;' }, loading()), insightBox = h('div', { class: 'card-body', style: 'max-height: 340px; overflow-y: auto;' }, loading());
    const anomalyBox = h('div', { class: 'card-body p-0', style: 'max-height: 300px; overflow-y: auto;' }, loading('text-muted small p-2')), recBox = h('div', { class: 'card-body p-0', style: 'max-height: 300px; overflow-y: auto;' }, loading('text-muted small p-2'));
    const contextBox = h('div', { id: 'analyticsContext' }), outlookBox = h('div'), tableBox = h('div', { class: 'table-responsive' }), recent = h('div', { class: 'card-body p-0', id: 'recentActivity', style: 'max-height: 420px; overflow-y: auto;' }, loading('text-muted small p-2'));
    const foot = h('div');

    const cv = (id) => el.querySelector(`#${id}`);
    const filters = () => {
        const custom = !!(startIn.value && endIn.value), f = { period: custom ? 'custom' : periodSel.value };
        if (custom) { f.start_date = startIn.value; f.end_date = endIn.value; }
        if (categorySel.value) f.category_id = categorySel.value;
        return f;
    };
    let latest = null, allTx = [], lastCtxKey = '', dt = null;

    function drawCharts(data) {
        live.forEach((c) => c.destroy()); live = [];
        const t = data.trend, labels = [...t.labels, ...t.forecast.labels], pad = (a) => [...a, ...t.forecast.labels.map(() => null)];
        const fx = [...t.labels.map(() => null), ...t.forecast.expense];
        if (t.expense.length) fx[t.labels.length - 1] = t.expense.at(-1);
        const col = (n) => PALETTE[n % PALETTE.length], inv = data.investment, cb = data.category_breakdown;
        const specs = [
            ['trendChart', { type: 'line', data: { labels, datasets: [{ label: 'Income', data: pad(t.income), borderColor: '#59a14f', fill: false, tension: 0.2 }, { label: 'Expense', data: pad(t.expense), borderColor: '#e15759', fill: false, tension: 0.2 },
                { label: 'Expense Forecast', data: fx, borderColor: '#e15759', borderDash: [6, 4], fill: false, pointRadius: 2 }] }, options: { interaction: { mode: 'index', intersect: false } } }],
            ['categoryChart', { type: 'pie', data: { labels: cb.map((r) => r.category_name), datasets: [{ data: cb.map((r) => r.amount), backgroundColor: cb.map((_, i) => col(i)) }] },
                options: { onClick: (_e, els) => { if (els.length) showRecent(cb[els[0].index].category_name); } } }],
            ['ruleChart', { type: 'doughnut', data: { labels: data.spending_by_rule.map((r) => r.rule), datasets: [{ data: data.spending_by_rule.map((r) => r.total), backgroundColor: data.spending_by_rule.map((_, i) => col(i)) }] } }],
            ['dayOfWeekChart', { type: 'bar', data: { labels: data.day_of_week.map((r) => r.day), datasets: [{ label: 'Total Spent', data: data.day_of_week.map((r) => r.total), backgroundColor: '#4e79a7' }] } }],
            ['budgetChart', { type: 'bar', data: { labels: data.budget.rows.map((r) => r.category_name), datasets: [{ label: 'Projected', data: data.budget.rows.map((r) => r.projected), backgroundColor: '#bab0ac' },
                { label: 'Actual', data: data.budget.rows.map((r) => r.actual), backgroundColor: data.budget.rows.map((r) => (r.utilization_percent > 100 ? '#e15759' : '#59a14f')) }] } }],
            ['investmentAllocationChart', { type: 'doughnut', data: { labels: inv.asset_allocation.map((r) => r.rule), datasets: [{ data: inv.asset_allocation.map((r) => r.balance), backgroundColor: inv.asset_allocation.map((_, i) => col(i)) }] } }],
            ['investmentProjectionChart', { type: 'bar', data: { labels: inv.compound_growth_projection.projections.map((x) => `${x.years}yr`), datasets: [
                { type: 'bar', label: 'Projected Value', data: inv.compound_growth_projection.projections.map((x) => x.projected_value), backgroundColor: '#4facfe' },
                { type: 'line', label: '4% Rule Target', data: inv.compound_growth_projection.projections.map(() => inv.four_percent_rule.target_amount), borderColor: '#f5576c', borderDash: [6, 4], pointRadius: 0, fill: false }] } }],
        ];
        specs.forEach(async ([id, cfg]) => { const canvas = cv(id); if (!canvas) return; try { live.push(await chart(canvas, cfg)); } catch (e) { console.warn('Chart not drawn', e); } });
    }

    function showRecent(category) {
        const rows = category ? allTx.filter((r) => r.category === category) : allTx;
        recent.replaceChildren(...[
            category ? h('div', { class: 'small mb-2 p-2' }, 'Filtered to ', h('strong', null, category), ' — ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); showRecent(); } }, 'clear')) : null,
            rows.length ? rows.slice(0, 30).map((r) => h('div', { class: 'p-2 border-bottom' }, h('div', null, h('strong', null, r.name), ' ', h('small', { class: 'text-muted' }, `(${r.category})`)), h('div', { class: 'small' }, `${r.date} — ${fmt(r.amount)}`)))
                : h('div', { class: 'text-muted small' }, 'No transactions in this category for the selected period.')].flat().filter(Boolean));
        if (!category && !rows.length) recent.replaceChildren(h('div', { class: 'text-muted small p-2' }, 'No transactions in this period.'));
    }

    function fillKpis(data) {
        const k = data.kpis, hs = data.health_score, set = (id, v) => { cv(id).textContent = v; };
        set('kpi-balance', fmt(k.balance)); set('kpi-projected-balance', fmt(k.projected_balance)); set('kpi-period-income', fmt(k.period_income)); set('kpi-period-expense', fmt(k.period_expense));
        set('kpi-savings-rate', `${fmt(k.savings_rate, 1)}%`); set('kpi-burn-rate', fmt(k.burn_rate)); set('kpi-runway', k.runway_days === null ? 'Unlimited' : `${Math.round(k.runway_days)} days`);
        set('kpi-health-score', `${hs.score} / 100`); healthLabel.textContent = hs.label;
        const net = cv('kpi-period-net'); net.textContent = fmt(k.period_net); net.classList.toggle('text-success', k.period_net >= 0); net.classList.toggle('text-danger', k.period_net < 0);
    }

    function fillInsights(data) {
        const ai = data.ai_insights, hs = data.health_score, sev = (s) => (s === 'critical' ? 'danger' : s === 'high' ? 'warning' : 'info');
        healthBox.replaceChildren(...Object.entries(hs.components).map(([key, c]) => h('div', { class: 'mb-2' },
            h('div', { class: 'd-flex justify-content-between small' }, h('span', null, key.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()), ' ', h('span', { class: 'text-muted' }, `(${c.weight}%)`)), h('span', null, c.score)),
            h('div', { class: 'progress', style: 'height:8px;' }, h('div', { class: `progress-bar ${c.score >= 70 ? 'bg-success' : c.score >= 40 ? 'bg-warning' : 'bg-danger'}`, style: `width:${c.score}%` })))));
        insightBox.replaceChildren(...(ai.summary.length ? ai.summary.map((i) => h('div', { class: `alert alert-${i.type} py-2 mb-2` }, i.message)) : [h('div', { class: 'text-muted small' }, 'No notable insights for this period yet.')]));
        anomalyBox.replaceChildren(...(ai.anomalies.length ? ai.anomalies.map((a) => h('div', { class: 'p-2 border-bottom' }, h('div', { class: 'd-flex justify-content-between' }, h('strong', null, a.category), h('span', { class: `badge bg-${sev(a.severity)}` }, a.severity)), h('div', { class: 'small text-muted' }, a.suggestion)))
            : [h('div', { class: 'text-muted small p-2' }, 'No anomalies detected.')]));
        recBox.replaceChildren(...(ai.recommendations.length ? ai.recommendations.map((r) => h('div', { class: 'p-2 border-bottom' }, h('div', { class: 'd-flex justify-content-between' }, h('strong', null, r.title), h('span', { class: `badge bg-${r.priority === 'critical' ? 'danger' : r.priority === 'high' ? 'warning' : 'secondary'}` }, r.priority)), h('div', { class: 'small text-muted' }, r.message)))
            : [h('div', { class: 'text-muted small p-2' }, 'No recommendations right now.')]));
    }

    async function fillTable(rows) {
        dt?.destroy?.(); dt = null;
        const table = h('table', { class: 'table table-hover table-sm', id: 'datatablesSimple' }, h('thead', null, h('tr', null, ['Date', 'Name', 'Category', 'Type', 'Rule'].map((t) => h('th', null, t)), h('th', { class: 'text-end' }, 'Amount'))),
            h('tbody', null, rows.map((r) => h('tr', null, h('td', null, r.date), h('td', null, r.name), h('td', null, r.category), h('td', null, h('span', { class: `badge ${r.types === 'INCOME' ? 'bg-success' : 'bg-danger'}` }, r.types)), h('td', null, r.rules), h('td', { class: 'text-end' }, nf(r.amount, 2))))));
        tableBox.replaceChildren(table);
        try { dt = await dataTable(table, { perPage: 10 }); } catch { /* the plain table stays */ }
    }

    let busy = false;
    async function refresh() {
        if (busy) return;
        busy = true;
        try {
            const f = filters(), range = resolveDateRange(f, d.mode, d.today);
            history.replaceState(null, '', `#/financial-analysis?${new URLSearchParams(f)}`);
            await D.withBudgets(d, budgetMonths(d, range)); await D.withInvestments(d);
            const entries = await D.entriesIn(range.start, range.end), tx = transactionRows(entries, d.cats, range, f.category_id);
            const data = dashboardData(d, f, tx);
            latest = data; allTx = tx;
            fillKpis(data); drawCharts(data); fillInsights(data); showRecent();
            fillTable(tx);
            outlookBox.replaceChildren(...[outlookCard(data.ai_insights.outlook, { cats: d.cats, db: ctx.db, toast: ctx.toast })].filter(Boolean));
            const key = `${range.start}|${range.end}`;
            if (key !== lastCtxKey) { lastCtxKey = key; contextBox.style.opacity = 0.5; D.contextFor(range.start, range.end).then((c) => { if (lastCtxKey === key) contextBox.replaceChildren(contextCard(c, ctx.settings)); }).catch(() => { lastCtxKey = ''; }).finally(() => { contextBox.style.opacity = 1; }); }
            foot.replaceChildren(readFooter(D.readText()));
            updated.textContent = new Date().toLocaleTimeString();
        } catch (e) { console.error(e); ctx.toast(e.message || 'Could not refresh.', 'danger'); } finally { busy = false; }
    }
    void latest;
    function schedule() { clearInterval(timer); const s = parseInt(autoSel.value, 10); if (s > 0) timer = setInterval(() => { if (!el.isConnected) return clearInterval(timer); refresh(); }, s * 1000); }
    periodSel.addEventListener('change', () => { if (periodSel.value !== 'custom') { startIn.value = ''; endIn.value = ''; } refresh(); });
    categorySel.addEventListener('change', refresh);
    [startIn, endIn].forEach((i) => i.addEventListener('change', () => { periodSel.value = 'custom'; refresh(); }));
    autoSel.addEventListener('change', schedule);

    const lab = (t, input) => [h('label', { class: 'form-label small mb-1' }, t), input];
    el.replaceChildren(h('div', { class: 'container-fluid mt-4', dataset: { exportRegion: '' } }, reportNav('financial-analysis'),
        h('div', { class: 'gradient-header mb-4' }, h('h2', { class: 'mb-1' }, h('i', { class: 'bi bi-clipboard-data' }), ' Financial Analysis Dashboard'),
            h('div', { class: 'small' }, 'Consolidated view across budget, income/expense, investments, and AI-powered insights. Last updated: ', updated)),
        h('div', { class: 'card mb-4 no-print' }, h('div', { class: 'card-body' }, h('div', { class: 'row g-2 align-items-end' },
            h('div', { class: 'col-md-2' }, lab('Period', periodSel)),
            h('div', { id: 'customRange', class: 'col-md-3 d-flex gap-2' }, h('div', { class: 'flex-fill' }, lab('Start', startIn)), h('div', { class: 'flex-fill' }, lab('End', endIn))),
            h('div', { class: 'col-md-3' }, lab('Category', categorySel)), h('div', { class: 'col-md-2' }, lab('Auto-Refresh', autoSel)),
            h('div', { class: 'col-12 col-md-2 d-flex flex-wrap gap-2 justify-content-md-end' },
                h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', onclick: () => window.print() }, h('i', { class: 'bi bi-printer' }), ' Print'),
                h('button', { type: 'button', id: 'refreshBtn', class: 'btn btn-outline-secondary btn-sm', onclick: refresh }, h('i', { class: 'bi bi-arrow-clockwise' }), ' Refresh'),
                h('a', { href: '#/financial-analysis', class: 'btn btn-outline-danger btn-sm' }, h('i', { class: 'bi bi-arrow-counterclockwise' }), ' Reset'))))),
        h('div', { class: 'row g-3 mb-4' }, kpi('Cash Balance', 1, 'kpi-balance'), kpi('Projected Month-End Balance', 2, 'kpi-projected-balance'), kpi('Period Income', 3, 'kpi-period-income'), kpi('Period Expense', 4, 'kpi-period-expense'),
            kpi('Period Net', 1, 'kpi-period-net'), kpi('Savings Rate', 2, 'kpi-savings-rate'), kpi('Burn Rate (per day)', 3, 'kpi-burn-rate'), kpi('Cash Runway', 4, 'kpi-runway'), kpi('Financial Health Score', 1, 'kpi-health-score', healthLabel)),
        contextBox,
        h('div', { class: 'row g-3 mb-4' }, card('col-xl-8', ...box('Income vs Expense Trend', 'bi-graph-up', 'trendChart')), card('col-xl-4', ...box('Category Breakdown', 'bi-pie-chart', 'categoryChart', h('div', { class: 'small text-muted text-center mt-2' }, 'Click a slice to filter Recent Activity below')))),
        h('div', { class: 'row g-3 mb-4' }, card('col-xl-4', ...box('Spending by Rule (Needs / Wants / Savings)', 'bi-bar-chart', 'ruleChart')), card('col-xl-4', ...box('Day-of-Week Spending', 'bi-calendar-week', 'dayOfWeekChart')), card('col-xl-4', ...box('Budget Utilization', 'bi-piggy-bank', 'budgetChart'))),
        h('div', { class: 'row g-3 mb-4' }, card('col-xl-4', ...box('Investment Allocation', 'bi-wallet2', 'investmentAllocationChart')),
            card('col-xl-8', ...box('Investment Growth Projection (5 / 10 / 20 yr, vs. 4% Rule Target)', 'bi-graph-up-arrow', 'investmentProjectionChart', h('div', { class: 'small text-muted mt-2' }, 'Assumes a flat 7% annual return compounded monthly on current holdings plus recent average monthly contribution — this app has no market-valuation data source, so this is a projection, not a tracked return.')))),
        h('div', { class: 'row g-3 mb-4' }, card('col-xl-4', h('div', { class: 'card-header' }, h('i', { class: 'bi bi-heart-pulse' }), ' Financial Health Breakdown'), healthBox),
            card('col-xl-8', h('div', { class: 'card-header' }, h('i', { class: 'bi bi-stars' }), ' AI Insights', h('span', { class: 'badge bg-info ms-2' }, 'Rule-based, built-in statistics')), insightBox)),
        h('div', { class: 'row g-3 mb-4' }, card('col-xl-6', h('div', { class: 'card-header' }, h('i', { class: 'bi bi-exclamation-triangle' }), ' Anomalies'), anomalyBox), card('col-xl-6', h('div', { class: 'card-header' }, h('i', { class: 'bi bi-lightbulb' }), ' Recommendations'), recBox)),
        outlookBox,
        h('div', { class: 'row g-3 mb-4 mt-1' }, h('div', { class: 'col-xl-8' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-table' }), ' Transactions'), h('div', { class: 'card-body' }, tableBox))),
            h('div', { class: 'col-xl-4' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-clock-history' }), ' Recent Activity'), recent))), foot));
    setTimeout(async () => { await refresh(); schedule(); }, 0);
}
