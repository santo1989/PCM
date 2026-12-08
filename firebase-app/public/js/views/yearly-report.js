// Yearly Report: port of backend/reports/yearly_report.blade.php + ReportController::Yearly_report / buildYearlyMonthlyData.
// Reads: the month summaries (db.monthDocs, one read per month, cached) + categories + the saved budget of one month. No per-entry rows.
import { h, spinner, dateRangeFilter, openModal, chart } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, savedBudget, frame, stat, changeSpan, chartBox, printBtn, goTo, contextCard, aiPanel, fmt0 } from './reports-a-kit.js';

const { nf } = L;
let live = [];

export async function render(el, ctx) {
    el.append(spinner());
    live.forEach((c) => c.destroy()); live = [];
    const { M, params, settings } = ctx, b = await loadBase(ctx), { mode, today, cs, csToday, cats } = b;
    let start = M.isDate(params.start_date) ? params.start_date : M.currentMonth(mode)[0], end = M.isDate(params.end_date) ? params.end_date : today;
    if (start > end) [start, end] = [end, start];
    const data = L.yearlyData(cs, cats, mode, start, end), a = L.yearlyAnalysis(data, cs, start, end);
    const ai = L.aiInsights({ csAll: cs, csToday, cats, mode, start, end, today, savedLines: await savedBudget(ctx, end) });
    const pc = L.periodContext({ csToday, cats, mode, start, end, today });
    const slope = ai.forecast.overall.forecast.slope ?? 0, trend = slope > 0 ? 'Upward' : slope < 0 ? 'Downward' : 'Stable', fc = ai.forecast.overall.forecast.forecast[0] ?? 0;

    const details = (d, type) => {
        const income = type === 'income', title = income ? 'Income' : 'Expense', key = `${type}ByCategory`, cls = income ? 'text-success' : 'text-danger';
        const tbl = (map, tot, sm) => h('div', { class: 'table-responsive mb-4' }, h('table', { class: `table ${sm ? 'table-sm ' : ''}table-hover table-striped` },
            h('thead', { class: 'table-light' }, h('tr', null, h('th', null, 'Category'), h('th', { class: 'text-end' }, sm ? title : `Total ${title}`))),
            h('tbody', null, Object.keys(map).length ? Object.entries(map).map(([n, v]) => h('tr', null, h('td', null, n), h('td', { class: `text-end fw-semibold ${cls}` }, nf(v)))) : h('tr', null, h('td', { colspan: 2, class: 'text-center text-muted' }, 'No records'))),
            h('tfoot', { class: income ? 'table-primary' : 'table-warning' }, h('tr', null, h('td', { class: 'fw-bold' }, 'Total'), h('td', { class: 'text-end fw-bold' }, nf(tot))))));
        openModal({ title: `${title} Details for ${d.label}`, tone: income ? 'primary' : 'warning', body: [
            h('h6', { class: 'fw-bold' }, `${d.label} — All Years (${Object.keys(d.years).join(', ')})`), tbl(d[key], d[type], false),
            Object.values(d.years).map((y) => [h('h6', { class: 'fw-bold' }, `${d.label} ${y.year} `, h('small', { class: 'text-muted fw-normal' }, `(${y.rangeStart} to ${y.rangeEnd})`)), tbl(y[key], y[type], true)])] });
    };
    const link = (d, type, v) => (v > 0 ? h('button', { type: 'button', class: 'btn btn-link p-0 text-decoration-none text-primary', onclick: () => details(d, type) }, nf(v)) : nf(v));
    const S = (k) => L.sum(data.map((d) => d[k]));
    const rows = data.flatMap((d) => [
        h('tr', null, h('td', { rowspan: 2 }, d.label), h('td', null, link(d, 'income', d.income)), h('td', { rowspan: 2, class: 'bg-info' }, nf(d.income - d.expense)),
            h('td', null, nf(d.needs)), h('td', { rowspan: 2, class: 'bg-info' }, nf(d.needs - d.thisMonthneeds)), h('td', null, nf(d.wants)), h('td', { rowspan: 2, class: 'bg-info' }, nf(d.wants - d.thisMonthwants)),
            h('td', null, nf(d.savings)), h('td', { rowspan: 2, class: 'bg-info' }, nf(d.savings - d.thisMonthsavings))),
        h('tr', null, h('td', { class: 'bg-danger' }, link(d, 'expense', d.expense)), h('td', null, nf(d.thisMonthneeds)), h('td', null, nf(d.thisMonthwants)), h('td', null, nf(d.thisMonthsavings)))]);
    rows.push(
        h('tr', { class: 'bg-success' }, h('th', { rowspan: 2 }, 'Total'), h('td', null, nf(S('income'))), h('td', { rowspan: 2 }, nf(S('income') - S('expense'))), h('td', null, nf(S('needs'))), h('td', { rowspan: 2 }, nf(S('needs') - S('thisMonthneeds'))),
            h('td', null, nf(S('wants'))), h('td', { rowspan: 2 }, nf(S('wants') - S('thisMonthwants'))), h('td', null, nf(S('savings'))), h('td', { rowspan: 2 }, nf(S('savings') - S('thisMonthsavings')))),
        h('tr', { class: 'bg-danger' }, h('td', null, nf(S('expense'))), h('td', null, nf(S('thisMonthneeds'))), h('td', null, nf(S('thisMonthwants'))), h('td', null, nf(S('thisMonthsavings')))));

    // What-if simulator: arithmetic on the totals above.
    const net = h('div', { class: `fw-bold fs-5 ${a.netTotal >= 0 ? 'text-success' : 'text-danger'}` }, nf(a.netTotal));
    const il = h('span', null, '0%'), el2 = h('span', null, '0%');
    const si = h('input', { type: 'range', class: 'form-range', min: '-50', max: '50', value: '0', step: '1', id: 'whatIfIncome' }), se = h('input', { type: 'range', class: 'form-range', min: '-50', max: '50', value: '0', step: '1', id: 'whatIfExpense' });
    const recalc = () => {
        const ip = parseInt(si.value, 10), ep = parseInt(se.value, 10);
        il.textContent = `${ip >= 0 ? '+' : ''}${ip}%`; el2.textContent = `${ep >= 0 ? '+' : ''}${ep}%`;
        const n = a.totalIncome * (1 + ip / 100) - a.totalExpense * (1 + ep / 100);
        net.textContent = n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); net.className = `fw-bold fs-5 ${n >= 0 ? 'text-success' : 'text-danger'}`;
    };
    si.addEventListener('input', recalc); se.addEventListener('input', recalc);

    const season = (label, v, kind) => h('div', { class: 'col-md-3 col-6 mb-2' }, h('div', { class: `alert alert-${kind} mb-0 text-center py-2` }, h('div', { class: 'small' }, label), h('strong', null, v ?? 'N/A')));
    const canvas = h('canvas', { role: 'img', 'aria-label': 'Income, expenses and net by month' });
    const sections = L.yearlyCategorySections(data), colspan = Math.max(...sections.map((s) => Object.keys(s.buckets).length), 1) + 2;
    const printBlock = h('div', { class: 'd-none d-print-block', style: 'page-break-before: always;' }, h('h4', { class: 'text-center' }, 'Category-wise Income / Expense Breakdown'),
        h('table', { style: 'border-collapse:collapse;width:100%;font-size:12px;' }, h('tbody', null, sections.flatMap((s) => [
            h('tr', null, h('td', { colspan: colspan })), h('tr', null, h('th', { colspan: colspan, style: 'background-color:#1F2937;color:#FFFFFF;text-align:left;padding:8px;' }, `${s.title} Income / Expense Breakdown`)),
            ...[['income', 'Income'], ['expense', 'Expense']].flatMap(([t, tt]) => {
                const years = Object.keys(s.buckets), pv = L.pivot(s.buckets, t), cell = 'padding:4px 8px;border:1px solid #D1D5DB;';
                return [h('tr', null, h('th', { colspan: colspan, style: `${cell}text-align:left;background-color:${t === 'income' ? '#DCFCE7' : '#FEF3C7'}` }, `${s.title} — ${tt} by Category`)),
                    h('tr', null, h('th', { style: cell }, 'Category'), years.map((y) => h('th', { style: cell }, y)), h('th', { style: cell }, 'All Years')),
                    pv.length ? pv.map(([n, r]) => h('tr', null, h('td', { style: cell }, n), years.map((y) => h('td', { style: `${cell}text-align:right;` }, r[y] !== undefined ? nf(r[y]) : '-')), h('td', { style: `${cell}text-align:right;font-weight:bold;` }, nf(r.total))))
                        : h('tr', null, h('td', { colspan: years.length + 2, style: cell }, 'No records')),
                    h('tr', { style: 'font-weight:bold;' }, h('td', { style: cell }, 'Total'), years.map((y) => h('td', { style: `${cell}text-align:right;` }, nf(L.sum(Object.values(s.buckets[y]?.[`${t}ByCategory`] || {}))))), h('td', { style: `${cell}text-align:right;` }, nf(L.sum(pv.map((r) => r[1].total)))))];
            })]))));

    el.replaceChildren(h('div', { class: 'container' }, frame('yearly-report',
        dateRangeFilter({ from: start, to: end, mode, today, min: b.first, onApply: goTo(ctx, 'yearly-report'), actions: [printBtn()], note: 'Every section below covers exactly the selected range, one row per calendar month it touches.' }),
        h('div', { id: 'printable' },
            h('h2', { class: 'text-center' }, `Report: ${L.fmtDate(start, 'M d, Y')} – ${L.fmtDate(end, 'M d, Y')}`),
            contextCard(pc, settings),
            h('div', { class: 'row justify-content-center mb-4' },
                stat('Total Income', nf(a.totalIncome), 'text-success'), stat('Total Expense', nf(a.totalExpense), 'text-danger'), stat('Net', nf(a.netTotal), a.netTotal >= 0 ? 'text-success' : 'text-danger'),
                stat('Avg Savings Rate', `${nf(a.avgSavingsRate, 1)}%`), stat('Income vs Previous Period', changeSpan(a.incomeYoyChange, true), '', null, `${a.prevRangeStart} to ${a.prevRangeEnd}`),
                stat('Expense vs Previous Period', changeSpan(a.expenseYoyChange, false), '', null, `${a.prevRangeStart} to ${a.prevRangeEnd}`)),
            h('h5', { class: 'text-center text-muted mb-3' }, h('i', { class: 'bi bi-calendar-range' }), ' Seasonal Trends'),
            h('div', { class: 'row justify-content-center mb-4' }, season('Best Income Month', a.bestIncomeMonth, 'success'), season('Weakest Income Month', a.worstIncomeMonth, 'warning'),
                season('Highest Expense Month', a.highestExpenseMonth, 'danger'), season('Lowest Expense Month', a.lowestExpenseMonth, 'info')),
            h('div', { class: 'card mb-4' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-sliders' }), ' What-If Simulator'), h('div', { class: 'card-body' }, h('div', { class: 'row g-3 align-items-center' },
                h('div', { class: 'col-md-5' }, h('label', { class: 'form-label small', for: 'whatIfIncome' }, 'Income change: ', il), si), h('div', { class: 'col-md-5' }, h('label', { class: 'form-label small', for: 'whatIfExpense' }, 'Expense change: ', el2), se),
                h('div', { class: 'col-md-2 text-center' }, h('div', { class: 'small text-muted' }, 'Simulated Net'), net)))),
            h('div', { class: 'row' }, h('div', { class: 'col-md-12 pt-2 pb-2' }, chartBox(canvas, 320))),
            h('h4', { class: 'text-center' }, 'Month-by-Month Breakdown'),
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered table-hover text-center' },
                h('thead', null, h('tr', null, ['', 'Income / Expense', 'Balance', 'Needs', 'Balance', 'Wants', 'Balance', 'Savings', 'Balance'].map((x) => h('th', null, x)))), h('tbody', null, rows))),
            printBlock),
        h('div', { class: 'card border-info mt-4' }, h('div', { class: 'card-header bg-info text-white' }, 'AI Year-Over-Year Analysis'), h('div', { class: 'card-body' }, h('div', { class: 'row' },
            ...[['Spending Trend', trend], ['Forecast Next Month', nf(fc)], ['Savings Rate', `${nf(a.avgSavingsRate, 1)}%`]].map(([l, v]) => h('div', { class: 'col-md-4' }, h('div', { class: 'text-center' }, h('div', { class: 'small text-muted' }, l), h('h4', null, v))))))),
        aiPanel(ai, { title: `AI Insights for ${start} to ${end}`, page: 'yearly-report', cats, ctx }))));

    live.push(await chart(canvas, { type: 'bar', data: { labels: data.map((d) => d.label), datasets: [
        { label: 'Income', backgroundColor: 'rgba(40, 167, 69, 0.7)', data: data.map((d) => d.income) }, { label: 'Expenses', backgroundColor: 'rgba(220, 53, 69, 0.7)', data: data.map((d) => d.expense) },
        { label: 'Net', type: 'line', borderColor: '#0d6efd', backgroundColor: '#0d6efd', fill: false, data: data.map((d) => d.net) }] }, options: { scales: { y: { beginAtZero: true } } } }));
}
