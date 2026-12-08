// Monthly Report: port of backend/reports/monthly_report.blade.php + ReportController::Monthly_report.
// Reads: month summaries (cached) + categories + one saved budget. No per-entry rows (income is listed per category, as in the PHP tables).
import { h, spinner, dateRangeFilter, chart } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, savedBudget, frame, stat, changeSpan, chartBox, printBtn, goTo, contextCard, aiPanel } from './reports-a-kit.js';

const { nf } = L;
let live = [];

export async function render(el, ctx) {
    el.append(spinner());
    live.forEach((c) => c.destroy()); live = [];
    const { M, params, settings } = ctx, b = await loadBase(ctx), { mode, today, cs, csToday, cats, names } = b;
    const [cmS, cmE] = M.currentMonth(mode);
    const start = M.isDate(params.start_date) && M.isDate(params.end_date) ? params.start_date : cmS, end = M.isDate(params.start_date) && M.isDate(params.end_date) ? params.end_date : cmE;
    const r = L.monthlyReport(cs, cats, mode, start, end), a = r.analysis;
    const ai = L.aiInsights({ csAll: cs, csToday, cats, mode, start, end, today, savedLines: await savedBudget(ctx, end) });
    const pc = L.periodContext({ csToday, cats, mode, start, end, today });
    const nm = (id) => names[id] ?? 'Unknown';
    const needs = r.periodIncome * 0.5, wants = r.periodIncome * 0.3, savings = r.periodIncome * 0.2;

    const catTable = (title, rows, label, totalLabel) => h('div', { class: 'col-md-3' }, h('h4', null, title),
        h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered' }, h('thead', null, h('tr', null, h('th', null, label), h('th', null, 'Amount'))),
            h('tbody', null, rows.map(([id, v]) => h('tr', null, h('td', null, nm(id)), h('td', { class: 'bg-info' }, nf(v)))), h('tr', { class: 'bg-success' }, h('td', { colspan: 3 }, `${totalLabel}: ${nf(L.sum(rows.map((x) => x[1])))}`))))));
    const top = (pair, cls) => (pair ? [nm(pair[0]), h('div', { class: `small ${cls}` }, nf(pair[1]))] : h('span', { class: 'text-muted' }, 'N/A'));
    const card = (label, body, extra = '') => h('div', { class: 'col-md-3 col-6 mb-2' }, h('div', { class: `card text-center h-100 ${extra}` }, h('div', { class: 'card-body p-2' }, h('div', { class: 'text-muted small' }, label), h('div', { class: 'fw-bold' }, body))));
    const dow = h('canvas', { role: 'img', 'aria-label': 'Spending by day of week' }), yoy = h('canvas', { role: 'img', 'aria-label': 'This period against the same period last year' });

    el.replaceChildren(h('div', { class: 'container' }, frame('monthly-report',
        dateRangeFilter({ from: start, to: end, mode, today, min: b.first, onApply: goTo(ctx, 'monthly-report'), actions: [printBtn()] }),
        h('div', { id: 'printable', class: 'row justify-content-center' },
            h('div', { class: 'col-md-12 text-center' }, h('h2', null, 'Monthly Report'), h('h3', null, `${start} - ${end}`)),
            h('div', { class: 'col-12 text-start' }, contextCard(pc, settings)),
            h('div', { class: 'row justify-content-center pt-2 pb-2' },
                stat('Savings Rate', `${nf(a.savingsRate, 1)}%`), stat(`Income vs Previous ${a.periodDays} Days`, changeSpan(a.incomeChange, true)), stat(`Expense vs Previous ${a.periodDays} Days`, changeSpan(a.expenseChange, false)),
                card('Top Expense Category', top(a.topExpenseCategory, 'text-danger')), card('Top Income Category', top(a.topIncomeCategory, 'text-success')),
                h('div', { class: 'col-md-3 col-6 mb-2' }, h('div', { class: 'card text-center h-100 border-success' }, h('div', { class: 'card-body p-2' }, h('div', { class: 'text-muted small' }, h('i', { class: 'bi bi-piggy-bank' }), ' Top Saving Category'),
                    h('div', { class: 'fw-bold' }, a.topSavingCategory ? [nm(a.topSavingCategory), h('div', { class: 'small text-success' }, `-${nf(a.topSavingAmount)} vs. previous period`)] : h('span', { class: 'text-muted' }, 'No category decreased this period'))))),
                card('Same Period Last Year', h('span', { class: 'small' }, `Income: ${nf(a.lastYearPeriodIncome)}`, h('br'), `Expense: ${nf(a.lastYearPeriodExpense)}`))),
            h('div', { class: 'row justify-content-center pt-2 pb-2' },
                h('div', { class: 'col-md-8' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-bar-chart-line' }), ' Daily Spending Pattern (by Day of Week)'), h('div', { class: 'card-body' }, chartBox(dow, 220)))),
                h('div', { class: 'col-md-4' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-arrow-left-right' }), ' vs. Same Period Last Year'), h('div', { class: 'card-body' }, chartBox(yoy, 220))))),
            h('div', { class: 'row justify-content-center pt-4' },
                h('div', { class: 'col-md-6' }, h('h4', null, `${start} - ${end} (Selected Period)`), h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered' },
                    h('thead', null, h('tr', null, ['', '', 'Needs', 'Wants', 'Savings'].map((x) => h('th', null, x)))),
                    h('tbody', null, h('tr', null, h('th', null, 'Total Income'), h('td', null, nf(r.periodIncome)), h('td', null, nf(needs)), h('td', null, nf(wants)), h('td', null, nf(savings))),
                        h('tr', null, h('th', null, 'Total Expense'), h('td', null, nf(r.periodExpense)), h('td', null, nf(r.needs)), h('td', null, nf(r.wants)), h('td', null, nf(r.savings))),
                        h('tr', { class: 'bg-success' }, h('th', null, 'Net Income'), h('td', null, nf(r.periodIncome - r.periodExpense)), h('td', null, nf(needs - r.needs)), h('td', null, nf(wants - r.wants)), h('td', null, nf(savings - r.savings)))))) ),
                h('div', { class: 'col-md-6' }, h('h4', null, `${r.currentYear} Year-to-Date`), h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered' },
                    h('thead', null, h('tr', null, h('th', null, 'Total Income'), h('th', null, 'Total Expense'))),
                    h('tbody', null, h('tr', null, h('td', null, nf(L.sum(r.yearIncomeBy.map((x) => x[1])))), h('td', null, nf(L.sum(r.yearExpenseBy.map((x) => x[1]))))),
                        h('tr', { class: 'bg-success' }, h('td', { colspan: 2 }, `Net Income: ${nf(L.sum(r.yearIncomeBy.map((x) => x[1])) - L.sum(r.yearExpenseBy.map((x) => x[1])))}`)))))) ),
            h('div', { class: 'row justify-content-center mt-5' }, catTable('Income by Category (Selected Period)', r.incomeBy, 'Category', 'Total Income'), catTable('Expense by Category (Selected Period)', r.expenseBy, 'Category', 'Total Expense'),
                catTable(`${r.currentYear} Income by Category (Year)`, r.yearIncomeBy, 'Name', 'Total Income'), catTable(`${r.currentYear} Expense by Category (Year)`, r.yearExpenseBy, 'Name', 'Total Expense'))),
        aiPanel(ai, { title: 'AI Monthly Insights', icon: 'bi-lightbulb', headerClass: 'bg-warning text-dark', page: 'monthly-report', cats, ctx }))));

    live.push(await chart(dow, { type: 'bar', data: { labels: a.dayOfWeekLabels, datasets: [{ label: 'Expense', data: a.dayOfWeekData, backgroundColor: '#f5576c' }] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true } } } }));
    live.push(await chart(yoy, { type: 'bar', data: { labels: ['Income', 'Expense'], datasets: [{ label: `${start} – ${end}`, data: [r.periodIncome, r.periodExpense], backgroundColor: '#667eea' },
        { label: 'Same period last year', data: [a.lastYearPeriodIncome, a.lastYearPeriodExpense], backgroundColor: '#4facfe' }] }, options: { plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true } } } }));
}
