// Invoice / bill / cash memo form: port of backend/ventures/invoice_form.blade.php + VentureBillingController create/edit/store/update.
// Route #/ventures-invoice?venture=..  |  ?schedule=<id> (bill from a reminder)  |  ?from=<id> (copy)  |  ?id=<id> (edit).
import { h, spinner, field, errorList, confirmModal } from '../ui.js';
import * as V from '../data/ventures.js';
import { draft, fmt2 } from './ventures-logic.js';

const icon = (c) => h('i', { class: `bi ${c}`, 'aria-hidden': 'true' });

export async function render(el, { M, params, navigate, toast }) {
    el.append(spinner());
    const today = M.today(), { invoices, schedules } = await V.load();
    const existing = params.id ? invoices.find((i) => i.id === params.id) : null;
    if (params.id && !existing) { el.replaceChildren(h('div', { class: 'alert alert-warning' }, 'This invoice was not found.', ' ', h('a', { href: '#/ventures' }, 'Back'))); return; }
    const schedule = params.schedule ? schedules.find((s) => s.id === params.schedule) : null, copy = params.from ? invoices.find((i) => i.id === params.from) : null;
    const inv = existing ?? draft({ schedule, copy, venture: params.venture in V.VENTURES ? params.venture : 'freelance', today, number: await V.nextNumber(today) });
    const clients = [...new Set(invoices.map((i) => i.client))].sort();
    const f = {
        venture: h('select', { class: 'form-select', id: 'iv_venture' }, Object.entries(V.VENTURES).map(([k, v]) => h('option', { value: k, selected: inv.venture === k }, v.label))),
        type: h('select', { class: 'form-select', id: 'iv_type' }, V.TYPES.map((t) => h('option', { selected: inv.type === t }, t))),
        number: h('input', { class: 'form-control', id: 'iv_number', value: inv.number, required: true, maxlength: 32 }),
        client: h('input', { class: 'form-control text-uppercase', id: 'iv_client', list: 'ivClients', value: inv.client, required: true, maxlength: 120 }),
        billTo: h('textarea', { class: 'form-control', id: 'iv_billto', rows: 3, placeholder: 'Company name, email, address' }, inv.billTo ?? ''),
        date: h('input', { type: 'date', class: 'form-control', id: 'iv_date', value: inv.date, required: true }), due: h('input', { type: 'date', class: 'form-control', id: 'iv_due', value: inv.dueDate ?? '' }),
        account: h('select', { class: 'form-select', id: 'iv_account' }, Object.entries(M.ACCOUNTS).map(([k, v]) => h('option', { value: k, selected: k === 'CITY_BANK' }, v))),
        notes: h('textarea', { class: 'form-control', id: 'iv_notes', rows: 2 }, inv.notes ?? ''),
    };
    const memo = h('div', { class: 'col-12 col-md-6 d-none' }, field('Received into', f.account, 'A cash memo is paid on the spot: saving it also adds the income to this account.'));
    const total = h('td', { class: 'text-end', id: 'total' }), body = h('tbody');
    const lineRows = [];
    const recalc = () => {
        let sum = 0;
        for (const l of lineRows) { const a = (parseFloat(l.qty.value) || 0) * (parseFloat(l.rate.value) || 0); l.amount.textContent = fmt2(a); sum += a; }
        total.textContent = `${fmt2(sum)} Tk`;
    };
    const addLine = (it = { description: '', period: '', qty: 1, rate: '' }) => {
        const l = { description: h('textarea', { rows: 2, class: 'form-control form-control-sm', 'aria-label': 'Description' }, it.description ?? ''), period: h('input', { class: 'form-control form-control-sm', 'aria-label': 'Period', value: it.period ?? '' }),
            qty: h('input', { type: 'number', min: 0, step: 'any', class: 'form-control form-control-sm text-end', 'aria-label': 'Quantity', value: it.qty ?? 1 }), rate: h('input', { type: 'number', step: 'any', class: 'form-control form-control-sm text-end', 'aria-label': 'Rate', value: it.rate ?? '' }), amount: h('td', { class: 'text-end' }) };
        const tr = h('tr', null, h('td', null, l.description), h('td', null, l.period), h('td', null, l.qty), h('td', null, l.rate), l.amount,
            h('td', null, h('button', { type: 'button', class: 'btn btn-sm btn-outline-danger', 'aria-label': 'Remove line', onclick: () => { if (lineRows.length > 1) { lineRows.splice(lineRows.indexOf(l), 1); tr.remove(); recalc(); } } }, icon('bi-x-lg'))));
        tr.addEventListener('input', recalc);
        lineRows.push(l); body.append(tr); recalc();
    };
    (inv.items.length ? inv.items : [undefined]).forEach(addLine);
    const toggle = () => memo.classList.toggle('d-none', f.type.value !== 'Cash memo' || !!existing);
    f.type.addEventListener('change', toggle); toggle();
    const errs = h('div');
    const save = h('button', { type: 'submit', class: 'btn btn-primary' }, icon('bi-check-lg'), ' Save & view');
    const form = h('form', { novalidate: true },
        h('div', { class: 'card mb-3' }, h('div', { class: 'card-body row g-3' },
            h('div', { class: 'col-6 col-md-3' }, field('From', f.venture)), h('div', { class: 'col-6 col-md-3' }, field('Document', f.type)), h('div', { class: 'col-6 col-md-3' }, field('Number', f.number)),
            h('div', { class: 'col-6 col-md-3' }, field('Client (tag)', f.client), h('datalist', { id: 'ivClients' }, clients.map((c) => h('option', { value: c })))),
            h('div', { class: 'col-12 col-md-6' }, field('Bill to (as printed)', f.billTo)), h('div', { class: 'col-6 col-md-3' }, field('Date', f.date)), h('div', { class: 'col-6 col-md-3' }, field('Pay by', f.due)), memo)),
        h('div', { class: 'card mb-3' }, h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between align-items-center' }, h('span', null, 'Lines ', h('span', { class: 'small text-muted' }, '(a negative rate is a discount)')),
            h('button', { type: 'button', class: 'btn btn-outline-primary btn-sm', onclick: () => addLine() }, icon('bi-plus-lg'), ' Line')),
            h('div', { class: 'card-body' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mb-0', style: 'min-width:720px' },
                h('thead', { class: 'table-light' }, h('tr', null, h('th', null, 'Description'), h('th', { style: 'width:160px' }, 'Period'), h('th', { style: 'width:80px' }, 'Qty'), h('th', { style: 'width:130px' }, 'Rate (Tk)'), h('th', { class: 'text-end', style: 'width:120px' }, 'Amount'), h('th', { style: 'width:40px' }))),
                body, h('tfoot', null, h('tr', { class: 'fw-bold' }, h('td', { colspan: 4, class: 'text-end' }, 'Total'), total, h('td'))))))),
        h('div', { class: 'card mb-3' }, h('div', { class: 'card-body' }, field('Note', f.notes))),
        errs, h('div', { class: 'd-flex justify-content-end' }, save));
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        errs.replaceChildren();
        const r = { id: existing?.id, venture: f.venture.value, type: f.type.value, number: f.number.value, client: f.client.value, billTo: f.billTo.value || null, date: f.date.value, dueDate: f.due.value || null, notes: f.notes.value || null,
            scheduleId: inv.scheduleId ?? null, account: f.account.value, items: lineRows.map((l) => ({ description: l.description.value, period: l.period.value, qty: l.qty.value === '' ? 1 : Number(l.qty.value), rate: l.rate.value === '' ? 0 : Number(l.rate.value) })) };
        const memoNow = !existing && r.type === 'Cash memo';
        if (!await confirmModal(memoNow ? `Save this cash memo? It also adds the income to ${M.ACCOUNTS[r.account]}.` : `Save ${r.type} ${r.number}?`, { title: 'Save', ok: 'Save' })) return;
        save.disabled = true;
        try { const id = await V.saveInvoice(r); toast(`${r.type} ${r.number} saved.`, 'success'); navigate(`#/ventures-print?id=${id}`); } catch (e) { errs.replaceChildren(errorList([e.message])); save.disabled = false; }
    });
    el.replaceChildren(h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
        h('div', null, h('h2', { class: 'h4 mb-0' }, existing ? `Edit ${inv.type} ${inv.number}` : 'New invoice / bill / cash memo'), schedule ? h('div', { class: 'small text-muted' }, `From the bill reminder "${schedule.title}": saving moves the reminder to its next date.`) : null),
        h('a', { href: `#/ventures?venture=${inv.venture}`, class: 'btn btn-outline-secondary btn-sm' }, icon('bi-arrow-left'), ' Back')), form);
    recalc();
}
