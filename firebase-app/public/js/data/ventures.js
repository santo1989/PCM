// Freelance & business billing: users/{uid}/ventureInvoices/{id} and ventureSchedules/{id}.
//   ventureInvoices { venture: freelance|augusta, type: Invoice|Bill|Cash memo, number, client, billTo|null, date, dueDate|null,
//                     items: [{description, period, qty, rate}], total, notes|null, scheduleId|null,
//                     payments: [{ date, amount, account, entryId|null }] }       payments are also normal INCOME entries (entryId)
//   ventureSchedules { venture, client, billTo|null, title, items, everyMonths, nextDue, remindDays, isActive }
// Reads: load() reads both small collections once per session. Ledger rows of a venture are read from entries by category (ventureRows).
import { all, forget, ref, batch, tx, newId, writeEntry, entriesChanged, getDocs, query, where, orderBy, col, rows, startAfter, limit, documentId } from './store.js';
import * as V from '../engine/ventures.js';
import * as M from '../model.js';
import { categories, saveCategory } from '../db.js';

export { VENTURES, TYPES, itemsTotal, summarize, advice, dueByClient } from '../engine/ventures.js';
const fail = (m) => { throw new Error(m); };

export async function load() { const [invoices, schedules] = await Promise.all([all('ventureInvoices'), all('ventureSchedules')]); return { invoices, schedules }; }

/** Invoices with paid / due / status, newest first (VentureBilling::invoices). */
export async function invoices(venture = null, today = M.today()) { return V.withStatus((await load()).invoices, today, venture); }

/** What needs attention today: bills to send soon and unpaid invoices (VentureBilling::reminders). */
export async function reminders(today = M.today()) {
    const { schedules } = await load();
    const active = schedules.filter((s) => s.isActive).sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
    return { send: V.dueSchedules(active, today), unpaid: (await invoices(null, today)).filter((i) => i.due > 0) };
}

export async function nextNumber(date = M.today()) { return V.nextNumber(date, (await load()).invoices.map((i) => i.number)); }

// An income/cost category of a venture is made the first time it is needed (VentureLedger::record).
async function ventureCategory(key, kind) {
    const name = V.VENTURES[key][kind], found = (await categories()).find((c) => c.name === name);
    if (found) return found;
    const id = await saveCategory({ name, type: kind === 'income' ? 'INCOME' : 'EXPENSE', rule: kind === 'income' ? '0' : 'NEEDS' });
    return (await categories()).find((c) => c.id === id);
}
const paymentEntry = async (inv, p, label) => {
    const c = await ventureCategory(inv.venture, 'income');
    const e = { date: p.date, name: `${label}`.toUpperCase().slice(0, 191), categoryId: String(c.id), type: 'INCOME', rule: c.rule ?? '0', amount: p.amount, account: p.account, cashType: 'SAVE', client: inv.client };
    const bad = M.invalid('entry', e);
    if (bad) fail(bad);
    return e;
};

/**
 * Create or change an invoice. r: { id?, venture, type, number, client, billTo, date, dueDate, items, notes, scheduleId, account? }.
 * A new Cash memo needs `account` and books its own payment (income entry + payment line) in the same transaction;
 * an invoice made from a schedule moves that schedule to its next cycle. Payments of an existing invoice are kept.
 */
export async function saveInvoice(r) {
    const { invoices: list, schedules } = await load();
    const old = r.id ? list.find((i) => i.id === r.id) : null;
    const c = V.cleanInvoice({ ...r, payments: old?.payments ?? [] }, list.filter((i) => i.id !== r.id).map((i) => i.number));
    if (c.error) fail(c.error);
    const inv = c.invoice, id = r.id ?? newId('ventureInvoices');
    const memo = !old && inv.type === 'Cash memo' && inv.total > 0;
    if (memo && !(r.account in M.ACCOUNTS)) fail('Choose the account the cash memo was paid into.');
    const entry = memo ? await paymentEntry(inv, { date: inv.date, amount: inv.total, account: r.account }, `${inv.type} ${inv.number}`) : null;
    const entryId = entry ? newId('entries') : null;
    if (memo) inv.payments = [{ date: inv.date, amount: inv.total, account: r.account, entryId }];
    const sched = !old && inv.scheduleId ? schedules.find((s) => s.id === inv.scheduleId) : null;
    await tx(async (t) => {
        t.set(ref('ventureInvoices', id), inv);
        if (entry) writeEntry(t, entryId, null, entry);
        if (sched) { const { id: sid, ...s } = sched; t.set(ref('ventureSchedules', sid), { ...s, nextDue: V.addMonths(s.nextDue, s.everyMonths) }); }
    });
    forget('ventureInvoices', 'ventureSchedules');
    if (entry) entriesChanged();
    return id;
}

/** Money received against an invoice: a payment line plus a normal income entry, together. */
export async function payInvoice(id, r) {
    const c = V.cleanPayment(r);
    if (c.error) fail(c.error);
    if (!(c.payment.account in M.ACCOUNTS)) fail('Choose an account.');
    const inv = (await load()).invoices.find((i) => i.id === id);
    if (!inv) fail('Invoice not found.');
    const entry = await paymentEntry(inv, c.payment, `${inv.type} ${inv.number} PAYMENT`), entryId = newId('entries');
    await tx(async (t) => {
        const cur = (await t.get(ref('ventureInvoices', id))).data();
        if (!cur) fail('This invoice was deleted meanwhile.');
        t.update(ref('ventureInvoices', id), { payments: [...(cur.payments || []), { ...c.payment, entryId }] });
        writeEntry(t, entryId, null, entry);
    });
    forget('ventureInvoices');
    entriesChanged();
}

/** Only an invoice without payments can be deleted (its income entries would otherwise lose their link). */
export async function removeInvoice(id) {
    const inv = (await load()).invoices.find((i) => i.id === id);
    if (inv?.payments?.length) fail('This invoice has payments recorded. Remove those entries first.');
    const b = batch(); b.delete(ref('ventureInvoices', id)); await b.commit(); forget('ventureInvoices');
}

export async function saveSchedule(r) {
    const c = V.cleanSchedule(r);
    if (c.error) fail(c.error);
    const id = r.id ?? newId('ventureSchedules'), b = batch();
    b.set(ref('ventureSchedules', id), c.schedule);
    await b.commit(); forget('ventureSchedules');
    return id;
}
export async function removeSchedule(id) { const b = batch(); b.delete(ref('ventureSchedules', id)); await b.commit(); forget('ventureSchedules'); }

/**
 * Ledger rows of one venture (VentureLedger::rows), newest first: [{ id, date, name, client, kind: income|cost, amount, account }].
 * Cost: one read per entry in the venture's two categories, paged in 500s; keep the result and reuse it.
 */
export async function ventureRows(key) {
    const cats = await categories(), out = [];
    for (const kind of ['income', 'cost']) {
        const c = cats.find((x) => x.name === V.VENTURES[key][kind]);
        if (!c) continue;
        let after = null;
        for (;;) {
            const snap = await getDocs(query(col('entries'), where('categoryId', '==', String(c.id)), orderBy('date', 'desc'), orderBy(documentId(), 'desc'), ...(after ? [startAfter(after.date, after.id)] : []), limit(500)));
            const page = rows(snap);
            out.push(...page.map((e) => ({ id: e.id, date: e.date, name: e.name, client: e.client, kind, amount: e.amount, account: e.account })));
            if (page.length < 500) break;
            after = page.at(-1);
        }
    }
    return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
}
