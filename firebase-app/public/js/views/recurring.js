// Recurring transactions: port of backend/library/recurring/{index,_form,edit}.blade.php. Monthly income and account-to-account transfers.
// "Run due now" creates what is due; due rules also run automatically once a day when the app is opened (shell/shell.js, recurring-logic.js runDaily).
import { h, openModal, confirmModal, field, spinner, moneyInput, moneyValue } from '../ui.js';
import * as R from '../data/recurring.js';
import { targetLabel, isTransfer } from './recurring-logic.js';

const icon = (c) => h('i', { class: `bi ${c}`, 'aria-hidden': 'true' });
const dmy = (s) => new Date(`${s}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
const fmt = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export async function render(el, ctx) {
    const { db, M, toast, params, navigate, refreshShell } = ctx;
    el.append(spinner());
    const [rules, cats] = await Promise.all([R.rules(), db.categories()]);
    const income = cats.filter((c) => c.type === 'INCOME'), names = Object.fromEntries(cats.map((c) => [String(c.id), c.name]));
    const sorted = [...rules].sort((a, b) => (b.isActive - a.isActive) || String(a.nextRunOn ?? '9').localeCompare(String(b.nextRunOn ?? '9')) || a.name.localeCompare(b.name));
    const again = () => navigate(`#/recurring?r=${Date.now()}`);
    const guard = async (fn, ok) => { try { await fn(); if (ok) toast(ok, 'success'); return true; } catch (e) { toast(e.message, 'danger'); return false; } };

    /** The shared create/edit form (_form.blade.php). Returns { node, read() }. */
    function form(r) {
        const kind = r?.kind ?? 'income', today = M.today();
        const radio = (v, ic, text) => [h('input', { type: 'radio', class: 'btn-check', name: 'kind', id: `rt_kind_${v}`, value: v, autocomplete: 'off', checked: kind === v }), h('label', { class: 'btn btn-outline-primary', for: `rt_kind_${v}` }, icon(ic), ` ${text}`)];
        const acc = (id, v) => h('select', { class: 'form-select', id }, h('option', { value: '' }, 'Choose…'), Object.entries(M.ACCOUNTS).map(([k, l]) => h('option', { value: k, selected: v === k }, l)));
        const f = {
            name: h('input', { class: 'form-control', id: 'rt_name', value: r?.name ?? '', placeholder: 'e.g. Monthly salary, DPS deposit', required: true, maxlength: 191 }),
            cat: h('select', { class: 'form-select', id: 'rt_category' }, h('option', { value: '' }, 'Choose…'), income.map((c) => h('option', { value: c.id, selected: String(r?.categoryId) === String(c.id) }, c.name))),
            from: acc('rt_from', r?.fromAccount), to: acc('rt_to', r?.toAccount), amount: moneyInput({ value: r?.amount ?? '', required: true }),
            day: h('input', { type: 'number', class: 'form-control', id: 'rt_day', min: 1, max: 31, inputmode: 'numeric', value: r?.dayOfMonth ?? Number(today.slice(8)), required: true }),
            start: h('input', { type: 'date', class: 'form-control', id: 'rt_start', value: r?.startDate ?? today, required: true }), end: h('input', { type: 'date', class: 'form-control', id: 'rt_end', value: r?.endDate ?? '' }),
        };
        const kinds = h('div', { class: 'btn-group w-100', role: 'group', 'aria-label': 'Recurring type' }, radio('income', 'bi-cash-coin', 'Income'), radio('transfer', 'bi-arrow-left-right', 'Transfer'));
        const cur = () => kinds.querySelector('input:checked').value;
        const incF = h('div', { class: 'col-12 col-md-6' }, field('Income category', f.cat)), trF = [h('div', { class: 'col-6 col-md-3' }, field('From account', f.from)), h('div', { class: 'col-6 col-md-3' }, field('To account', f.to))];
        const help = h('div', { class: 'form-text' });
        const apply = () => { const t = cur() === 'transfer'; incF.classList.toggle('d-none', t); trF.forEach((x) => x.classList.toggle('d-none', !t));
            help.textContent = t ? 'Moves money between accounts, like the Transfer page: a Withdraws entry on the "from" account and a Savings entry on the "to" account.' : 'Adds an income entry to Income & Expenses.'; };
        kinds.addEventListener('change', apply); apply();
        const node = h('div', { class: 'row g-3' }, h('div', { class: 'col-12' }, h('div', { class: 'form-label mb-1' }, 'Type'), kinds, help),
            h('div', { class: 'col-12 col-md-6' }, field('Name', f.name)), incF, ...trF, h('div', { class: 'col-6 col-md-3' }, field('Amount', f.amount)), h('div', { class: 'col-6 col-md-3' }, field('Day of month', f.day)),
            h('div', { class: 'col-6 col-md-3' }, field('Starts', f.start)), h('div', { class: 'col-6 col-md-3' }, field(h('span', null, 'Ends ', h('span', { class: 'text-muted small' }, '(optional)')), f.end)),
            h('div', { class: 'col-12' }, h('div', { class: 'form-text' }, 'Runs on this day every month. Days 29–31 fall on the last day of shorter months. A start date in the past creates the missed months straight away.')));
        return { node, read: () => ({ id: r?.id, kind: cur(), name: f.name.value, categoryId: f.cat.value || null, fromAccount: f.from.value || null, toAccount: f.to.value || null, amount: moneyValue(f.amount), dayOfMonth: f.day.value, startDate: f.start.value, endDate: f.end.value || null, isActive: r ? r.isActive : true }) };
    }

    async function save(r, done) {
        if (!await confirmModal(r.id ? 'Save changes to this recurring transaction?' : 'Save this recurring transaction? A start date in the past creates the missed months when it runs.', { title: 'Recurring', ok: 'Save' })) return false;
        const ok = await guard(() => R.saveRule(r), 'Saved.');
        if (ok) done();
        return ok;
    }
    function edit(rule) {
        const f = form(rule), btn = h('button', { type: 'button', class: 'btn btn-primary' }, icon('bi-check-lg'), ' Save');
        const m = openModal({ title: `Edit · ${rule.name}`, size: 'lg', body: f.node, footer: btn });
        btn.addEventListener('click', () => save(f.read(), () => { m.close(); again(); }));
    }
    async function runNow() {
        if (!await confirmModal('Create every entry and transfer that is due up to today?', { title: 'Run due now', ok: 'Run' })) return;
        try { const n = await R.runDue(M.today()); toast(n ? `${n} recurring item${n > 1 ? 's' : ''} created.` : 'Nothing is due.', n ? 'success' : 'info'); if (n) refreshShell(); again(); } catch (e) { toast(e.message, 'danger'); }
    }

    const nf = form(null), saveBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => save(nf.read(), again) }, icon('bi-check-lg'), ' Save');
    const open = params.open === 'new' || !rules.length;
    const panel = h('div', { class: `collapse ${open ? 'show' : ''} mb-4`, id: 'newRecurring' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, 'New recurring transaction'), h('div', { class: 'card-body' }, nf.node, h('div', { class: 'd-flex justify-content-end mt-3' }, saveBtn))));
    const th = (t, r) => h('th', { class: r ? 'text-end' : null }, t);
    const body = sorted.length ? h('div', { class: 'table-responsive' }, h('table', { class: 'table table-hover align-middle mb-0 table-responsive-cards' }, h('thead', null, h('tr', null, th('Name'), th('Type'), th('Category / Accounts'), th('Amount', 1), th('Schedule'), th('Next'), th('Status'), th('Actions', 1))),
        h('tbody', null, sorted.map((r) => h('tr', { class: r.isActive ? '' : 'opacity-75' },
            h('td', { dataset: { label: 'Name' }, class: 'fw-semibold' }, r.name),
            h('td', { dataset: { label: 'Type' } }, h('span', { class: `badge ${isTransfer(r) ? 'text-bg-info' : 'text-bg-success'}` }, isTransfer(r) ? 'Transfer' : 'Income')),
            h('td', { dataset: { label: 'Category / Accounts' } }, targetLabel(r, names, M.ACCOUNTS)),
            h('td', { dataset: { label: 'Amount' }, class: `text-end fw-semibold ${isTransfer(r) ? '' : 'text-success'}` }, `${isTransfer(r) ? '' : '+'}${fmt(r.amount)}`),
            h('td', { dataset: { label: 'Schedule' }, class: 'small' }, R.scheduleLabel(r), r.endDate ? h('div', { class: 'text-muted' }, `until ${dmy(r.endDate)}`) : null),
            h('td', { dataset: { label: 'Next' }, class: 'small text-nowrap' }, r.isActive && r.nextRunOn ? dmy(r.nextRunOn) : '—'),
            h('td', { dataset: { label: 'Status' } }, h('span', { class: `badge ${r.isActive ? 'text-bg-success' : 'text-bg-secondary'}` }, r.isActive ? 'Active' : 'Paused')),
            h('td', { dataset: { label: 'Actions' }, class: 'text-end text-nowrap' },
                h('button', { type: 'button', class: 'btn btn-sm btn-outline-primary', title: 'Edit', onclick: () => edit(r) }, icon('bi-pencil'), h('span', { class: 'visually-hidden' }, 'Edit')), ' ',
                h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary', title: r.isActive ? 'Pause' : 'Resume', onclick: async () => {
                    if (!await confirmModal(`${r.isActive ? 'Pause' : 'Resume'} "${r.name}"?`, { title: r.isActive ? 'Pause' : 'Resume', ok: r.isActive ? 'Pause' : 'Resume' })) return;
                    if (await guard(() => R.saveRule({ ...r, isActive: !r.isActive }), r.isActive ? 'Paused.' : 'Resumed.')) again();
                } }, icon(r.isActive ? 'bi-pause' : 'bi-play'), h('span', { class: 'visually-hidden' }, r.isActive ? 'Pause' : 'Resume')), ' ',
                h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger', title: 'Delete', onclick: async () => {
                    if (!await confirmModal('Delete this recurring transaction? Entries it already created are kept.', { title: 'Delete this recurring transaction?', ok: 'Delete', danger: true })) return;
                    if (await guard(() => R.removeRule(r.id), 'Deleted.')) again();
                } }, icon('bi-trash'), h('span', { class: 'visually-hidden' }, 'Delete'))))))))
        : h('div', { class: 'text-center text-muted py-4' }, icon('bi-arrow-repeat fs-1 d-block mb-2'), 'No recurring transactions yet.');
    el.replaceChildren(h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
        h('div', null, h('h2', { class: 'h4 mb-0' }, 'Recurring transactions'), h('div', { class: 'text-muted small' }, 'Monthly income and account-to-account transfers (DPS, savings…), added automatically when you open the app each day.')),
        h('div', { class: 'd-flex gap-2' }, h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', onclick: runNow }, icon('bi-play-circle'), ' Run due now'),
            h('button', { class: 'btn btn-primary btn-sm', type: 'button', 'data-bs-toggle': 'collapse', 'data-bs-target': '#newRecurring', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': 'newRecurring' }, icon('bi-plus-lg'), ' New'))),
        panel, h('div', { class: 'card', dataset: { exportRegion: '' } }, h('div', { class: 'card-body' }, body)));
}
