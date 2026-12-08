// Printable invoice / bill / cash memo with the venture's letterhead + "record a payment received".
// Port of backend/ventures/invoice_print.blade.php. Route #/ventures-print?id=<invoice id>. Print = browser Print / Save as PDF.
import { h, spinner, confirmModal } from '../ui.js';
import * as V from '../data/ventures.js';
import { ventureProfile } from '../data/prefs.js';
import { fmt2, dmy, printDate, slashDate, money, lineMoney, lineAmount } from './ventures-logic.js';

const CSS = `.inv-sheet{--ink:#111827;--muted:#6b7280;--line:#d1d5db;--brand:#4f46e5;background:#fff;color:var(--ink);max-width:820px;margin:16px auto;padding:40px 44px;box-shadow:0 2px 12px rgba(0,0,0,.08);font:14px/1.45 "Segoe UI",Roboto,Arial,sans-serif}
.inv-sheet h1{margin:0 0 18px;font-size:30px;letter-spacing:.04em;color:var(--brand);text-transform:uppercase}.inv-sheet .row2{display:flex;flex-wrap:wrap;gap:24px;justify-content:space-between}
.inv-sheet .muted{color:var(--muted)}.inv-sheet .pre{white-space:pre-line}.inv-sheet table{width:100%;border-collapse:collapse;margin-top:18px}.inv-sheet th,.inv-sheet td{border:1px solid var(--line);padding:7px 9px;vertical-align:top}
.inv-sheet th{background:#f9fafb;font-size:12px;text-transform:uppercase;letter-spacing:.04em;text-align:left}.inv-sheet .num{text-align:right;white-space:nowrap}.inv-sheet .total td{font-weight:700;background:#f9fafb}
.inv-sheet .stamp{display:inline-block;border:2px solid;padding:2px 10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em}.inv-sheet .Paid{color:#15803d}.inv-sheet .Overdue{color:#b91c1c}.inv-sheet .Due,.inv-sheet .Partly{color:#b45309}
@media(max-width:600px){.inv-sheet{padding:22px 16px;margin:8px}.inv-sheet h1{font-size:24px}.inv-sheet th,.inv-sheet td{padding:5px;font-size:12.5px}}
@media print{.inv-sheet{box-shadow:none;margin:0;max-width:none;padding:0}}`;

export async function render(el, { M, params, toast, navigate, refreshShell }) {
    el.append(spinner());
    const today = M.today(), all = await V.invoices(null, today), row = all.find((i) => i.invoice.id === params.id);
    if (!row) { el.replaceChildren(h('div', { class: 'alert alert-warning' }, 'This invoice was not found. ', h('a', { href: '#/ventures' }, 'Back to Freelance & Business'))); return; }
    const inv = row.invoice, { paid, due, status } = row, memo = inv.type === 'Cash memo', profile = await ventureProfile(inv.venture);
    const pre = (t, cls = '') => h('div', { class: `pre ${cls}` }, t);

    const date = h('input', { type: 'date', class: 'form-control form-control-sm', value: today, required: true }), amount = h('input', { type: 'number', min: 0.01, step: 'any', class: 'form-control form-control-sm', value: due, required: true });
    const account = h('select', { class: 'form-select form-select-sm' }, Object.entries(M.ACCOUNTS).map(([k, v]) => h('option', { value: k, selected: k === 'CITY_BANK' }, v)));
    const pay = !memo && due > 0 ? h('form', { class: 'card card-body mb-3 no-print', novalidate: true, onsubmit: async (ev) => {
        ev.preventDefault();
        const a = Number(amount.value);
        if (!(a > 0)) return toast('Amount must be more than 0.', 'warning');
        if (!await confirmModal(`Record a payment of ${M.tk(a)} received into ${M.ACCOUNTS[account.value]}? This also adds an income entry.`, { title: 'Payment received', ok: 'Save payment' })) return;
        try { await V.payInvoice(inv.id, { date: date.value, amount: a, account: account.value }); toast(`Payment of ${M.tk(a)} recorded against ${inv.number}.`, 'success'); refreshShell(); navigate(`#/ventures-print?id=${inv.id}&r=${Date.now()}`); } catch (e) { toast(e.message, 'danger'); }
    } }, h('strong', { class: 'mb-2' }, `Record a payment received (Tk ${fmt2(due)} still due)`),
        h('div', { class: 'row g-2 align-items-end' }, h('div', { class: 'col-6 col-md-3' }, h('label', { class: 'form-label small mb-0' }, 'Date', date)), h('div', { class: 'col-6 col-md-3' }, h('label', { class: 'form-label small mb-0' }, 'Amount', amount)),
            h('div', { class: 'col-12 col-md-4' }, h('label', { class: 'form-label small mb-0' }, 'Received into', account)), h('div', { class: 'col-12 col-md-2' }, h('button', { type: 'submit', class: 'btn btn-primary btn-sm w-100' }, 'Save payment')))) : null;

    const sheet = memo ? h('main', { class: 'inv-sheet', dataset: { exportRegion: '' } }, h('h1', null, 'Cash receipt'), h('table', null,
        h('tr', null, h('th', null, 'Received by'), h('td', null, profile.name), h('th', null, 'Payment date'), h('td', null, slashDate(inv.date))),
        h('tr', null, h('th', null, 'Receipt number'), h('td', null, inv.number), h('th', null, 'Amount paid'), h('td', { class: 'num' }, `TK ${fmt2(inv.total)}`)),
        h('tr', null, h('th', null, 'Received from'), h('td', { colspan: 3 }, pre(inv.billTo || inv.client))), h('tr', null, h('th', { colspan: 4, style: 'text-align:center' }, 'For')),
        inv.items.map((it) => h('tr', null, h('td', { colspan: 3 }, pre(`${it.description}${it.period ? ` (${it.period})` : ''}`)), h('td', { class: 'num' }, money(lineAmount(it))))),
        inv.notes ? h('tr', null, h('td', { colspan: 4, style: 'text-align:center' }, pre(inv.notes))) : null, h('tr', null, h('td', { colspan: 2 }), h('th', { colspan: 2, style: 'text-align:center' }, 'Thank you'))))
        : h('main', { class: 'inv-sheet', dataset: { exportRegion: '' } },
            h('div', { class: 'row2' }, h('div', null, h('h1', null, inv.type), h('div', { style: 'font-weight:700;font-size:16px' }, profile.name), pre(profile.address, 'muted'), profile.phone ? h('div', { class: 'muted' }, `Mobile: ${profile.phone}`) : null, profile.email ? h('div', { class: 'muted' }, profile.email) : null),
                h('div', { style: 'text-align:right' }, h('span', { class: `stamp ${status.split(' ')[0]}` }, status))),
            h('div', { class: 'row2', style: 'margin-top:22px' }, h('div', null, h('div', { class: 'muted' }, 'To,'), pre(inv.billTo || inv.client, 'fw-semibold')),
                h('table', { style: 'width:auto;margin:0' }, h('tr', null, h('th', null, `${inv.type} date`), h('td', null, printDate(inv.date))), h('tr', null, h('th', null, `${inv.type} no.`), h('td', null, inv.number)), inv.dueDate ? h('tr', null, h('th', null, 'Pay by'), h('td', null, printDate(inv.dueDate))) : null)),
            h('table', null, h('thead', null, h('tr', null, h('th', { style: 'width:46px' }, 'S.No.'), h('th', null, 'Item description'), h('th', null, 'Period'), h('th', { class: 'num' }, 'Qty / Unit'), h('th', { class: 'num' }, 'Rate'), h('th', { class: 'num' }, 'Amount'))),
                h('tbody', null, inv.items.map((it, n) => h('tr', null, h('td', null, `${n + 1}.`), h('td', null, pre(it.description)), h('td', null, pre(it.period ?? '')), h('td', { class: 'num' }, it.qty ?? 1), h('td', { class: 'num' }, money(it.rate ?? 0)), h('td', { class: 'num' }, lineMoney(lineAmount(it)))))),
                h('tfoot', null, h('tr', { class: 'total' }, h('td', { colspan: 5, class: 'num' }, 'TOTAL'), h('td', { class: 'num' }, money(inv.total))),
                    paid > 0 ? [h('tr', null, h('td', { colspan: 5, class: 'num' }, 'Received'), h('td', { class: 'num' }, money(paid))), h('tr', { class: 'total' }, h('td', { colspan: 5, class: 'num' }, 'Balance due'), h('td', { class: 'num' }, money(due)))] : null)),
            inv.notes ? h('p', { class: 'pre' }, h('strong', null, 'Note:'), ` ${inv.notes}`) : null,
            profile.payment ? h('div', { style: 'margin-top:14px' }, h('strong', null, 'Payment details'), pre(profile.payment)) : null,
            h('p', { style: 'margin-top:28px' }, profile.footer, h('br'), h('span', { class: 'muted' }, `(${profile.name})`)),
            inv.payments?.length ? h('div', { class: 'no-print', style: 'margin-top:20px' }, h('strong', null, 'Payments received'), h('table', null, inv.payments.map((p) => h('tr', null, h('td', null, dmy(p.date)), h('td', null, M.ACCOUNTS[p.account] ?? p.account), h('td', { class: 'num' }, money(p.amount)))))) : null);

    const del = !inv.payments?.length ? h('button', { type: 'button', class: 'btn btn-outline-danger btn-sm', onclick: async () => {
        if (!await confirmModal(`Delete ${inv.type} ${inv.number}? This cannot be undone.`, { title: 'Delete', ok: 'Delete', danger: true })) return;
        try { await V.removeInvoice(inv.id); toast('Deleted.', 'success'); navigate(`#/ventures?venture=${inv.venture}`); } catch (e) { toast(e.message, 'danger'); }
    } }, 'Delete') : null;
    el.replaceChildren(h('style', null, CSS),
        h('div', { class: 'd-flex flex-wrap gap-2 no-print mb-3' }, h('a', { href: `#/ventures?venture=${inv.venture}`, class: 'btn btn-outline-secondary btn-sm' }, '← Freelance & Business'), h('a', { href: `#/ventures-invoice?id=${inv.id}`, class: 'btn btn-outline-secondary btn-sm' }, 'Edit'),
            h('a', { href: `#/ventures-invoice?from=${inv.id}`, class: 'btn btn-outline-secondary btn-sm' }, 'Copy as new'), h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: () => print() }, 'Print'), del, h('span', { 'data-export-bar': '', style: 'display:contents' })),
        pay, sheet);
}
