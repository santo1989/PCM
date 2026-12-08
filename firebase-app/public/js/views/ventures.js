// Freelance & Business: port of backend/ventures/index.blade.php + VentureController. Income, costs and profit per client from normal
// entries (the venture's two categories), bill reminders, unpaid invoices, letterhead. Invoice form: #/ventures-invoice, printable: #/ventures-print.
import { h, openModal, confirmModal, field, spinner, moneyInput, moneyValue } from '../ui.js';
import * as V from '../data/ventures.js';
import { ventureProfile, saveVentureProfile } from '../data/prefs.js';
import { getDoc, ref } from '../data/store.js';
import { aiBox } from '../ai/explain.js';
import { fmt2, pct, tone, dmy, monthYear, rel, everyLabel, BADGE, EVERY } from './ventures-logic.js';

const rowsCache = {}; // venture -> ledger rows; dropped after a write here
const icon = (c) => h('i', { class: `bi ${c}`, 'aria-hidden': 'true' });
const th = (t, r) => h('th', { class: r ? 'text-end' : null }, t);

export async function render(el, ctx) {
    const { db, M, toast, params, navigate } = ctx;
    el.append(spinner());
    const key = params.venture in V.VENTURES ? params.venture : Object.keys(V.VENTURES)[0], label = V.VENTURES[key].label, today = M.today();
    const keys = Object.keys(V.VENTURES);
    for (const k of keys) rowsCache[k] ??= await V.ventureRows(k);
    const rows = rowsCache[key];
    const summary = V.summarize(rows), t = summary.total;
    const overview = Object.fromEntries(keys.map((k) => [k, V.summarize(rowsCache[k]).total]));
    const clients = [...new Set(rows.map((r) => r.client).filter(Boolean))].sort();
    const invoices = await V.invoices(key, today), due = V.dueByClient(invoices);
    const { schedules: allSchedules } = await V.load();
    const schedules = allSchedules.filter((s) => s.venture === key).sort((a, b) => (b.isActive - a.isActive) || (a.nextDue < b.nextDue ? -1 : 1));
    const sendIds = new Set((await V.reminders(today)).send.filter((s) => s.venture === key).map((s) => s.id));
    const soon = schedules.filter((s) => sendIds.has(s.id));
    const advice = V.advice(label, summary, due, soon.map((s) => [s.client, s.nextDue, V.itemsTotal(s.items)]), today.slice(0, 4));
    const reload = (drop = false) => { if (drop) delete rowsCache[key]; navigate(`#/ventures?venture=${key}&r=${Date.now()}`); };
    const list = h('datalist', { id: 'ventureClients' }, clients.map((c) => h('option', { value: c })));
    const table = (cls, head, body, foot) => h('div', { class: 'table-responsive' }, h('table', { class: `table table-sm ${cls} align-middle text-nowrap mb-0` }, h('thead', { class: 'table-light' }, h('tr', null, head)), h('tbody', null, body), foot || null));
    const empty = (n, text) => h('tr', null, h('td', { colspan: n, class: 'text-center text-muted py-3' }, text));
    const guard = async (fn, ok) => { try { await fn(); if (ok) toast(ok, 'success'); return true; } catch (e) { toast(e.message, 'danger'); return false; } };

    // ----- add income / cost -----
    function entryModal() {
        const f = {
            venture: h('select', { class: 'form-select', id: 've_venture' }, keys.map((k) => h('option', { value: k, selected: k === key }, V.VENTURES[k].label))),
            kind: h('select', { class: 'form-select', id: 've_kind' }, h('option', { value: 'income' }, 'Income'), h('option', { value: 'cost' }, 'Cost')),
            date: h('input', { type: 'date', class: 'form-control', id: 've_date', value: today, required: true }), amount: moneyInput({ required: true }),
            name: h('input', { class: 'form-control text-uppercase', id: 've_name', maxlength: 191, required: true, placeholder: 'e.g. WEBSITE HOSTING BILL' }),
            client: h('input', { class: 'form-control text-uppercase', id: 've_client', list: 'ventureClients', maxlength: 120 }),
            account: h('select', { class: 'form-select', id: 've_account' }, Object.entries(M.ACCOUNTS).map(([k, v]) => h('option', { value: k, selected: k === 'CITY_BANK' }, v))),
        };
        const save = h('button', { type: 'button', class: 'btn btn-primary' }, icon('bi-check-lg'), ' Save');
        const m = openModal({ title: 'Add income / cost', size: 'md', body: h('div', { class: 'row g-3' },
            h('div', { class: 'col-6' }, field('Work', f.venture)), h('div', { class: 'col-6' }, field('Type', f.kind)), h('div', { class: 'col-6' }, field('Date', f.date)), h('div', { class: 'col-6' }, field('Amount (Tk)', f.amount)),
            h('div', { class: 'col-12' }, field('Description', f.name)), h('div', { class: 'col-6' }, field('Client / project', f.client)), h('div', { class: 'col-6' }, field('Paid into / from', f.account))), footer: save });
        save.addEventListener('click', async () => {
            const amount = moneyValue(f.amount);
            if (!(amount > 0) || !f.name.value.trim()) return toast('Enter an amount and a description.', 'warning');
            if (!await confirmModal(`Save ${f.kind.value} of ${M.tk(amount)} to ${V.VENTURES[f.venture.value].label}?`, { title: 'Save entry', ok: 'Save' })) return;
            const income = f.kind.value === 'income', name = V.VENTURES[f.venture.value][f.kind.value];
            if (await guard(async () => {
                let c = (await db.categories()).find((x) => x.name === name); // the first entry of a venture creates its categories
                if (!c) { const id = await db.saveCategory({ name, type: income ? 'INCOME' : 'EXPENSE', rule: income ? '0' : 'NEEDS' }); c = (await db.categories()).find((x) => x.id === id); }
                await db.save('entry', { date: f.date.value, name: f.name.value.trim().toUpperCase().slice(0, 191), categoryId: String(c.id), type: c.type, rule: c.rule ?? '0', amount, account: f.account.value, cashType: income ? M.SAVE : M.WIDROWS, client: f.client.value.trim().toUpperCase() || null });
            }, `${income ? 'Income' : 'Cost'} of ${M.tk(amount)} saved to ${V.VENTURES[f.venture.value].label}.`)) { delete rowsCache[f.venture.value]; m.close(); ctx.refreshShell(); navigate(`#/ventures?venture=${f.venture.value}&r=${Date.now()}`); }
        });
    }

    // ----- bill reminder (new / edit) -----
    function scheduleModal(s) {
        const f = {
            client: h('input', { class: 'form-control text-uppercase', list: 'ventureClients', value: s?.client ?? '', required: true, maxlength: 120 }), amount: moneyInput({ value: s ? V.itemsTotal(s.items) : '', required: true }),
            title: h('input', { class: 'form-control', value: s?.title ?? '', required: true, maxlength: 191, placeholder: 'Domain, hosting & yearly maintenance' }), billTo: h('textarea', { rows: 2, class: 'form-control' }, s?.billTo ?? ''),
            every: h('select', { class: 'form-select' }, EVERY.map(([m, t]) => h('option', { value: m, selected: (s?.everyMonths ?? 12) === m }, t))),
            next: h('input', { type: 'date', class: 'form-control', value: s?.nextDue ?? '', required: true }), remind: h('input', { type: 'number', min: 0, max: 120, class: 'form-control', value: s?.remindDays ?? 15, required: true }),
            active: h('input', { type: 'checkbox', class: 'form-check-input', id: 'sa', checked: s ? s.isActive : true }),
        };
        const save = h('button', { type: 'button', class: 'btn btn-primary' }, icon('bi-check-lg'), ' Save');
        const m = openModal({ title: s ? `Edit reminder · ${s.client}` : `New bill reminder · ${label}`, size: 'md', body: h('div', { class: 'row g-3' },
            h('div', { class: 'col-6' }, field('Client', f.client)), h('div', { class: 'col-6' }, field('Amount (Tk)', f.amount)), h('div', { class: 'col-12' }, field('What the bill is for', f.title)),
            h('div', { class: 'col-12' }, field('Bill to (as printed)', f.billTo)), h('div', { class: 'col-4' }, field('Every', f.every)), h('div', { class: 'col-4' }, field('Next bill on', f.next)), h('div', { class: 'col-4' }, field('Remind days before', f.remind)),
            s ? h('div', { class: 'col-12 form-check ms-2' }, f.active, h('label', { class: 'form-check-label', for: 'sa' }, 'Active')) : null), footer: save });
        save.addEventListener('click', async () => {
            const amount = moneyValue(f.amount);
            if (!(amount > 0)) return toast('Amount must be more than 0.', 'warning');
            const keep = s && Math.abs(V.itemsTotal(s.items) - amount) < 0.005; // same amount: keep the detailed bill lines
            if (!await confirmModal(s ? 'Save changes to this reminder?' : 'Save this bill reminder?', { title: 'Bill reminder', ok: 'Save' })) return;
            if (await guard(() => V.saveSchedule({ id: s?.id, venture: key, client: f.client.value, billTo: f.billTo.value || null, title: f.title.value, amount, items: keep ? s.items : undefined, everyMonths: f.every.value, nextDue: f.next.value, remindDays: f.remind.value, isActive: s ? f.active.checked : true }), s ? 'Bill reminder updated.' : 'Bill reminder saved.')) { m.close(); reload(); }
        });
    }

    // ----- letterhead -----
    async function letterheadModal() {
        const p = await ventureProfile(key), i = (k, max) => h('input', { class: 'form-control', value: p[k], maxlength: max }), ta = (k, r) => h('textarea', { rows: r, class: 'form-control' }, p[k]);
        const f = { name: i('name', 191), address: ta('address', 2), phone: i('phone', 191), email: i('email', 191), payment: ta('payment', 5), footer: i('footer', 500) };
        const save = h('button', { type: 'button', class: 'btn btn-primary' }, icon('bi-check-lg'), ' Save');
        const m = openModal({ title: `${label} letterhead`, size: 'md', body: h('div', { class: 'row g-3' }, h('div', { class: 'col-12' }, field('Name', f.name)), h('div', { class: 'col-12' }, field('Address', f.address)),
            h('div', { class: 'col-6' }, field('Mobile / phone', f.phone)), h('div', { class: 'col-6' }, field('Email', f.email)), h('div', { class: 'col-12' }, field('Payment / bank details', f.payment)), h('div', { class: 'col-12' }, field('Closing line', f.footer))), footer: save });
        save.addEventListener('click', async () => {
            if (!await confirmModal('Save this letterhead? It is printed on every document of this work.', { title: 'Letterhead', ok: 'Save' })) return;
            if (await guard(() => saveVentureProfile(key, Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value]))), 'Letterhead saved.')) m.close();
        });
    }

    // ----- tag a row with a client -----
    const tag = (r) => {
        const inp = h('input', { class: 'form-control form-control-sm text-uppercase', list: 'ventureClients', value: r.client ?? '', maxlength: 120, placeholder: 'Not tagged', 'aria-label': `Client for ${r.name}` });
        inp.addEventListener('change', async () => {
            const v = inp.value.trim().toUpperCase() || null;
            if (!await confirmModal(v ? `Tag this row with ${v}?` : 'Clear the client of this row?', { title: 'Client', ok: 'Save' })) { inp.value = r.client ?? ''; return; }
            const ok = await guard(async () => { const cur = (await getDoc(ref('entries', r.id))).data(); if (!cur) throw new Error('This row was deleted meanwhile.'); await db.save('entry', { ...cur, id: r.id, client: v }); }, 'Client updated.');
            if (ok) { r.client = v; rowsCache[key] = rows; } else inp.value = r.client ?? '';
        });
        return inp;
    };

    const adviceBox = aiBox({ page: `venture:${key}`, metrics: advice.metrics, template: advice.template, aliases: advice.aliases, title: `AI recommendations · ${label}`, settings: ctx.settings });
    el.replaceChildren(h('div', { dataset: { exportRegion: '' } },
        h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
            h('div', null, h('h2', { class: 'h4 mb-0' }, 'Freelance & Business'), h('div', { class: 'text-muted small' }, 'Income, costs and profit per client. Entries are normal Income & Expenses rows, so every report includes them.')),
            h('div', { class: 'd-flex flex-wrap gap-2 no-print' },
                h('a', { href: `#/ventures-invoice?venture=${key}`, class: 'btn btn-primary btn-sm' }, icon('bi-receipt'), ' New invoice / bill / cash memo'),
                h('button', { type: 'button', class: 'btn btn-outline-primary btn-sm', onclick: entryModal }, icon('bi-plus-lg'), ' Income / cost'),
                h('button', { type: 'button', class: 'btn btn-outline-primary btn-sm', onclick: () => scheduleModal(null) }, icon('bi-bell'), ' New reminder'),
                h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', onclick: letterheadModal }, icon('bi-person-vcard'), ' Letterhead'))),
        h('div', { class: 'mb-3' }, adviceBox),
        soon.length ? h('div', { class: 'alert alert-warning d-flex flex-column gap-2', role: 'status' }, h('div', { class: 'fw-semibold' }, icon('bi-bell'), ' Bills to send'),
            soon.map((s) => h('div', { class: 'd-flex flex-wrap justify-content-between align-items-center gap-2' },
                h('span', null, h('span', { class: 'fw-semibold' }, s.client), ` · ${s.title} · Tk ${fmt2(V.itemsTotal(s.items))} · ${s.nextDue < today ? 'was due' : 'due'} ${dmy(s.nextDue)} (${rel(s.nextDue, today)})`),
                h('a', { href: `#/ventures-invoice?schedule=${s.id}`, class: 'btn btn-sm btn-warning' }, 'Create bill')))) : null,
        h('div', { class: 'row g-3 mb-3' }, keys.map((k) => { const o = overview[k]; return h('div', { class: 'col-12 col-md-6' }, h('a', { href: `#/ventures?venture=${k}`, class: `card h-100 text-decoration-none ${k === key ? 'border-primary' : ''}`, 'aria-current': k === key ? 'page' : null },
            h('div', { class: 'card-body p-3' }, h('div', { class: 'd-flex justify-content-between' }, h('span', { class: 'fw-semibold' }, V.VENTURES[k].label), h('span', { class: 'small text-muted' }, `margin ${pct(o.margin)}`)),
                h('div', { class: 'd-flex flex-wrap gap-3 mt-1 small' }, h('span', null, 'Income ', h('span', { class: 'fw-bold text-success' }, fmt2(o.income))), h('span', null, 'Cost ', h('span', { class: 'fw-bold text-danger' }, fmt2(o.cost))), h('span', null, 'Profit ', h('span', { class: `fw-bold ${tone(o.profit)}` }, fmt2(o.profit))))))); })),
        h('div', { class: 'row g-3 mb-3' },
            h('div', { class: 'col-12 col-xl-7' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, `${label} · by client / project`), h('div', { class: 'card-body' }, table('table-hover', ['Client / project', 'Income', 'Cost', 'Profit', 'Margin', 'Period'].map((x, i) => th(x, i > 0 && i < 5)),
                summary.clients.length ? summary.clients.map((c) => h('tr', null, h('td', { class: `fw-semibold ${c.client === 'Not tagged' ? 'text-muted fst-italic' : ''}` }, c.client, ' ', h('span', { class: 'small text-muted fw-normal' }, `(${c.entries})`)),
                    h('td', { class: 'text-end' }, fmt2(c.income)), h('td', { class: 'text-end' }, fmt2(c.cost)), h('td', { class: `text-end fw-semibold ${tone(c.profit)}` }, fmt2(c.profit)), h('td', { class: 'text-end' }, pct(c.margin)),
                    h('td', { class: 'small text-muted' }, monthYear(c.first), c.first.slice(0, 7) !== c.last.slice(0, 7) ? ` – ${monthYear(c.last)}` : ''))) : empty(6, `No ${label} entries yet.`),
                summary.clients.length ? h('tfoot', { class: 'fw-bold' }, h('tr', null, h('td', null, 'Total'), h('td', { class: 'text-end' }, fmt2(t.income)), h('td', { class: 'text-end' }, fmt2(t.cost)), h('td', { class: `text-end ${tone(t.profit)}` }, fmt2(t.profit)), h('td', { class: 'text-end' }, pct(t.margin)), h('td'))) : null)))),
            h('div', { class: 'col-12 col-xl-5' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, `${label} · by year`), h('div', { class: 'card-body' }, table('', ['Year', 'Income', 'Cost', 'Profit'].map((x, i) => th(x, i > 0)),
                summary.years.map((y) => h('tr', null, h('td', null, y.year), h('td', { class: 'text-end' }, fmt2(y.income)), h('td', { class: 'text-end' }, fmt2(y.cost)), h('td', { class: `text-end fw-semibold ${tone(y.profit)}` }, fmt2(y.profit))))))))),
        h('div', { class: 'row g-3 mb-3' },
            h('div', { class: 'col-12 col-xl-5' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, `${label} · due from clients`), h('div', { class: 'card-body' },
                due.length ? due.map((d) => h('div', { class: 'd-flex justify-content-between gap-2 py-1 border-bottom' }, h('span', { class: 'fw-semibold' }, d.client, ' ', h('span', { class: 'small text-muted fw-normal' }, `(${d.invoices} unpaid)`)),
                    h('span', { class: `text-nowrap ${d.overdue > 0 ? 'text-danger' : 'text-warning'}` }, `Tk ${fmt2(d.due)}${d.overdue > 0 ? ` · ${fmt2(d.overdue)} overdue` : ''}`))) : h('p', { class: 'text-muted small mb-0' }, 'Nothing due: every invoice is paid.')))),
            h('div', { class: 'col-12 col-xl-7' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, `${label} · bill reminders`), h('div', { class: 'card-body' }, table('', ['Client', 'For', 'Amount', 'Every', 'Next bill', ''].map((x, i) => th(x, i === 2)),
                schedules.length ? schedules.map((s) => h('tr', { class: s.isActive ? '' : 'opacity-50' }, h('td', { class: 'fw-semibold' }, s.client), h('td', { class: 'small text-wrap' }, s.title), h('td', { class: 'text-end' }, fmt2(V.itemsTotal(s.items))), h('td', null, everyLabel(s.everyMonths)),
                    h('td', { class: sendIds.has(s.id) ? 'text-warning fw-semibold' : '' }, dmy(s.nextDue), h('div', { class: 'small text-muted' }, `remind ${s.remindDays} days before`)),
                    h('td', { class: 'text-end no-print' }, h('a', { href: `#/ventures-invoice?schedule=${s.id}`, class: 'btn btn-sm btn-outline-primary' }, 'Bill now'), ' ',
                        h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary', 'aria-label': `Edit reminder for ${s.client}`, onclick: () => scheduleModal(s) }, icon('bi-pencil'))))) : empty(6, 'No reminders yet. Add one for each yearly or monthly bill.'))))),
        h('div', { class: 'card mb-3' }, h('div', { class: 'card-header' }, `${label} · invoices, bills & cash memos`), h('div', { class: 'card-body' }, table('table-hover', ['Number', 'Type', 'Date', 'Client', 'Total', 'Received', 'Due', 'Status'].map((x, i) => th(x, i > 3 && i < 7)),
            invoices.length ? invoices.map((i) => { const v = i.invoice; return h('tr', null, h('td', null, h('a', { href: `#/ventures-print?id=${v.id}`, class: 'fw-semibold' }, v.number)), h('td', null, v.type), h('td', null, dmy(v.date)), h('td', null, v.client),
                h('td', { class: 'text-end' }, fmt2(v.total)), h('td', { class: 'text-end' }, i.paid ? fmt2(i.paid) : ''), h('td', { class: `text-end ${i.due > 0 ? 'fw-semibold' : ''}` }, i.due > 0 ? fmt2(i.due) : ''),
                h('td', null, h('span', { class: `badge ${BADGE[i.status]}` }, i.status), v.dueDate && i.due > 0 ? h('span', { class: 'small text-muted' }, ` by ${dmy(v.dueDate).slice(0, 6)}`) : null)); }) : empty(8, `No ${label} invoices yet.`)))),
        h('div', { class: 'card' }, h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between' }, h('span', null, `${label} · entries`), h('span', { class: 'small text-muted no-print' }, 'Type a client and press Enter to tag a row')),
            h('div', { class: 'card-body' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-hover align-middle mb-0' }, h('thead', { class: 'table-light' }, h('tr', null, ['Date', 'Description', 'Client / project', 'Account', 'Income', 'Cost'].map((x, i) => th(x, i > 3)))),
                h('tbody', null, rows.map((r) => h('tr', null, h('td', { class: 'text-nowrap' }, dmy(r.date)), h('td', { class: 'small' }, r.name), h('td', { style: 'min-width:190px' }, tag(r)), h('td', { class: 'small text-nowrap' }, M.ACCOUNTS[r.account] ?? r.account ?? '–'),
                    h('td', { class: 'text-end text-success text-nowrap' }, r.kind === 'income' ? fmt2(r.amount) : ''), h('td', { class: 'text-end text-danger text-nowrap' }, r.kind === 'cost' ? fmt2(r.amount) : ''))))))))),
        list));
}
