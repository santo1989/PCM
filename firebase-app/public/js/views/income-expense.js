// Income vs Expense sheet: port of income_expense_sheet.blade.php + partials/_sheet_modal + IncomeExpenseSheetController (read only).
// Reads: month summaries (income / expense by category) + hand-cash rows for the Savings column and its In / Out modal
// (entries with an account + all transfers + all cash rows, about 2,200 documents once per session; cached by data/reports-a-data.js).
import { h, spinner, openModal, field } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, frame, simpleTable } from './reports-a-kit.js';
import { aiBox } from '../ai/explain.js';
import { handCashRows } from './reports-a-data.js';

const fmt = (v) => (Math.abs(v) < 0.005 ? '–' : L.nf(v, 2));
const sumM = (r) => L.sum(Object.values(r.months));

export async function render(el, ctx) {
    el.append(h('div', null, spinner('Loading the hand-cash rows (about 2,200 reads, once per session)...')));
    const { params, settings, navigate } = ctx, b = await loadBase(ctx), hc = await handCashRows();
    const d = L.sheetData(b.cs, b.cats, hc, b.mode, params.year), { year, years, periods, groups, rules } = d, all = year === 'all', yearLabel = all ? 'all years' : String(year);
    const income = groups.flatMap((g) => g.income), expense = groups.flatMap((g) => g.expense);
    const totalIncome = L.sum(income.map(sumM)), totalExpense = L.sum(expense.map(sumM)), totalSavings = L.sum(rules.map(sumM));

    const modal = (title, rowLabel, rows, extra) => {
        const wt = rows.map((r) => ({ ...r, total: sumM(r) })).sort((a, z) => Math.abs(z.total) - Math.abs(a.total)), grand = L.sum(wt.map((r) => r.total));
        const R = (c) => h('th', { class: 'text-end' }, c), cls = (v) => (v < 0 ? 'text-danger' : '');
        openModal({ title: `${title} — ${yearLabel}`, size: 'xl', body: [
            h('h6', null, `Total per ${rowLabel}`),
            h('table', { class: 'table table-sm table-bordered mb-4' }, h('thead', { class: 'table-light' }, h('tr', null, h('th', null, rowLabel[0].toUpperCase() + rowLabel.slice(1)), extra ? [R('In'), R('Out')] : null, R('Total'), R('Share'))),
                h('tbody', null, wt.map((r) => h('tr', null, h('td', null, r.name), extra ? [h('td', { class: 'text-end' }, fmt(L.sum(Object.values(r.in)))), h('td', { class: 'text-end' }, fmt(L.sum(Object.values(r.out))))] : null,
                    h('td', { class: `text-end fw-semibold ${cls(r.total)}` }, fmt(r.total)), h('td', { class: 'text-end text-muted' }, grand !== 0 ? `${L.round(100 * r.total / grand, 1)}%` : '–')))),
                h('tfoot', null, h('tr', { class: 'fw-bold' }, h('td', null, 'Total'), extra ? [h('td'), h('td')] : null, h('td', { class: 'text-end' }, fmt(grand)), h('td')))),
            h('h6', null, all ? 'Year by year' : 'Month by month'),
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-bordered table-hover small text-nowrap' },
                h('thead', { class: 'table-light' }, h('tr', null, h('th', null, rowLabel[0].toUpperCase() + rowLabel.slice(1)), Object.values(periods).map((l) => R(l)), R('Total'))),
                h('tbody', null, wt.map((r) => h('tr', null, h('td', null, r.name), Object.keys(periods).map((k) => h('td', { class: `text-end ${cls(r.months[k])}` }, fmt(r.months[k]))), h('td', { class: 'text-end fw-semibold' }, fmt(r.total))))),
                h('tfoot', null, h('tr', { class: 'fw-bold' }, h('td', null, 'Total'), Object.keys(periods).map((k) => h('td', { class: 'text-end' }, fmt(L.sum(wt.map((r) => r.months[k]))))), h('td', { class: 'text-end' }, fmt(grand)))))),
            extra ? h('p', { class: 'small text-muted mb-0' }, extra) : null] });
    };
    const heads = [['Income', () => modal('Income', 'category', income)], ['Expense', () => modal('Expense', 'category', expense)],
        ['Savings (hand cash)', () => modal('Savings (hand cash)', 'account', rules, 'In = money added (SAVE), Out = money taken out (WIDROWS); the totals and months show In minus Out.')],
        ['Difference', () => modal('Difference (income − expense)', 'block', groups.map((g) => ({ name: g.label, months: g.months })))]];

    let line = 0;
    const body = [];
    groups.forEach((g, gi) => {
        const n = Math.max(g.income.length, g.expense.length, 1);
        for (let i = 0; i < n; i++) {
            const cell = (c) => h('td', null, c ? h('div', { class: 'd-flex justify-content-between gap-2' }, h('span', null, c.name), (() => { const v = sumM(c); return h('span', { class: `text-nowrap ${v < 0 ? 'text-danger' : v == 0 ? 'text-muted' : ''}` }, fmt(v)); })()) : null);
            const tds = [cell(g.income[i]), cell(g.expense[i]), cell(rules[line++])];
            if (i === 0) { const v = sumM(g); tds.push(h('td', { rowspan: n, class: `text-end fw-bold ${v < 0 ? 'text-danger' : 'text-success'}` }, fmt(v))); }
            body.push(h('tr', null, tds));
        }
        if (gi < groups.length - 1) body.push(h('tr', null, h('td', { colspan: 4, class: 'p-1 bg-body-secondary' })));
    });
    for (; line < rules.length; line++) { const v = sumM(rules[line]); body.push(h('tr', null, h('td'), h('td'), h('td', null, h('div', { class: 'd-flex justify-content-between gap-2' }, h('span', null, rules[line].name), h('span', { class: v < 0 ? 'text-danger' : '' }, fmt(v)))), h('td'))); }

    const sel = h('select', { id: 'year', class: 'form-select w-auto', onchange: (e) => navigate(e.target.value === 'all' ? '#/income-expense' : `#/income-expense?year=${e.target.value}`) },
        h('option', { value: 'all', selected: all }, 'All years'), years.map((y) => h('option', { value: y, selected: y === year }, y)));
    const diff = totalIncome - totalExpense;
    el.replaceChildren(h('div', { class: 'container-fluid pt-4' }, frame('income-expense',
        h('div', { class: 'd-flex flex-wrap gap-2 align-items-center mb-3 no-print' }, h('label', { for: 'year', class: 'fw-semibold' }, 'Year'), sel,
            h('button', { type: 'button', class: 'btn btn-outline-secondary', onclick: () => print() }, h('i', { class: 'bi bi-printer' }), ' Print / PDF'),
            h('span', { class: 'small text-muted' }, `Click a column heading for its totals and ${all ? 'year' : 'month'}-by-${all ? 'year' : 'month'} breakdown.`)),
        h('div', { class: 'card' }, h('div', { class: 'card-body' },
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered table-sm align-middle' },
                h('thead', null, h('tr', { class: 'table-warning' }, heads.map(([t, fn]) => h('th', { class: 'w-25' }, h('button', { type: 'button', class: 'btn btn-link p-0 fw-bold text-decoration-none', onclick: fn }, `${t} `, h('i', { class: 'bi bi-box-arrow-up-right small' })))))),
                h('tbody', null, body),
                h('tfoot', null, h('tr', { class: 'fw-bold table-light' }, h('td', { class: 'text-end' }, fmt(totalIncome)), h('td', { class: 'text-end' }, fmt(totalExpense)), h('td', { class: `text-end ${totalSavings < 0 ? 'text-danger' : ''}` }, fmt(totalSavings)),
                    h('td', { class: `text-end ${diff < 0 ? 'text-danger' : 'text-success'}` }, fmt(diff)))))),
            h('p', { class: 'small text-muted mb-0' }, `Difference = income minus expense for each block. Savings = money added minus money taken out of each hand-cash account during ${yearLabel}.`))),
        h('div', { class: 'pb-3' }, aiBox({ page: `sheet:${year}`, metrics: d.advice.metrics, template: d.advice.template, settings })))));
}
