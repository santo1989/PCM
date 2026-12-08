// Cash & Accounts: the Laravel handCashes pages (balance tables, filters, transactions, create / transfer / edit).
import { h, spinner, field, moneyInput, moneyValue, confirmModal, openModal, dataTable, alertBox, errorList } from '../ui.js';
import { transferRow, cashRow } from './accounts-logic.js';
import { HANDCASH_TYPES, n2, fmtDate, rankedAccounts, nameSuggestions, mergeStreams, summarize, ledgerRows, filterLedger } from './money-logic.js';

const sel = (options, value, attrs = {}) => h('select', { class: 'form-select', ...attrs }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, t)));
const picked = (s) => [...s.selectedOptions].map((o) => o.value);
const PAGE = 50;

export async function render(el, ctx) {
    const { db, M, toast, params } = ctx;
    el.append(spinner());
    const mode = (await db.settings()).periodMode;
    const today = M.today();
    const [mf, mt] = M.currentMonth(mode);
    const f = { from: '', to: '', name: '', types: [], rules: [] };
    let streams = [], merged = { rows: [], more: false, advance: [] }, busy = false;
    const balBox = h('div', { class: 'card-body', id: 'balance-summary' });
    const listBox = h('div'), moreBtn = h('button', { class: 'btn btn-outline-primary w-100 my-3 no-print', type: 'button', hidden: true, onclick: () => load(true) }, 'Load more');
    const note = h('div', { class: 'small text-muted no-print' }), names = h('datalist', { id: 'dl_cash_names' });
    const accOpts = () => rankedAccounts(merged.rows.map((r) => r.account)).map((k) => [k, M.ACCOUNTS[k]]);
    const typeOpts = (first) => (first === 'SAVE' ? [['SAVE', HANDCASH_TYPES.SAVE], ['WIDROWS', HANDCASH_TYPES.WIDROWS]] : [['WIDROWS', HANDCASH_TYPES.WIDROWS], ['SAVE', HANDCASH_TYPES.SAVE]]);

    const tbl = (head, rows) => h('table', { class: 'table table-bordered table-hover' }, h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c, i) => h(i === 0 && r.th ? 'th' : 'td', null, c))))));
    async function drawBalances() {
        const bal = await db.balances(), s = summarize(bal), dash = '-';
        const list = (keys) => keys.map((k) => [M.ACCOUNTS[k], n2(bal[k] || 0)]);
        const MOB = ['MOBILE_BKASH', 'MOBILE_ROCKET', 'MOBILE_NAGAD'], BANK = ['CITY_BANK', 'CITY_BANK_ISLAMIC', 'SONALI_BANK_GULSHAN', 'SONALI_BANK_TONGI', 'DBBL', 'PBL', 'FD', 'DPS', 'ISLAMIC_DPS', 'INVESTMENT'];
        const col = (...c) => h('div', { class: 'col-md-3' }, c);
        balBox.replaceChildren(
            h('div', { class: 'd-none d-print-block text-center mb-3' }, h('h3', { class: 'mb-0' }, 'Hand Cash Balance Summary'), h('div', { class: 'small text-muted' }, 'Balance period: All Time')),
            h('div', { class: 'row justify-content-center text-center' },
                col(h('h4', null, 'Mobile Cash'), tbl(['Account', 'Balence'], [...list(MOB), ['Total', n2(s.mobile)]]),
                    h('h4', null, 'Credit Card'), tbl(['Credit pay', 'Borrow'], [[dash, dash], ['Card Balance', n2(s.card)]])),
                col(h('h4', null, 'Loan To Other ( Receivable by Me )'), tbl(['Balence'], [[n2(s.loan)]]),
                    h('h4', null, 'My Loan ( Need to Paid by Me )'), tbl(['Name', 'Pay', 'Borrow', 'Balance'], [['My Loan', dash, dash, n2(s.myLoan)], ['DPS Loan', dash, dash, n2(s.dpsLoan)]])),
                col(h('h6', null, 'Bank Savings / Investment in Dhaka Stock Exchanges / DPS / FD Cash Details'), tbl(['Account', 'Balence'], [...list(BANK), ['Total', n2(s.bank)]])),
                col(h('h4', null, 'Cash in Hand'), tbl(['Cash', 'Balence'], [['Locker Cash Balence', n2(s.cash)], ['Peti Cash Balance', n2(s.peti)]]),
                    h('h4', { class: 'pt-2' }, 'Total Balence'), tbl(['Type', 'Balence'], [['Net Cash', n2(s.hands)], ['Gross Cash', n2(s.total)]]))));
    }

    async function page(s) {
        const a = { from: f.from || mf, to: f.to || mt, limit: PAGE, after: s.last || undefined };
        const rows = await db.list(s.kind, a);
        s.rows = s.rows.concat(s.kind === 'entry' ? rows.filter((r) => r.account) : rows); s.more = rows.length === PAGE; s.last = rows.at(-1) || s.last;
    }
    async function load(append) {
        if (busy) return;
        busy = true; moreBtn.disabled = true;
        try {
            if (!append) { streams = ['cash', 'transfer', 'entry'].map((kind) => ({ kind, rows: [], more: true, last: null })); await Promise.all(streams.map(page)); } else await Promise.all(merged.advance.map(page));
            const by = (k) => streams.find((s) => s.kind === k).rows;
            const all = ledgerRows({ cash: by('cash'), transfers: by('transfer'), entries: by('entry') });
            const m = mergeStreams(streams.map((s) => ({ ...s, rows: s.rows }))); // paging window decided on the raw streams
            merged = { rows: all.filter((r) => !m.more || r.date >= m.rows.at(-1)?.date), more: m.more, advance: m.advance };
            draw();
        } catch (e) { toast(e.message, 'danger'); } finally { busy = false; moreBtn.disabled = false; }
    }
    const changed = async () => { ctx.refreshShell?.(); await Promise.all([drawBalances(), load(false)]); };

    function draw() {
        names.replaceChildren(...nameSuggestions(merged.rows).map((n) => h('option', { value: n })));
        const rows = filterLedger(merged.rows, f);
        moreBtn.hidden = !merged.more;
        note.textContent = `${rows.length} of ${merged.rows.length} loaded rows shown, from ${fmtDate(f.from || mf)} to ${fmtDate(f.to || mt)}. The Laravel "show all" table is paged here: ${PAGE} rows per database page, searched and sorted in the browser; press "Load more" for older rows.`;
        if (!rows.length) { listBox.replaceChildren(h('div', { class: 'alert alert-danger' }, 'No Data Found')); return; }
        const t = h('table', { class: 'table table-bordered table-hover' }, h('thead', null, h('tr', null, ['Sl#', 'Date', 'Name', 'Types', 'Rules', 'Amount', 'Actions'].map((x) => h('th', null, x)))),
            h('tbody', null, rows.map((r, i) => h('tr', null, h('td', null, i + 1), h('td', { 'data-order': r.date }, fmtDate(r.date)), h('td', null, r.name), h('td', null, r.type), h('td', null, M.ACCOUNTS[r.account] || r.account),
                h('td', { 'data-order': r.amount }, String(r.amount)),
                h('td', { class: 'text-nowrap' }, r.kind === 'entry' ? h('a', { class: 'btn btn-outline-info btn-sm', href: `#/entries?q=${encodeURIComponent(r.name)}` }, 'In Income & Expenses') : [
                    h('a', { href: '#', role: 'button', class: 'btn btn-outline-info btn-sm', dataset: { act: 'edit', id: r.id } }, 'Edit'), ' ',
                    h('button', { type: 'button', class: 'btn btn-outline-danger btn-sm', dataset: { act: 'del', id: r.id } }, h('i', { class: 'bi bi-trash' }), ' Delete')])))));
        listBox.replaceChildren(h('div', { class: 'table-responsive' }, t));
        dataTable(t, { paging: false, perPageSelect: false, labels: { placeholder: 'Search loaded rows...' } }).catch(() => {});
    }
    listBox.addEventListener('click', async (ev) => {
        const a = ev.target.closest('[data-act]');
        if (!a) return;
        ev.preventDefault();
        const r = merged.rows.find((x) => x.id === a.dataset.id);
        if (!r) return;
        if (a.dataset.act === 'edit') return r.kind === 'cash' ? cashModal(r.src) : transferModal(r.src);
        const what = r.kind === 'transfer' ? 'This removes both halves of the transfer. This action cannot be undone.' : 'This action cannot be undone.';
        if (!(await confirmModal(what, { title: 'Are you sure?', ok: 'Yes, delete it!', danger: true }))) return;
        try { await db.remove(r.kind, r.src.id); toast('HandCash and related data are deleted successfully!', 'success'); await changed(); } catch (e) { toast(e.message, 'danger'); }
    });

    // ---------- modals (create/edit of the Laravel create.blade, edit.blade and transfer.blade) ----------
    function cashModal(r) {
        const body = h('div'), err = h('div'), rows = [];
        const addRow = (v = {}) => {
            const date = h('input', { type: 'date', class: 'form-control', value: v.date || today }), name = h('input', { type: 'text', class: 'form-control', list: 'dl_cash_names', autocomplete: 'off', maxlength: 191, placeholder: 'HandCash Name', value: v.name || '' });
            const amount = moneyInput({ value: v.amount ?? '' }), type = sel(typeOpts('SAVE'), v.type || 'SAVE'), acc = sel(accOpts(), v.account || accOpts()[0][0]);
            const row = h('div', { class: 'row g-2 align-items-end mt-1' }, [['Date', date], ['HandCash Name', name], ['Amount', amount], ['HandCash Types', type], ['Cash Rules', acc]].map(([l, i]) => h('div', { class: 'col-md-2' }, rows.length ? i : field(l, i))));
            rows.push({ row, date, name, amount, type, acc }); body.append(row);
        };
        addRow(r || {});
        const form = h('form', { onsubmit: async (ev) => {
            ev.preventDefault();
            const todo = rows.filter((x) => x.amount.value.trim() !== '');
            if (!todo.length) return err.replaceChildren(alertBox('All fields are null, Please fill up at least one field'));
            const bad = [], good = [];
            todo.forEach((x, i) => {
                const row = cashRow({ id: r?.id, date: x.date.value, name: x.name.value.trim().toUpperCase(), account: x.acc.value, type: x.type.value, amount: moneyValue(x.amount) });
                const e = M.invalid('cash', row);
                if (e) bad.push(`Row ${i + 1}: ${e}`); else good.push([x, row]);
            });
            if (bad.length) return err.replaceChildren(errorList(bad));
            const fail = []; let ok = 0;
            for (const [x, row] of good) { try { await db.save('cash', row); ok++; x.row.remove(); } catch (e) { fail.push(`${row.name}: ${e.message}`); } }
            if (ok) await changed();
            if (fail.length) return err.replaceChildren(errorList([`Saved ${ok} of ${good.length} rows. These were not saved:`, ...fail]));
            m.close(); toast(`HandCash and related data are ${r ? 'updated' : 'added'} successfully!`, 'success');
        } }, err, body, r ? null : h('div', { class: 'mt-3' }, h('button', { type: 'button', class: 'btn btn-sm btn-outline-primary me-2', onclick: () => addRow() }, h('i', { class: 'bi bi-plus-lg' }), ' Add'),
            h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger', onclick: () => { if (rows.length > 1) rows.pop().row.remove(); } }, h('i', { class: 'bi bi-dash-lg' }), ' Remove')),
        h('div', { class: 'mt-3 text-end' }, h('button', { type: 'button', class: 'btn btn-outline-secondary me-2', 'data-bs-dismiss': 'modal' }, 'Cancel'), h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save')));
        const m = openModal({ title: r ? 'Edit HandCash Information' : 'Create HandCash', tone: 'primary', size: 'xl', body: form });
    }

    function transferModal(r) {
        const date = h('input', { type: 'date', class: 'form-control', value: r?.date || today }), name = h('input', { type: 'text', class: 'form-control', list: 'dl_cash_names', autocomplete: 'off', maxlength: 191, value: r?.name || '' });
        const amount = moneyInput({ value: r?.amount ?? '' });
        const t1 = sel(typeOpts('WIDROWS'), 'WIDROWS'), t2 = sel(typeOpts('SAVE'), 'SAVE');
        const a1 = sel(accOpts(), r?.from || accOpts()[0][0]), a2 = sel(accOpts(), r?.to || accOpts()[1][0]);
        // The two types are opposites: money leaving one account lands in the other (transfer.blade).
        t1.addEventListener('change', () => { t2.value = t1.value === 'SAVE' ? 'WIDROWS' : 'SAVE'; }); t2.addEventListener('change', () => { t1.value = t2.value === 'SAVE' ? 'WIDROWS' : 'SAVE'; });
        const err = h('div');
        const form = h('form', { onsubmit: async (ev) => {
            ev.preventDefault();
            const [from, to] = t1.value === 'WIDROWS' ? [a1.value, a2.value] : [a2.value, a1.value];
            const amt = moneyValue(amount);
            if (!(amt > 0)) return err.replaceChildren(alertBox('The amount must be greater than 0.'));
            const row = transferRow({ id: r?.id, date: date.value, name: name.value.trim().toUpperCase(), from, to, amount: amt });
            const bad = M.invalid('transfer', row);
            if (bad) return err.replaceChildren(alertBox(bad));
            try { await db.save('transfer', row); m.close(); toast(`HandCash and related data are ${r ? 'updated' : 'added'} successfully!`, 'success'); await changed(); } catch (e) { err.replaceChildren(alertBox(e.message)); }
        } }, err,
        h('div', { class: 'row' }, h('div', { class: 'col-md-4' }, field('Date', date)), h('div', { class: 'col-md-5' }, field('Transfer Description', name)), h('div', { class: 'col-md-3' }, field('Amount', amount))),
        h('div', { class: 'row' }, h('div', { class: 'col-md-3' }, field('From: Type', t1)), h('div', { class: 'col-md-3' }, field('From: Account', a1)), h('div', { class: 'col-md-3' }, field('To: Type', t2)), h('div', { class: 'col-md-3' }, field('To: Account', a2))),
        h('div', { class: 'text-end' }, h('button', { type: 'button', class: 'btn btn-outline-secondary me-2', 'data-bs-dismiss': 'modal' }, 'Cancel'), h('button', { type: 'submit', class: 'btn btn-primary' }, 'Save')));
        const m = openModal({ title: 'Transfer HandCash', tone: 'primary', size: 'xl', body: form });
    }

    // ---------- filter card ----------
    const fromF = h('input', { type: 'date', class: 'form-control', max: today, value: f.from }), toF = h('input', { type: 'date', class: 'form-control', max: today, value: f.to });
    const nameF = h('input', { type: 'text', class: 'form-control', list: 'dl_cash_names', placeholder: 'Search name...', oninput: (ev) => { f.name = ev.target.value; draw(); } });
    const typeF = sel([['SAVE', 'Savings'], ['WIDROWS', 'Withdraws']], '', { multiple: true, size: 2 }), ruleF = sel(Object.entries(M.ACCOUNTS), '', { multiple: true, size: 4 });
    typeF.addEventListener('change', () => { f.types = picked(typeF); draw(); }); ruleF.addEventListener('change', () => { f.rules = picked(ruleF); draw(); });
    const go = () => { f.from = fromF.value; f.to = toF.value; load(false); };
    const clear = () => { fromF.value = toF.value = nameF.value = ''; [typeF, ruleF].forEach((s) => [...s.options].forEach((o) => { o.selected = false; })); Object.assign(f, { from: '', to: '', name: '', types: [], rules: [] }); load(false); };
    const col2 = (l, i, c = 'col-md-2') => h('div', { class: c }, h('label', { class: 'form-label small mb-1' }, l), i);
    const top = h('div', { class: 'card mb-4 no-print' },
        h('div', { class: 'card-header' }, h('button', { type: 'button', class: 'btn btn-outline-dark me-2', onclick: () => cashModal(null) }, h('i', { class: 'bi bi-plus-lg' }), ' Create'), h('button', { type: 'button', class: 'btn btn-outline-primary', onclick: () => transferModal(null) }, h('i', { class: 'bi bi-arrow-left-right' }), ' Transfer')),
        h('div', { class: 'card-body' }, h('form', { class: 'row g-2 align-items-end', onsubmit: (ev) => { ev.preventDefault(); go(); } },
            col2('Txn Start', fromF), col2('Txn End', toF), col2('Name', nameF), col2('Type', typeF), col2('Rules', ruleF, 'col-md-4'),
            h('div', { class: 'col-12 d-flex flex-wrap gap-2 justify-content-md-end' },
                h('button', { type: 'submit', class: 'btn btn-outline-info' }, h('i', { class: 'bi bi-filter' }), ' Filter / Search'),
                h('button', { type: 'button', class: 'btn btn-outline-danger', onclick: clear }, h('i', { class: 'bi bi-x-circle' }), ' Clear'),
                h('button', { type: 'button', class: 'btn btn-outline-secondary', onclick: () => window.print() }, h('i', { class: 'bi bi-printer' }), ' Print / PDF')),
            h('div', { class: 'col-12 small text-muted' }, 'Balances are all-time account balances. Txn Start/End, Name, Type and Rules scope the "All Cash Handlings" table (this month when no dates are given). Excel / PDF / Word buttons above download what is on screen.'))));

    el.replaceChildren(top, h('div', { dataset: { exportRegion: '' } }, h('div', { 'data-export-bar': '' }, ''),
        h('div', { class: 'card' }, balBox, h('div', { class: 'card-header text-center' }, h('h4', { class: 'mb-0' }, 'All Cash Handlings')), h('div', { class: 'card-body' }, listBox, moreBtn, note))), names);
    await Promise.all([drawBalances(), load(false)]);
    if (params.open === 'cash') cashModal(null); else if (params.open === 'transfer') transferModal(null);
}
