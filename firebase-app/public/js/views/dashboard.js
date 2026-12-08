// Dashboard: port of resources/views/backend/home.blade.php (data of its AppServiceProvider composer), from month summaries only.
// Same cards, KPI row, Financial Health, budget progress, the three tabs (yearly month table with detail modals, month/year net
// income, category-wise tables) and two charts. Widgets whose data is not in Firebase yet are placeholders (see placeholderCard).
//   Needs from the data stage: recurring (upcoming list), insights (InsightEngine), the first record date (date filter min),
//   per-entry 50/30/20 rule totals (here: the category's rule applied to category totals), venture bills in the bell.
import { h, spinner, pageHeader, reportNav, dateRangeFilter, statCard, budgetProgress, openModal, chart, CHART_COLORS } from '../ui.js';
import * as Rec from '../data/recurring.js';
import { insightsFor, previousPeriod, upcoming } from './dashboard-logic.js';
import { yearRange, budgetRows, monthRow, topShare, savingsRate } from '../shell/calc.js';

const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthName = (m) => new Date(Date.UTC(2000, m - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
const TIPS = ['Pay yourself first: move your savings before you spend.', 'Track every small expense; they add up faster than big ones.', 'Keep 3 to 6 months of needs in an emergency fund.',
    'Review your subscriptions every month and cancel what you do not use.', 'Wait 24 hours before any non-essential purchase.', 'Spend less than you earn, and save the difference.', 'A small budget you keep beats a perfect budget you drop.'];
let live = []; // chart instances of the page on screen, destroyed on the next render

export async function render(el, { db, M, params, settings, navigate }) {
    el.append(spinner());
    live.forEach((c) => c.destroy()); live = [];
    const mode = settings.periodMode, today = M.today();
    const start = M.isDate(params.start_date) ? params.start_date : M.currentMonth(mode)[0];
    const end = M.isDate(params.end_date) ? params.end_date : today;
    const month = M.monthOf(end, mode), [mf, mt] = M.monthRange(month.y, month.m, mode), [yf, yt] = yearRange(month.y, mode);
    // One query for every calendar month the year touches, then the 12 month totals come from memory.
    await db.months(M.calendarMonths(yf, yt));
    const [cats, bud, bal, ...byMonth] = await Promise.all([db.categories(), db.budget(month), db.balances(), ...Array.from({ length: 12 }, (_, i) => db.totals(...M.monthRange(month.y, i + 1, mode)))]);
    const yearT = await db.totals(yf, yt), t = byMonth[month.m - 1];
    const name = Object.fromEntries(cats.map((c) => [String(c.id), c.name]));
    // "Upcoming recurring" and "This Month's Insights": a failure here must not break the dashboard.
    const prev = previousPeriod(mf, mt);
    const [rules, prevT] = await Promise.all([Rec.rules().catch(() => []), db.totals(prev.from, prev.to).catch(() => ({ expense: 0 }))]);
    const insights = insightsFor({ income: t.income, expense: t.expense, expenseBy: t.expenseBy, prevExpense: prevT.expense, days: prev.days, names: name });
    const next = upcoming(rules, 5);
    const upcomingCard = h('div', { class: 'card h-100' }, h('div', { class: 'card-header d-flex align-items-center justify-content-between' }, h('span', null, h('i', { class: 'bi bi-arrow-repeat me-1', 'aria-hidden': 'true' }), ' Upcoming recurring'), h('a', { href: '#/recurring', class: 'small fw-normal' }, 'Manage')),
        h('div', { class: 'list-group list-group-flush' }, next.length ? next.map((r) => { const tr = r.kind === 'transfer', inc = !tr && cats.find((c) => String(c.id) === String(r.categoryId))?.type === 'INCOME';
            return h('div', { class: 'list-group-item d-flex align-items-center gap-3 bg-transparent' },
                h('div', { class: 'text-center lh-1', style: 'min-width:42px' }, h('div', { class: 'small text-muted text-uppercase' }, new Date(`${r.nextRunOn}T00:00:00Z`).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })), h('div', { class: 'fw-bold fs-5' }, r.nextRunOn.slice(8))),
                h('div', { class: 'flex-grow-1 text-truncate' }, h('div', { class: 'fw-semibold text-truncate' }, r.name), h('div', { class: 'small text-muted text-truncate' }, tr ? `${M.ACCOUNTS[r.fromAccount] ?? r.fromAccount} → ${M.ACCOUNTS[r.toAccount] ?? r.toAccount}` : (name[r.categoryId] || `Category ${r.categoryId}`))),
                h('div', { class: `fw-semibold text-nowrap ${tr ? '' : inc ? 'text-success' : 'text-danger'}` }, `${tr ? '' : inc ? '+' : '−'}${Math.round(r.amount).toLocaleString('en-US')}`)); })
            : h('div', { class: 'list-group-item text-center text-muted small py-4 bg-transparent' }, 'Nothing scheduled.', h('div', { class: 'mt-2' }, h('a', { href: '#/recurring', class: 'btn btn-sm btn-outline-primary' }, 'Add a recurring entry')))));
    const ICONS = { success: 'bi-check-circle-fill', warning: 'bi-exclamation-triangle-fill', danger: 'bi-exclamation-octagon-fill', info: 'bi-info-circle-fill' };
    const insightsPanel = h('div', { class: 'insights-panel' }, h('h6', { class: 'text-muted text-uppercase small fw-bold mb-2' }, h('i', { class: 'bi bi-lightbulb me-1', 'aria-hidden': 'true' }), "This Month's Insights"),
        h('div', { class: 'row g-2' }, insights.map((i) => h('div', { class: 'col-md-6' }, h('div', { class: `alert alert-${i.type} insight-card insight-${i.type} mb-0 d-flex align-items-start py-2` }, h('i', { class: `bi ${ICONS[i.type]} me-2 mt-1`, 'aria-hidden': 'true' }), h('div', { class: 'small' }, i.message))))));
    const nameOf = (id) => name[id] || `Category ${id}`;
    const cash = M.LIQUID.reduce((s, k) => s + (bal[k] || 0), 0);
    const rows = byMonth.map((x) => monthRow(x, cats)), who = db.auth.currentUser;
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    const mr = monthRow(t, cats), net = t.income - t.expense;
    const budRows = budgetRows(bud.lines, t.expenseBy, cats);
    const list = (by) => Object.entries(by).sort((a, b) => b[1] - a[1]);
    const catTable = (title, by, total, label) => h('div', { class: 'col-md-6 col-xl-3' }, h('h4', null, title),
        h('table', { class: 'table table-bordered' }, h('thead', null, h('tr', null, h('th', null, label), h('th', null, 'Amount'))),
            h('tbody', null, list(by).map(([id, v]) => h('tr', null, h('td', null, nameOf(id)), h('td', { class: 'bg-info' }, fmt(v)))),
                h('tr', { class: 'bg-success' }, h('td', { colspan: 2 }, `Total: ${fmt(total)}`)))));

    const detail = (m, type) => {
        const x = byMonth[m - 1], income = type === 'income', by = income ? x.incomeBy : x.expenseBy, total = income ? x.income : x.expense;
        openModal({ title: `${income ? 'Income' : 'Expense'} Details for ${monthName(m)} ${month.y}`, tone: income ? 'primary' : 'warning', body: h('div', { class: 'table-responsive' }, h('table', { class: 'table table-hover table-striped' },
            h('thead', { class: 'table-light' }, h('tr', null, h('th', null, 'Category'), h('th', { class: 'text-end' }, income ? 'Total Income' : 'Total Expense'))),
            h('tbody', null, list(by).map(([id, v]) => h('tr', null, h('td', null, nameOf(id)), h('td', { class: `text-end fw-semibold ${income ? 'text-success' : 'text-danger'}` }, fmt(v))))),
            h('tfoot', { class: income ? 'table-primary' : 'table-warning' }, h('tr', null, h('td', { class: 'fw-bold' }, 'Total'), h('td', { class: 'text-end fw-bold' }, fmt(total)))))) });
    };
    const link = (m, type, v) => (v > 0 ? h('button', { type: 'button', class: 'btn btn-link p-0 text-decoration-none text-primary', onclick: () => detail(m, type) }, fmt(v)) : fmt(v));

    const monthRows = rows.flatMap((r, i) => [
        h('tr', null, h('td', { rowspan: 2 }, monthName(i + 1)), h('td', null, link(i + 1, 'income', r.income)), h('td', { rowspan: 2, class: 'bg-info' }, fmt(r.income - r.expense)),
            h('td', null, fmt(r.needs)), h('td', { rowspan: 2, class: 'bg-info' }, fmt(r.needs - r.spentNeeds)), h('td', null, fmt(r.wants)), h('td', { rowspan: 2, class: 'bg-info' }, fmt(r.wants - r.spentWants)),
            h('td', null, fmt(r.savings)), h('td', { rowspan: 2, class: 'bg-info' }, fmt(r.savings - r.spentSavings))),
        h('tr', null, h('td', { class: 'bg-danger' }, link(i + 1, 'expense', r.expense)), h('td', null, fmt(r.spentNeeds)), h('td', null, fmt(r.spentWants)), h('td', null, fmt(r.spentSavings)))]);
    const totalRows = [
        h('tr', { class: 'bg-success' }, h('th', { rowspan: 2 }, 'Total'), h('td', null, fmt(sum('income'))), h('td', { rowspan: 2 }, fmt(sum('income') - sum('expense'))), h('td', null, fmt(sum('needs'))),
            h('td', { rowspan: 2 }, fmt(sum('needs') - sum('spentNeeds'))), h('td', null, fmt(sum('wants'))), h('td', { rowspan: 2 }, fmt(sum('wants') - sum('spentWants'))), h('td', null, fmt(sum('savings'))), h('td', { rowspan: 2 }, fmt(sum('savings') - sum('spentSavings')))),
        h('tr', { class: 'bg-danger' }, h('td', null, fmt(sum('expense'))), h('td', null, fmt(sum('spentNeeds'))), h('td', null, fmt(sum('spentWants'))), h('td', null, fmt(sum('spentSavings'))))];

    const pane = (id, active, ...kids) => h('div', { class: `tab-pane fade ${active ? 'show active' : ''}`, id, role: 'tabpanel' }, h('div', { class: 'row justify-content-center pt-4 g-3' }, kids));
    const tab = (id, label, active) => h('li', { class: 'nav-item', role: 'presentation' }, h('button', { type: 'button', class: `nav-link ${active ? 'active' : ''}`, 'data-bs-toggle': 'tab', 'data-bs-target': `#${id}`, role: 'tab', 'aria-controls': id, 'aria-selected': active ? 'true' : 'false' }, label));
    const mName = monthName(month.m), canvasBar = h('canvas', { role: 'img', 'aria-label': `Income and expense by month, ${month.y}` }), canvasPie = h('canvas', { role: 'img', 'aria-label': `${mName} spending by category` });
    const refresh = h('button', { type: 'button', class: 'btn btn-outline-secondary', onclick: () => dispatchEvent(new HashChangeEvent('hashchange')) }, h('i', { class: 'bi bi-arrow-clockwise', 'aria-hidden': 'true' }), ' Refresh');
    const tip = TIPS[Math.floor(Date.now() / 86400000) % TIPS.length];
    const top = topShare(t.expenseBy, cats, t.expense);
    const go = (r) => navigate(r ? `#/dashboard?start_date=${r.from}&end_date=${r.to}` : '#/dashboard');

    el.replaceChildren(h('div', { class: 'container-fluid px-0', dataset: { exportRegion: '' } },
        pageHeader(`Welcome back${who ? `, ${who.displayName || (who.email || '').split('@')[0]}` : ''}`, `Here's how ${mName} ${month.y} is looking so far.${mode === 'official' ? ` (${day(mf)} – ${day(mt)})` : ''}`),
        reportNav('dashboard'),
        dateRangeFilter({ from: start, to: end, mode, today, onApply: go,
            actions: [h('button', { type: 'button', class: 'btn btn-outline-secondary', onclick: () => print() }, h('i', { class: 'bi bi-printer', 'aria-hidden': 'true' }), ' Print / PDF'), refresh],
            note: `"Yearly Monthly Data" below shows the full year the End Date falls in (${month.y}); the "Monthly Income & Expense" and "Category ways Monthly" tabs use the End Date's month (${mName}).` }),
        h('div', { class: 'row g-3 mb-4' }, statCard('This Month Income', fmt(t.income), 'bi-cash-coin', 1), statCard('This Month Expense', fmt(t.expense), 'bi-cart-fill', 2),
            statCard('Net This Month', fmt(net), 'bi-graph-up-arrow', 3), statCard('Savings Rate', `${savingsRate(t.income, t.expense).toFixed(1)}%`, 'bi-piggy-bank-fill', 4)),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-heart-pulse' }), ' Financial Health'),
            h('div', { class: 'card-body' }, h('div', { class: 'row g-3' },
                h('div', { class: 'col-md-3 text-center border-end' }, h('div', { class: 'small text-muted' }, 'Current Cash Balance'), h('div', { class: 'fs-3 fw-bold' }, fmt(cash))),
                h('div', { class: 'col-md-5 border-end' }, h('div', { class: 'small text-muted mb-2' }, 'Top 3 Spending Categories'),
                    top.length ? top.map((c) => h('div', { class: 'd-flex justify-content-between align-items-center mb-1' }, h('span', { class: 'small' }, c.name),
                        h('span', { class: 'small fw-bold' }, fmt(c.amount), ' ', h('span', { class: 'text-muted' }, `(${c.percent.toFixed(0)}%)`)))) : h('div', { class: 'text-muted small' }, 'No expenses recorded yet this month.')),
                h('div', { class: 'col-md-4' }, h('div', { class: 'small text-muted mb-2' }, h('i', { class: 'bi bi-lightbulb' }), ' Tip of the Day'), h('div', { class: 'small fst-italic' }, tip))))),
        h('div', { class: 'row g-3 mb-4' },
            h('div', { class: 'col-lg-6' }, budgetProgress({ rows: budRows, limit: 5, monthLabel: `${mName} ${month.y}` })),
            h('div', { class: 'col-lg-6' }, upcomingCard)),
        h('div', { class: 'mb-4' }, insightsPanel),
        h('div', { class: 'row g-3 mb-4' },
            h('div', { class: 'col-lg-7' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, `Income vs Expense · ${month.y}`), h('div', { class: 'card-body' }, h('div', { class: 'chart-box' }, canvasBar)))),
            h('div', { class: 'col-lg-5' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, `${mName} spending by category`), h('div', { class: 'card-body' }, top.length ? h('div', { class: 'chart-box' }, canvasPie) : h('div', { class: 'text-muted small text-center py-4' }, 'No expenses recorded yet this month.'))))),
        h('ul', { class: 'nav nav-tabs', role: 'tablist' }, tab('tabYear', 'Yearly Monthly Data', true), tab('tabMonth', 'Monthly Income & Expense'), tab('tabCat', 'Category ways Monthly')),
        h('div', { class: 'tab-content' },
            pane('tabYear', true, h('div', { class: 'col-md-12' }, h('h2', { class: 'h4' }, h('strong', null, `${month.y}: Income & Expense With 50% Needs, 30% Wants, 20% Savings Rule`)),
                h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered table-hover text-center' },
                    h('thead', null, h('tr', null, ['', 'Income / Expense', 'Balance', 'Needs', 'Balance', 'Wants', 'Balance', 'Savings', 'Balance'].map((x) => h('th', null, x)))),
                    h('tbody', null, monthRows, totalRows))))),
            pane('tabMonth', false,
                h('div', { class: 'col-md-6' }, h('h4', null, `${mName} Net Income`), h('table', { class: 'table table-bordered' },
                    h('thead', null, h('tr', null, ['', '', 'Needs', 'Wants', 'Savings'].map((x) => h('th', null, x)))),
                    h('tbody', null,
                        h('tr', null, h('th', null, 'Total Income'), h('td', null, fmt(t.income)), h('td', null, fmt(mr.needs)), h('td', null, fmt(mr.wants)), h('td', null, fmt(mr.savings))),
                        h('tr', null, h('th', null, 'Total Expense'), h('td', null, fmt(t.expense)), h('td', null, fmt(mr.spentNeeds)), h('td', null, fmt(mr.spentWants)), h('td', null, fmt(mr.spentSavings))),
                        h('tr', { class: 'bg-success' }, h('th', null, 'Net Income'), h('td', null, fmt(net)), h('td', null, fmt(mr.needs - mr.spentNeeds)), h('td', null, fmt(mr.wants - mr.spentWants)), h('td', null, fmt(mr.savings - mr.spentSavings))))),
                    h('div', { class: 'small text-muted' }, 'Needs / Wants / Savings = income category 1 split 50/30/20, spending grouped by each category rule.')),
                h('div', { class: 'col-md-6' }, h('h4', null, `${month.y} Net Income`), h('table', { class: 'table table-bordered' },
                    h('thead', null, h('tr', null, h('th', null, 'Total Income'), h('th', null, 'Total Expense'))),
                    h('tbody', null, h('tr', null, h('td', null, fmt(yearT.income)), h('td', null, fmt(yearT.expense))),
                        h('tr', { class: 'bg-success' }, h('td', { colspan: 2 }, `Net Income: ${fmt(yearT.income - yearT.expense)}`)))))),
            pane('tabCat', false,
                catTable('Category ways Monthly Income', t.incomeBy, t.income, 'Name'), catTable('Category ways Monthly Expense', t.expenseBy, t.expense, 'Category'),
                catTable(`Category ways ${month.y} Total Income`, yearT.incomeBy, yearT.income, 'Name'), catTable(`Category ways ${month.y} Total Expense`, yearT.expenseBy, yearT.expense, 'Name')))));

    // Charts need the canvases on screen: the router attaches this element right after render() returns.
    setTimeout(async () => {
        try {
            live.push(await chart(canvasBar, { type: 'bar', data: { labels: byMonth.map((_, i) => monthName(i + 1).slice(0, 3)), datasets: [
                { label: 'Income', data: byMonth.map((x) => x.income), backgroundColor: CHART_COLORS.income }, { label: 'Expense', data: byMonth.map((x) => x.expense), backgroundColor: CHART_COLORS.expense }] }, options: { scales: { y: { beginAtZero: true } } } }));
            if (top.length) {
                const all = topShare(t.expenseBy, cats, t.expense, 8);
                live.push(await chart(canvasPie, { type: 'doughnut', data: { labels: all.map((c) => c.name), datasets: [{ data: all.map((c) => c.amount), backgroundColor: all.map((_, i) => CHART_COLORS.palette(i)) }] }, options: { plugins: { legend: { position: 'bottom' } } } }));
            }
        } catch (e) { console.warn('Charts not drawn', e); }
    }, 0);
}
