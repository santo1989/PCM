// Interactive Dashboard: port of reports/interactive_dashboard.blade.php and the ReportController::interactiveDashboard* endpoints +
// AnalyticsController::budgetAlerts, computed in the browser from the month summaries (interactive-dashboard-logic.js).
// Reads: month summaries, the 30 newest entries, and (for "Savings vs Withdrawals" and "Running Balance") the cash/transfer/account rows once per session.
// Not ported: the 30-second polling of the Laravel page (it would re-read the summaries each time); the Refresh button re-reads them.
import { h, spinner, reportNav, dateRangeFilter, chart, alertBox } from '../ui.js';
import * as D from './reportsb-data.js';
import { contextCard, outlookCard, readFooter, fmt, fmt2 } from './reportsb-ui.js';
import { summary, monthlyTrend, categoryBreakdown, budgetAlerts, handRows, savingsLoans, runningBalance, insightCards, whatIf } from './interactive-dashboard-logic.js';
import { aiInsights } from '../engine/analysis.js';
import { budgetMonths } from './financial-analysis-logic.js';

const PALETTE = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc949', '#af7aa1', '#ff9da7', '#9c755f', '#bab0ac'];
let live = [], recentMemo = null;

export async function render(el, ctx) {
    live.forEach((c) => c.destroy()); live = [];
    el.append(spinner());
    D.fresh(); recentMemo = null;
    const { db, M, params, toast, settings } = ctx, mode = settings.periodMode, today = M.today();
    const defFrom = M.currentMonth(mode)[0], defTo = today;
    const range = { from: M.isDate(params.start_date) ? params.start_date : defFrom, to: M.isDate(params.end_date) ? params.end_date : defTo };
    const d = await D.base();
    const mount = async (from, to) => {
        live.forEach((c) => c.destroy()); live = [];
        history.replaceState(null, '', `#/interactive-dashboard?start_date=${from}&end_date=${to}`);
        const body = h('div', null, spinner());
        const refreshBtn = h('button', { type: 'button', id: 'refreshBtn', class: 'btn btn-outline-secondary flex-fill flex-md-grow-0', onclick: async () => { D.fresh(); recentMemo = null; await mount(from, to); } }, h('i', { class: 'bi bi-arrow-clockwise' }), ' Refresh');
        const printBtn = h('button', { type: 'button', class: 'btn btn-outline-secondary flex-fill flex-md-grow-0', onclick: () => window.print() }, h('i', { class: 'bi bi-printer' }), ' Print');
        const filter = dateRangeFilter({ from, to, mode, today, min: d.first, note: 'Changing a date refreshes the dashboard instantly; Apply also saves the range in the address bar.', actions: [refreshBtn, printBtn],
            onApply: (r) => mount(r ? r.from : defFrom, r ? r.to : defTo) });
        el.replaceChildren(h('div', { class: 'container mt-4', dataset: { exportRegion: '' } }, reportNav('interactive-dashboard'), h('h3', null, 'Interactive Financial Dashboard'), filter, body));
        try { await fill(body, from, to); } catch (e) { console.error(e); body.replaceChildren(alertBox(e.message || 'Could not load the dashboard.')); }
    };

    async function fill(body, from, to) {
        const dd = await D.withBudgets(await D.withInvestments(await D.base()), budgetMonths(await D.base(), { year: M.monthOf(to, mode).y, month: M.monthOf(to, mode).m }));
        const s = summary(dd, from, to), trend = monthlyTrend(dd), cb = categoryBreakdown(dd, from, to), top = categoryBreakdown(dd, from, to, 8), alerts = budgetAlerts(dd, to), ai = aiInsights(dd, from, to);
        if (!recentMemo) { recentMemo = db.list('entry', { limit: 30 }).then((r) => { D.reads.other += r.length; return r; }); }
        const names = Object.fromEntries(dd.cats.map((c) => [String(c.id), c.name])), recent = (await recentMemo).map((r) => ({ ...r, category: names[String(r.categoryId)] ?? null, types: r.type }));

        const cardCol = (cls, title, value) => h('div', { class: cls }, h('div', { class: 'card p-2' }, h('div', { class: 'card-body' }, h('h6', null, title), h('h5', null, fmt(value)))));
        const canvas = (id, hgt) => h('div', { style: `position: relative; height: ${hgt}px` }, h('canvas', { id }));
        const cash = h('table', { class: 'table table-sm table-striped', id: 'cashBalancesTable' }, h('tr', null, h('th', null, 'Account'), h('th', null, 'Balance')), Object.entries(s.cashBalances).map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, fmt(v)))));
        const recentBox = h('div', { id: 'recentTransactions', style: 'max-height:300px; overflow:auto;' });
        const showRecent = (cat) => {
            const rows = cat ? recent.filter((r) => r.category === cat) : recent;
            recentBox.replaceChildren(...[cat ? h('div', { class: 'small mb-2' }, 'Filtered to ', h('strong', null, cat), ' — ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); showRecent(); } }, 'clear')) : null,
                rows.length ? rows.map((r) => h('div', { class: 'p-2 border-bottom' }, h('div', null, h('strong', null, r.name), ' ', h('small', { class: 'text-muted' }, `(${r.category || r.types})`)), h('div', null, `${r.date} - ${fmt(r.amount)}`)))
                    : h('div', { class: 'text-muted small' }, 'No transactions in this category recently.')].flat().filter(Boolean));
        };
        showRecent();
        const sel = h('select', { id: 'whatIfCategory', class: 'form-select' }, cb.map((i) => h('option', { value: i.category, dataset: { total: i.total } }, i.category)));
        const rangeIn = h('input', { type: 'range', class: 'form-range', id: 'whatIfReduce', min: '0', max: '100', value: '20', step: '5' }), rl = h('span', { id: 'whatIfReduceLabel' }, '20%'), res = h('div', { class: 'fs-5 fw-bold text-success', id: 'whatIfResult' }, '—');
        const calc = () => { rl.textContent = `${rangeIn.value}%`; const o = sel.options[sel.selectedIndex]; res.textContent = o ? fmt2(whatIf(o.dataset.total, rangeIn.value)) : '—'; };
        sel.addEventListener('change', calc); rangeIn.addEventListener('input', calc); calc();
        const savBox = h('div', null, h('div', { class: 'text-muted small' }, 'Loading…')), runBox = h('div', { style: 'height:220px; overflow:auto;' }, h('div', { class: 'text-muted small' }, 'Loading…'));
        const sev = (x) => (x === 'critical' ? 'danger' : x === 'high' ? 'warning' : 'info');
        const aiBody = ai.summary.map((i) => h('div', { class: `alert alert-${i.type} py-2 mb-2` }, i.message));
        if (ai.anomalies.length) aiBody.push(h('h6', null, '⚠️ Anomalies'), h('ul', null, ai.anomalies.map((a) => h('li', null, `${a.category}: ${Number(a.current).toFixed(2)} `, h('span', { class: `badge bg-${sev(a.severity)}` }, a.severity)))));
        if (ai.recommendations.length) aiBody.push(h('h6', null, '💡 Recommendations'), h('ul', null, ai.recommendations.map((r) => h('li', null, r.message))));
        const ft = readFooter(D.readText()), contextBox = h('div', { id: 'analyticsContext' }), outlook = outlookCard(ai.outlook, { cats: dd.cats, db, toast });
        D.contextFor(from, to).then((c) => contextBox.replaceChildren(contextCard(c, settings))).catch(() => {});

        body.replaceChildren(
            h('div', { id: 'budgetAlerts' }, alerts.length ? h('div', { class: 'alert alert-danger' }, h('i', { class: 'bi bi-exclamation-triangle-fill' }), ' ', h('strong', null, 'Budget exceeded this month:'), ` ${alerts.map((r) => `${r.category_name} (${r.utilization_percent.toFixed(0)}%)`).join(', ')}`) : null),
            contextBox,
            h('div', { class: 'row mb-3', id: 'insightCards' }, insightCards(s, trend).map(([t, v]) => h('div', { class: 'col-md-3 col-6 mb-2' }, h('div', { class: 'card text-center h-100' }, h('div', { class: 'card-body p-2' }, h('div', { class: 'text-muted small' }, t), h('div', { class: 'fw-bold' }, v)))))),
            h('div', { class: 'row', id: 'summaryCards' }, cardCol('col-md-2', 'Total Income (Selected Range)', s.totalIncome), cardCol('col-md-2', 'Total Expense (Selected Range)', s.totalExpense), cardCol('col-md-2', 'Net (Selected Range)', s.net)),
            h('div', { class: 'row mt-4' }, h('div', { class: 'col-md-8' }, canvas('trendChart', 280)), h('div', { class: 'col-md-4' }, canvas('categoryChart', 240), h('div', { class: 'small text-muted text-center' }, 'Click a slice to filter Recent Transactions below'), h('h5', { class: 'mt-3' }, 'Cash Balances'), cash)),
            h('div', { class: 'row mt-4' }, h('div', { class: 'col-md-12' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-question-diamond' }), ' What-If Scenario Builder'),
                h('div', { class: 'card-body' }, h('div', { class: 'row g-3 align-items-end' }, h('div', { class: 'col-md-4' }, h('label', { class: 'form-label small', for: 'whatIfCategory' }, 'Category'), sel),
                    h('div', { class: 'col-md-4' }, h('label', { class: 'form-label small', for: 'whatIfReduce' }, 'Reduce spending by: ', rl), rangeIn), h('div', { class: 'col-md-4 text-center' }, h('div', { class: 'small text-muted' }, 'Estimated Annual Saving'), res)))))),
            h('div', { class: 'row mt-4' }, h('div', { class: 'col-md-4' }, h('h5', null, 'Savings vs Withdrawals'), h('div', { style: 'position: relative; height: 200px' }, h('canvas', { id: 'savingsChart' })), savBox),
                h('div', { class: 'col-md-4' }, h('h5', null, 'Top Expense Categories'), canvas('topCategoriesChart', 220)), h('div', { class: 'col-md-4' }, h('h5', null, 'Recent Transactions'), recentBox)),
            h('div', { class: 'row mt-4' }, h('div', { class: 'col-md-12' }, h('h5', null, 'Running Balance (HandCash)'), runBox)),
            h('div', { id: 'aiInsightsPanel', class: 'card mt-4 border-info' }, h('div', { class: 'card-header bg-info text-white d-flex justify-content-between' }, h('span', null, h('i', { class: 'bi bi-robot' }), ' AI Insights'), h('span', { class: 'badge bg-light text-dark' }, new Date().toLocaleTimeString())),
                h('div', { class: 'card-body', id: 'aiContent' }, aiBody.length ? aiBody : h('p', { class: 'text-muted small' }, 'No notable insights for this period yet.'))),
            outlook, ft);

        setTimeout(async () => {
            const draw = async (id, cfg) => { const c = body.querySelector(`#${id}`); if (c) try { live.push(await chart(c, cfg)); } catch (e) { console.warn('Chart not drawn', e); } };
            draw('trendChart', { type: 'line', data: { labels: trend.months, datasets: [{ label: 'Income', data: trend.income, borderColor: 'green', fill: false }, { label: 'Expense', data: trend.expense, borderColor: 'red', fill: false }] }, options: { interaction: { mode: 'index', intersect: false } } });
            draw('categoryChart', { type: 'pie', data: { labels: cb.map((i) => i.category), datasets: [{ data: cb.map((i) => i.total), backgroundColor: cb.map((_, i) => PALETTE[i % 10]) }] }, options: { onClick: (_e, els) => { if (els.length) showRecent(cb[els[0].index].category); } } });
            draw('topCategoriesChart', { type: 'bar', data: { labels: top.map((i) => i.category), datasets: [{ label: 'Amount', data: top.map((i) => i.total), backgroundColor: '#4e79a7' }] } });
            const loadHand = async () => {
                try {
                    const rows = handRows(await D.handRows()), sl = savingsLoans(rows), rb = runningBalance(rows);
                    draw('savingsChart', { type: 'doughnut', data: { labels: ['Savings', 'Withdrawals'], datasets: [{ data: [sl.savings_total || 0, sl.withdrawals_total || 0], backgroundColor: ['#4caf50', '#f44336'] }] } });
                    savBox.replaceChildren();
                    runBox.replaceChildren(h('table', { class: 'table table-sm table-striped', id: 'runningBalanceTable' }, h('tr', null, ['Date', 'Name', 'Rules', 'Type', 'Amount', 'Balance'].map((t) => h('th', null, t))),
                        rb.map((r) => h('tr', null, h('td', null, r.date), h('td', null, r.name), h('td', null, r.rules), h('td', null, r.types), h('td', null, fmt(r.amount)), h('td', null, fmt(r.balance))))));
                    ft.replaceWith(readFooter(D.readText()));
                } catch (e) { savBox.replaceChildren(h('div', { class: 'text-danger small' }, e.message)); }
            };
            if (D.handLoaded()) await loadHand();
            else {
                const btn = h('button', { type: 'button', class: 'btn btn-sm btn-outline-primary', onclick: async (e) => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'Loading…'; await loadHand(); } }, 'Load savings and running balance');
                savBox.replaceChildren(h('div', { class: 'small text-muted mb-2' }, 'Needs your cash, transfer and account entries (a couple of thousand reads, once per session).'), btn);
                runBox.replaceChildren(h('div', { class: 'text-muted small' }, 'Press "Load savings and running balance" next to the savings chart.'));
            }
        }, 0);
    }
    await mount(range.from, range.to);
}
