// Categories & Budgets: the Laravel categories pages (list with this month's budget progress, create / edit, apply budgets).
import { h, spinner, field, moneyInput, moneyValue, confirmModal, openModal, alertBox, pageHeader, dataTable } from '../ui.js';
import { RULES, categoryRow, categoryError, filterCategories, applyLines } from './categories-logic.js';
import { BUDGET_RULES, CATEGORY_TYPES, n0 } from './money-logic.js';
import { budgetRows, WARN_AT } from '../shell/calc.js';

const ICON = { INCOME: 'bi-cash-coin text-success', EXPENSE: 'bi-cart-fill text-danger' };

export async function render(el, ctx) {
    const { db, M, toast, params } = ctx;
    el.append(spinner());
    const mode = (await db.settings()).periodMode;
    const [from, to] = M.currentMonth(mode);
    const month = M.monthOf(M.today(), mode);
    const f = { search: '', types: [] };
    let cats = [], budgets = {}, lines = {};
    const box = h('div');
    const monthShort = new Date(Date.UTC(month.y, month.m - 1, 1)).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' });

    async function loadAll() {
        cats = await db.categories();
        const [b, t] = await Promise.all([db.budget(month), db.totals(from, to)]);
        lines = b.lines;
        budgets = Object.fromEntries(budgetRows(b.lines, t.expenseBy, cats).map((r) => [r.id, r]));
    }
    function draw() {
        const rows = filterCategories(cats, f);
        if (!rows.length) { box.replaceChildren(h('div', { class: 'alert alert-danger' }, 'No Data Found')); return; }
        const t = h('table', { class: 'table table-bordered table-hover table-responsive-cards' }, h('thead', null, h('tr', null, ['Sl#', 'Name', 'Types', 'Rules', `Budget (${monthShort})`, 'Actions'].map((x) => h('th', null, x)))),
            h('tbody', null, rows.map((c, i) => { const b = budgets[String(c.id)];
                return h('tr', null, h('td', { 'data-label': 'Sl#' }, i + 1),
                    h('td', { 'data-label': 'Name' }, h('i', { class: `bi ${ICON[c.type] || 'bi-tag-fill text-secondary'} me-1` }), c.name),
                    h('td', { 'data-label': 'Types' }, c.type), h('td', { 'data-label': 'Rules' }, c.rule),
                    h('td', { 'data-label': 'Budget', style: 'min-width:150px' }, b ? [
                        h('div', { class: 'small text-nowrap' }, `${n0(b.spent)} / ${n0(b.budget)} `, h('span', { class: b.percent >= 100 ? 'text-danger' : b.percent >= WARN_AT ? 'text-warning' : 'text-muted' }, `(${b.percent}%)`)),
                        h('div', { class: 'progress mt-1', style: 'height:5px' }, h('div', { class: `progress-bar ${b.percent >= 100 ? 'bg-danger' : b.percent >= WARN_AT ? 'bg-warning' : 'bg-success'}`, style: `width:${Math.min(b.percent, 100)}%` }))] : h('span', { class: 'text-muted small' }, '—')),
                    h('td', { 'data-label': 'Actions', class: 'text-nowrap' },
                        h('button', { type: 'button', class: 'btn btn-outline-info btn-sm me-1', onclick: () => showModal(c) }, 'Show'),
                        h('button', { type: 'button', class: 'btn btn-outline-primary btn-sm me-1', onclick: () => formModal(c) }, 'Edit'),
                        h('button', { type: 'button', class: 'btn btn-outline-danger btn-sm', onclick: () => del(c) }, h('i', { class: 'bi bi-trash' }), ' Delete')));
            })));
        box.replaceChildren(h('div', { class: 'table-responsive' }, t));
        dataTable(t, { paging: false, perPageSelect: false, searchable: false }).catch(() => {});
    }
    const reload = async () => { await loadAll(); ctx.refreshShell?.(); draw(); };

    async function del(c) {
        if (!(await confirmModal('This action cannot be undone.', { title: 'Are you sure?', ok: 'Yes, delete it!', danger: true }))) return;
        try { await db.removeCategory(c.id); toast('Category are deleted successfully!', 'success'); await reload(); } catch (e) { toast(e.message, 'danger'); }
    }
    const showModal = (c) => openModal({ title: 'Category Inforomation', size: 'md', body: h('table', { class: 'table table-bordered mb-0' }, [['Name', c.name], ['Types', c.type], ['Rules', c.rule]].map(([k, v]) => h('tr', null, h('th', null, k), h('td', null, v)))) });

    function formModal(c) {
        const e = c || { type: 'EXPENSE', rule: 'NEEDS' };
        const name = h('input', { type: 'text', class: 'form-control', maxlength: 191, minlength: 3, value: e.name || '', required: true });
        const type = h('select', { class: 'form-select', onchange: () => sync() }, Object.entries(CATEGORY_TYPES).map(([v, t]) => h('option', { value: v, selected: v === e.type }, t)));
        const rule = h('select', { class: 'form-select' }, Object.entries(BUDGET_RULES).map(([v, t]) => h('option', { value: v, selected: v === e.rule }, t)));
        const budget = moneyInput({ value: e.monthlyBudget ?? '' });
        budget.placeholder = 'e.g. 5000';
        const sync = () => { rule.disabled = budget.disabled = type.value !== 'EXPENSE'; };
        sync();
        const err = h('div');
        const form = h('form', { onsubmit: async (ev) => {
            ev.preventDefault();
            const mb = budget.value.trim() === '' ? '' : moneyValue(budget);
            if (mb === null) return err.replaceChildren(alertBox('The monthly budget must be a number of 0 or more.'));
            const row = categoryRow({ id: c?.id, name: name.value, type: type.value, rule: rule.value, monthlyBudget: mb });
            const bad = categoryError(row);
            if (bad) return err.replaceChildren(alertBox(bad));
            try { await db.saveCategory(row); m.close(); toast(c ? 'Saved' : 'Saved', 'success'); await reload(); } catch (er) { err.replaceChildren(alertBox(er.message)); }
        } }, err, field(c ? 'Name' : 'Category Name', name), field('Category Types', type), field('50/30/20 rules', rule),
        field('Monthly budget (optional)', budget, `Expense categories only. You'll get an alert at ${WARN_AT}% and when it's exceeded.`),
        h('div', { class: 'text-end' }, h('button', { type: 'button', class: 'btn btn-outline-secondary me-2', 'data-bs-dismiss': 'modal' }, 'Cancel'), h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save')));
        const m = openModal({ title: c ? 'Edit Category' : 'Create Category', tone: 'primary', size: 'md', body: form });
    }

    // "Set as budgets": this month's budget lines become the standing monthly budget of each category (CategoryController::applyBudgets).
    async function apply() {
        const todo = applyLines(cats, lines);
        if (!todo.length) return toast('No budget lines for this month to apply.', 'warning');
        if (!(await confirmModal(`Set the monthly budget of ${todo.length} categories from this month's budget?`, { title: 'Apply budgets', ok: 'Apply' }))) return;
        try { for (const c of todo) await db.saveCategory(c); toast(`Monthly budgets saved for ${todo.length} categories.`, 'success'); await reload(); } catch (e) { toast(e.message, 'danger'); }
    }

    const searchF = h('input', { type: 'search', class: 'form-control', placeholder: 'Name, type or rule...', autocomplete: 'off', oninput: (ev) => { f.search = ev.target.value; draw(); } });
    const typeF = h('select', { class: 'form-select', multiple: true, size: 2, onchange: (ev) => { f.types = [...ev.target.selectedOptions].map((o) => o.value); draw(); } }, ['INCOME', 'EXPENSE'].map((t) => h('option', { value: t }, t)));
    const reset = () => { searchF.value = ''; [...typeF.options].forEach((o) => { o.selected = false; }); Object.assign(f, { search: '', types: [] }); draw(); };
    await loadAll();
    el.replaceChildren(
        pageHeader('Categories', 'Income, expense and 50/30/20 rule categories used across every entry.',
            h('button', { type: 'button', class: 'btn btn-light', onclick: () => formModal(null) }, h('i', { class: 'bi bi-plus-circle' }), ' Create Category')),
        h('div', { class: 'small text-muted mb-2' }, "Budgets shown here are this month's. Month-specific budgets are managed on the ", h('a', { href: '#/budgets' }, 'Budgets page'), '.'),
        h('div', { class: 'card mb-3 no-print' }, h('div', { class: 'card-body row g-2 align-items-end' },
            h('div', { class: 'col-md-4' }, h('label', { class: 'form-label small mb-1' }, 'Search'), searchF),
            h('div', { class: 'col-md-3' }, h('label', { class: 'form-label small mb-1' }, 'Types'), typeF),
            h('div', { class: 'col-md-5 d-flex gap-2' }, h('button', { type: 'button', class: 'btn btn-outline-danger', onclick: reset }, h('i', { class: 'bi bi-x-circle' }), ' Reset'),
                h('button', { type: 'button', class: 'btn btn-outline-primary', onclick: apply }, h('i', { class: 'bi bi-check2-square' }), " Set this month's budgets as category budgets")))),
        h('div', { class: 'card' }, h('div', { class: 'card-body' }, box)));
    draw();
    if (params.open === 'new') formModal(null);
}
