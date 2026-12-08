// Income & Expenses: the Laravel expenseCalculations/index page (filters, summary buttons with category modals, table, create / edit / detail modals).
import { h, spinner, field, moneyInput, moneyValue, confirmModal, openModal, dataTable, chart, CHART_COLORS, alertBox, errorList } from '../ui.js';
import { DIRECTION, entryRow, filterEntries, breakdown, createRows, editRow } from './entries-logic.js';
import { HANDCASH_TYPES, n0, n2, fmtDate, serial, rankedAccounts, nameSuggestions, mergeStreams, categoryStreams, allMonthKeys } from './money-logic.js';
import { forgetLedger } from '../data/ledger.js';

const sel = (options, value, attrs = {}) => h('select', { class: 'form-select', ...attrs }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, t)));
const sureText = { title: 'Are you sure?', ok: 'Yes, delete it!', danger: true };

export async function render(el, ctx) {
    const { db, M, toast, params } = ctx;
    el.append(spinner());
    const mode = (await db.settings()).periodMode;
    const cats = await db.categories();
    const catName = Object.fromEntries(cats.map((c) => [String(c.id), c.name]));
    const today = M.today();
    const [mf, mt] = M.currentMonth(mode);
    const back12 = M.monthRange(...Object.values(M.shiftMonth(M.monthOf(today, mode), -11)), mode)[0];
    // The shell search (Ctrl+K) links here with ?q=name: look a year back for it.
    const f = { types: [], categoryIds: [], name: params.q || params.name || '', from: params.from || (params.q ? back12 : mf), to: params.to || (params.q ? today : mt), perPage: 50 };
    let streams = [], merged = { rows: [], more: false, advance: [] }, busy = false, seq = 0;

    const summary = h('div', { class: 'row pt-1 mb-3' });
    const tableBox = h('div', { 'data-export-bar': '' });
    const region = h('div', { dataset: { exportRegion: '' } }, h('div', { 'data-export-bar': '' }), tableBox);
    const moreBtn = h('button', { class: 'btn btn-outline-primary w-100 my-3 no-print', type: 'button', hidden: true, onclick: () => load(true) }, 'Load more');
    const note = h('div', { class: 'small text-muted no-print mt-2' });
    const names = h('datalist', { id: 'dl_entry_names' });

    // ---------- summary buttons and category modals ----------
    let sums = null;
    async function loadSummary() {
        const months = await db.months(allMonthKeys(today)); // memoised by db.js until the next write
        sums = { month: M.totals(months, mf, mt), all: M.totals(months, '0000-01-01', '9999-12-31') };
        drawSummary();
    }
    function drawSummary() {
        const b = (label, key, scope, kind, title) => h('div', { class: 'col-md-2 col-sm-12 text-center mb-2' }, h('button', { type: 'button', class: 'btn btn-outline-primary', disabled: !sums, onclick: () => breakdownModal(scope, kind, title) },
            `${label}: ${sums ? n2(sums[scope][key]) : '...'}`));
        summary.replaceChildren(
            h('div', { class: 'col-md-2 col-sm-12 mb-2' }, h('button', { type: 'button', class: 'btn btn-outline-dark', onclick: () => createModal() }, h('i', { class: 'bi bi-plus-lg', 'aria-hidden': 'true' }), ' Create')),
            b('This Month Income', 'income', 'month', 'income', 'Categories Wise This Month Income'), b('This Month Expense', 'expense', 'month', 'expense', 'Categories Wise This Month Expense'),
            b('Total Income', 'income', 'all', 'income', 'Categories Wise All Time Income'), b('Total Expense', 'expense', 'all', 'expense', 'Categories Wise Total Expense'));
    }
    async function breakdownModal(scope, kind, title) {
        const rows = breakdown(sums[scope][kind === 'income' ? 'incomeBy' : 'expenseBy'], cats), word = kind === 'income' ? 'Income' : 'Expense';
        const canvas = h('canvas');
        const m = openModal({ title, size: 'xl', body: h('div', { class: 'row' },
            h('div', { class: 'col-md-6 col-sm-12' }, h('table', { class: 'table table-bordered' }, h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', null, `${word} Amount`))),
                h('tbody', null, rows.map((r) => h('tr', null, h('td', null, r.name), h('td', { class: 'text-end' }, n2(r.amount))))))),
            h('div', { class: 'col-md-6 col-sm-12' }, h('h6', { class: 'text-center' }, `Category Wise ${scope === 'all' ? 'Total ' : ''}${word}`), h('div', { style: 'position:relative;height:360px' }, canvas))) });
        m.el.querySelector('.modal-dialog').classList.replace('modal-xl', 'modal-fullscreen');
        const color = kind === 'income' ? CHART_COLORS.income : CHART_COLORS.expense;
        await chart(canvas, { type: 'bar', data: { labels: rows.map((r) => r.name), datasets: [{ label: `${word} Amount`, data: rows.map((r) => r.amount), backgroundColor: color, borderColor: color.replace('0.8', '1'), borderWidth: 1 }] },
            options: { scales: { y: { beginAtZero: true } }, plugins: { legend: { display: false } } } });
    }

    // ---------- list ----------
    async function load(append) {
        if (busy) return;
        busy = true; moreBtn.disabled = true;
        const mine = ++seq;
        try {
            if (!append) {
                streams = categoryStreams(f.categoryIds).map((categoryId) => ({ categoryId, rows: [], more: true, last: null }));
                await Promise.all(streams.map((s) => page(s)));
            } else {
                await Promise.all(merged.advance.map((s) => page(s)));
            }
            if (mine !== seq) return;
            merged = mergeStreams(streams);
            draw();
        } catch (e) { toast(e.message, 'danger'); } finally { busy = false; moreBtn.disabled = false; }
    }
    async function page(s) {
        const rows = await db.list('entry', { from: f.from || undefined, to: f.to || undefined, categoryId: s.categoryId, limit: f.perPage, after: s.last || undefined });
        s.rows = s.rows.concat(rows); s.more = rows.length === f.perPage; s.last = rows.at(-1) || s.last;
    }

    function draw() {
        ctx.noteEntries?.(merged.rows);
        names.replaceChildren(...nameSuggestions(merged.rows).map((n) => h('option', { value: n })));
        const rows = filterEntries(merged.rows, { types: f.types, name: f.name });
        moreBtn.hidden = !merged.more;
        note.textContent = `${rows.length} of ${merged.rows.length} loaded rows shown. The table below searches and sorts the rows loaded so far (${f.perPage} per page from the database); press "Load more" for older rows. Name and Types filter the loaded rows.`;
        if (!rows.length) { tableBox.replaceChildren(h('div', { class: 'alert alert-danger' }, 'No Data Found')); return; }
        const t = h('table', { class: 'table table-bordered table-hover table-responsive-cards', id: 'myTable' },
            h('thead', null, h('tr', null, ['Sl#', 'Date', 'Name', 'Category Name', 'Category Types', 'Amount', 'Actions'].map((x) => h('th', null, x)))),
            h('tbody', null, rows.map((r, i) => h('tr', null,
                h('td', { 'data-label': 'Sl#', 'data-order': Number(serial(r.id, i)) }, h('a', { href: '#', role: 'button', class: 'px-3 py-1 border border-info rounded text-info text-decoration-none', dataset: { act: 'show', id: r.id } }, serial(r.id, i))),
                h('td', { 'data-label': 'Date', 'data-order': r.date }, fmtDate(r.date)),
                h('td', { 'data-label': 'Name' }, r.name),
                h('td', { 'data-label': 'Category Name' }, catName[String(r.categoryId)] || ''),
                h('td', { 'data-label': 'Category Types' }, r.type),
                h('td', { 'data-label': 'Amount', 'data-order': r.amount }, String(r.amount)),
                h('td', { 'data-label': 'Actions', class: 'text-nowrap' },
                    h('a', { href: '#', role: 'button', class: 'btn btn-outline-info', dataset: { act: 'edit', id: r.id } }, 'Edit'), ' ',
                    h('button', { type: 'button', class: 'btn btn-outline-danger btn-sm', dataset: { act: 'del', id: r.id } }, h('i', { class: 'bi bi-trash' }), ' Delete'))))));
        tableBox.replaceChildren(h('div', { class: 'table-responsive' }, t));
        dataTable(t, { paging: false, perPageSelect: false, searchable: true, labels: { placeholder: 'Search loaded rows...' } }).catch(() => {});
    }
    tableBox.addEventListener('click', (ev) => { // delegated: the data table rebuilds its rows, so row listeners would be lost
        const a = ev.target.closest('[data-act]');
        if (!a) return;
        ev.preventDefault();
        const r = merged.rows.find((x) => String(x.id) === a.dataset.id);
        if (!r) return;
        if (a.dataset.act === 'show') detailModal(r); else if (a.dataset.act === 'edit') editModal(r); else del(r);
    });

    const changed = async () => { forgetLedger(); ctx.refreshShell?.(); await Promise.all([load(false), loadSummary()]); };
    async function del(r) {
        if (!(await confirmModal('This action cannot be undone.', sureText))) return;
        try { await db.remove('entry', r.id); toast('ExpenseCalculation and related data are deleted successfully!', 'success'); await changed(); } catch (e) { toast(e.message, 'danger'); }
    }

    // ---------- modals ----------
    function detailModal(r) {
        const ro = (label, v) => h('div', { class: 'col-md-3' }, h('label', { class: 'form-label' }, label), h('input', { class: 'form-control', readonly: true, value: v ?? '' }));
        const m = openModal({ title: r.name, tone: 'primary', size: 'xl', body: h('div', { class: 'row g-2' }, ro('Date', r.date), ro('Category', catName[String(r.categoryId)]), ro('Name', r.name), ro('Amount', r.amount)),
            footer: [h('button', { type: 'button', class: 'btn btn-secondary', 'data-bs-dismiss': 'modal' }, 'Close'), h('button', { type: 'button', class: 'btn btn-outline-info', onclick: () => { m.close(); editModal(r); } }, 'Edit')] });
    }

    const used = () => merged.rows.map((r) => r.account).filter(Boolean);
    const accountOptions = () => [...rankedAccounts(used()).map((k) => [k, M.ACCOUNTS[k]]), ['', 'No cash account']];
    const typeOptions = () => [['WIDROWS', HANDCASH_TYPES.WIDROWS], ['SAVE', HANDCASH_TYPES.SAVE]];
    const catOptions = (blank) => [['', blank], ...cats.map((c) => [c.id, c.name])];

    function editModal(r) {
        const date = h('input', { type: 'date', class: 'form-control', value: r.date, required: true });
        const cat = sel(catOptions('Select Category'), r.categoryId), name = h('input', { type: 'text', class: 'form-control', list: 'dl_entry_names', autocomplete: 'off', maxlength: 191, value: r.name, required: true });
        const amount = moneyInput({ value: r.amount, required: true });
        const acc = sel(accountOptions(), r.account || ''), dir = sel(typeOptions(), r.cashType || DIRECTION[r.type]);
        const err = h('div');
        const form = h('form', { onsubmit: async (ev) => {
            ev.preventDefault();
            const row = editRow(r, { date: date.value, categoryId: cat.value, name: name.value, amount: moneyValue(amount), account: acc.value, cashType: dir.value }, cats);
            const bad = !cat.value ? 'Choose a category.' : M.invalid('entry', row);
            if (bad) return err.replaceChildren(alertBox(bad));
            try { await db.save('entry', row); m.close(); toast('ExpenseCalculation and related data are updated successfully!', 'success'); await changed(); } catch (e) { err.replaceChildren(alertBox(e.message)); }
        } }, err,
        h('div', { class: 'row g-2 align-items-end' }, h('div', { class: 'col-md-3' }, field('Date', date)), h('div', { class: 'col-md-3' }, field('Category', cat)), h('div', { class: 'col-md-3' }, field('Name', name)), h('div', { class: 'col-md-3' }, field('Amount', amount)),
            h('div', { class: 'col-md-3' }, field('HandCash Types', dir)), h('div', { class: 'col-md-3' }, field('Cash Rules', acc))),
        h('div', { class: 'mt-3 text-center' }, h('button', { type: 'submit', class: 'btn btn-primary px-4' }, 'Save')));
        const m = openModal({ title: 'Data Edit', tone: 'primary', size: 'xl', body: form });
    }

    function createModal() {
        const body = h('div'), err = h('div');
        const rowsEl = [];
        const addRow = () => {
            const date = h('input', { type: 'date', class: 'form-control', value: today });
            const cat = sel(catOptions('Select Category'), '');
            const name = h('input', { type: 'text', class: 'form-control', list: 'dl_entry_names', autocomplete: 'off', placeholder: 'Name' });
            const amount = moneyInput({});
            const dir = sel(typeOptions(), 'WIDROWS');
            const acc = sel(accountOptions(), accountOptions()[0][0]);
            // Income categories bring the money in: follow the category unless the owner changes the direction afterwards.
            cat.addEventListener('change', () => { const c = cats.find((x) => String(x.id) === cat.value); if (c) dir.value = DIRECTION[c.type]; });
            const el = h('div', { class: 'row g-2 align-items-end mt-1' },
                ...[['Date', date], ['Category', cat], ['Name', name], ['Amount', amount], ['HandCash Types', dir], ['Cash Rules', acc]].map(([l, i]) => h('div', { class: 'col-md-2' }, rowsEl.length ? i : field(l, i))));
            rowsEl.push({ el, date, cat, name, amount, dir, acc });
            body.append(el);
        };
        addRow();
        const submit = h('button', { type: 'submit', class: 'btn btn-primary px-4' }, 'Create');
        const form = h('form', { onsubmit: async (ev) => {
            ev.preventDefault();
            const raw = rowsEl.map((r) => ({ date: r.date.value, categoryId: r.cat.value, name: r.name.value, amountText: r.amount.value.trim(), amount: moneyValue(r.amount), cashType: r.dir.value, account: r.acc.value }));
            const { rows, errors } = createRows(raw, cats);
            if (errors.length) return err.replaceChildren(errorList(errors));
            submit.disabled = true;
            const done = [], failed = [];
            for (const { index, row } of rows) { // one save per row; a failed row stays in the form so a retry does not duplicate the others
                try { await db.save('entry', row); done.push(index); } catch (e) { failed.push(`Row ${index + 1}: ${e.message}`); }
            }
            submit.disabled = false;
            if (done.length) { done.forEach((i) => rowsEl[i].el.remove()); await changed(); }
            if (failed.length) return err.replaceChildren(errorList([`Saved ${done.length} of ${rows.length} rows. These were not saved:`, ...failed]));
            m.close();
            toast('ExpenseCalculation and related data are added successfully!', 'success');
        } }, err, body,
        h('div', { class: 'mt-3' },
            h('button', { type: 'button', class: 'btn btn-sm btn-outline-primary me-2', onclick: addRow }, h('i', { class: 'bi bi-plus-lg' }), ' Add Field'),
            h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger', onclick: () => { if (rowsEl.length > 1) rowsEl.pop().el.remove(); } }, h('i', { class: 'bi bi-dash-lg' }), ' Remove Field')),
        h('div', { class: 'mt-4 text-center' }, submit));
        const m = openModal({ title: 'Data Entry', tone: 'primary', size: 'xl', body: form });
    }

    // ---------- filter card ----------
    const typesF = sel([['INCOME', 'INCOME'], ['EXPENSE', 'EXPENSE']], '', { multiple: true, size: 2 });
    const catF = sel(cats.map((c) => [c.id, c.name]), '', { multiple: true, size: 4 });
    const nameF = h('input', { type: 'text', class: 'form-control', list: 'dl_entry_names', autocomplete: 'off', placeholder: 'Search name...', value: f.name, oninput: (ev) => { f.name = ev.target.value; draw(); } });
    const fromF = h('input', { type: 'date', class: 'form-control', value: f.from, max: today });
    const toF = h('input', { type: 'date', class: 'form-control', value: f.to, max: today });
    const perF = sel([[25, '25'], [50, '50'], [100, '100']], 50);
    const picked = (s) => [...s.selectedOptions].map((o) => o.value);
    typesF.addEventListener('change', () => { f.types = picked(typesF); draw(); });
    const search = () => { f.categoryIds = picked(catF); f.types = picked(typesF); f.from = fromF.value; f.to = toF.value; f.perPage = Number(perF.value); load(false); };
    const reset = () => { typesF.selectedIndex = -1; [...catF.options].forEach((o) => { o.selected = false; }); Object.assign(f, { types: [], categoryIds: [], name: '', from: mf, to: mt, perPage: 50 }); nameF.value = ''; fromF.value = mf; toF.value = mt; perF.value = '50'; load(false); };
    const filterCard = h('div', { class: 'card mb-3 no-print' }, h('div', { class: 'card-body' }, h('form', { class: 'row g-2 align-items-end', onsubmit: (ev) => { ev.preventDefault(); search(); } },
        h('div', { class: 'col-md-2' }, h('label', { class: 'form-label small mb-1' }, 'Types'), typesF),
        h('div', { class: 'col-md-3' }, h('label', { class: 'form-label small mb-1' }, 'Category'), catF),
        h('div', { class: 'col-md-2' }, h('label', { class: 'form-label small mb-1' }, 'Name'), nameF),
        h('div', { class: 'col-md-2' }, h('label', { class: 'form-label small mb-1' }, 'Start Date'), fromF),
        h('div', { class: 'col-md-2' }, h('label', { class: 'form-label small mb-1' }, 'End Date'), toF),
        h('div', { class: 'col-md-1' }, h('label', { class: 'form-label small mb-1' }, 'Per page'), perF),
        h('div', { class: 'col-12 d-flex flex-wrap gap-2 justify-content-md-end' },
            h('button', { type: 'submit', class: 'btn btn-outline-info' }, h('i', { class: 'bi bi-search' }), ' Search'),
            h('button', { type: 'button', class: 'btn btn-outline-danger', onclick: reset }, h('i', { class: 'bi bi-arrow-counterclockwise' }), ' Reset'),
            h('button', { type: 'button', class: 'btn btn-outline-secondary', onclick: () => window.print() }, h('i', { class: 'bi bi-printer' }), ' Print / PDF')),
        h('div', { class: 'col-12 small text-muted' }, 'Dates default to this month; Excel / PDF / Word buttons above the table download the rows on screen.'))));

    el.replaceChildren(filterCard, summary, h('div', { class: 'card' }, h('div', { class: 'card-body' }, region, moreBtn, note)), names);
    drawSummary();
    load(false);
    loadSummary().catch((e) => toast(e.message, 'danger'));
    if (params.open === 'entry') createModal();
}
