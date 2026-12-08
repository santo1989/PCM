// Port of app/Services/VentureBilling.php (pure parts) and VentureLedger.php summarize()/advice(). Pure JS.
// summarize() returns { total, clients: [{client,...}], years: [{year,...}] }.
// Invoice: { venture, type, number, client, billTo, date, dueDate|null, items:[{description,period,qty,rate}], total, notes, scheduleId|null, payments:[{date,amount,account,entryId|null}] }
import { parse, ymd, isDate } from '../model.js';
import { round } from './timeseries.js';

export const VENTURES = {
    freelance: { label: 'Freelance', income: 'FREELANCING INCOME', cost: 'FREELANCING COST' },
    augusta: { label: 'AUGUSTA IT', income: 'AUGUSTA IT INCOME', cost: 'AUGUSTA IT COST' },
};
export const TYPES = ['Invoice', 'Bill', 'Cash memo'];
const sum = (a) => a.reduce((s, v) => s + v, 0);

export const itemsTotal = (items) => round(sum(items.map((i) => Number(i.qty ?? 1) * Number(i.rate ?? 0))), 2);

export function status(total, paid, dueDate, today) {
    if (paid >= total - 0.005) return 'Paid';
    if (dueDate && dueDate < today) return 'Overdue';
    return paid > 0 ? 'Partly paid' : 'Due';
}

/** Next number in the owner's style: 2026-05-001 (year-month-sequence within the year). */
export function nextNumber(date, existing) {
    const year = date.slice(0, 4);
    let seq = 0;
    for (const n of existing) { const m = new RegExp(`^${year}-\\d{2}-(\\d+)$`).exec(n); if (m) seq = Math.max(seq, Number(m[1])); }
    return `${year}-${date.slice(5, 7)}-${String(seq + 1).padStart(3, '0')}`;
}

const addDays = (date, n) => { const d = parse(date); d.setUTCDate(d.getUTCDate() + n); return ymd(d); };
/** Carbon::addMonthsNoOverflow */
export function addMonths(date, n) {
    const d = parse(date), t = d.getUTCFullYear() * 12 + d.getUTCMonth() + n, y = Math.floor(t / 12), m = t % 12;
    return ymd(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate()))));
}
export { addDays };

export const dueSchedules = (schedules, today) => schedules.filter((s) => s.isActive && addDays(s.nextDue, -Number(s.remindDays)) <= today);

/** Invoices with paid / due / status, newest first (VentureBilling::invoices). */
export function withStatus(invoices, today, venture = null) {
    return invoices.filter((i) => !venture || i.venture === venture).map((i) => {
        const paid = sum((i.payments || []).map((p) => Number(p.amount)));
        const st = status(i.total, paid, i.dueDate, today);
        return { invoice: i, paid, due: st === 'Paid' ? 0 : Math.max(i.total - paid, 0), status: st };
    }).sort((a, b) => (a.invoice.date < b.invoice.date ? 1 : a.invoice.date > b.invoice.date ? -1 : a.invoice.id < b.invoice.id ? 1 : -1));
}

/** [{client, due, overdue, invoices}] biggest first (VentureBilling::dueByClient). */
export function dueByClient(list) {
    const out = {};
    for (const i of list) {
        if (i.due <= 0) continue;
        const o = (out[i.invoice.client] ??= { client: i.invoice.client, due: 0, overdue: 0, invoices: 0 });
        o.due += i.due; o.overdue += i.status === 'Overdue' ? i.due : 0; o.invoices++;
    }
    return Object.values(out).sort((a, b) => b.due - a.due || b.overdue - a.overdue || b.invoices - a.invoices);
}

/** Checks an invoice before it is saved (VentureBillingController::validated). Returns { invoice } or { error }. */
export function cleanInvoice(r, existingNumbers = []) {
    const items = (r.items || []).map((i) => ({ description: String(i.description ?? '').slice(0, 1000), period: String(i.period ?? '').slice(0, 120), qty: Number(i.qty ?? 1), rate: Number(i.rate ?? 0) }))
        .filter((i) => i.description.trim() !== '' || i.rate !== 0);
    const inv = { venture: r.venture, type: r.type, number: String(r.number ?? '').trim(), client: String(r.client ?? '').trim().toUpperCase(), billTo: r.billTo ? String(r.billTo).slice(0, 1000) : null,
        date: r.date, dueDate: r.dueDate || null, items, notes: r.notes ? String(r.notes).slice(0, 2000) : null, scheduleId: r.scheduleId ?? null, payments: r.payments ?? [] };
    if (!(inv.venture in VENTURES)) return { error: 'Unknown venture.' };
    if (!TYPES.includes(inv.type)) return { error: 'Choose Invoice, Bill or Cash memo.' };
    if (!inv.number || inv.number.length > 32) return { error: 'Enter the number.' };
    if (existingNumbers.includes(inv.number)) return { error: `Number ${inv.number} is already used.` };
    if (!inv.client || inv.client.length > 120) return { error: 'Enter the client.' };
    if (!isDate(inv.date)) return { error: 'Enter a valid date.' };
    if (inv.dueDate && (!isDate(inv.dueDate) || inv.dueDate < inv.date)) return { error: 'The due date cannot be before the invoice date.' };
    if (inv.items.some((i) => !Number.isFinite(i.qty) || i.qty < 0 || !Number.isFinite(i.rate))) return { error: 'Check the quantities and rates.' };
    inv.total = itemsTotal(inv.items);
    if (!inv.items.length || inv.total < 0) return { error: 'Add at least one line; the total cannot be negative.' };
    return { invoice: inv };
}

export function cleanSchedule(r) {
    const s = { venture: r.venture, client: String(r.client ?? '').trim().toUpperCase(), billTo: r.billTo ? String(r.billTo).slice(0, 1000) : null, title: String(r.title ?? '').trim(),
        items: r.items ?? [{ description: String(r.title ?? ''), period: '', qty: 1, rate: Number(r.amount) }], everyMonths: Number(r.everyMonths), nextDue: r.nextDue, remindDays: Number(r.remindDays), isActive: r.isActive !== false };
    if (!(s.venture in VENTURES)) return { error: 'Unknown venture.' };
    if (!s.client || s.client.length > 120 || !s.title || s.title.length > 191) return { error: 'Enter the client and title.' };
    if (!(itemsTotal(s.items) > 0)) return { error: 'Amount must be more than 0.' };
    if (!Number.isInteger(s.everyMonths) || s.everyMonths < 1 || s.everyMonths > 60) return { error: 'Repeat every 1 to 60 months.' };
    if (!isDate(s.nextDue)) return { error: 'Enter the next due date.' };
    if (!Number.isInteger(s.remindDays) || s.remindDays < 0 || s.remindDays > 120) return { error: 'Remind 0 to 120 days before.' };
    return { schedule: s };
}

export function cleanPayment(r) {
    const p = { date: r.date, amount: Number(r.amount), account: r.account };
    if (!isDate(p.date)) return { error: 'Enter a valid date.' };
    if (!Number.isFinite(p.amount) || p.amount <= 0) return { error: 'Amount must be more than 0.' };
    return { payment: p };
}

/** Totals, per client and per year from ledger rows { date, kind:'income'|'cost', amount, client } (VentureLedger::summarize). */
export function summarize(rows) {
    const blank = () => ({ income: 0, cost: 0 }), total = blank(), clients = {}, years = {};
    for (const r of rows) {
        const client = r.client || 'Not tagged', year = r.date.slice(0, 4);
        total[r.kind] += r.amount;
        const c = (clients[client] ??= { ...blank(), first: r.date, last: r.date, entries: 0 });
        c[r.kind] += r.amount; c.first = c.first < r.date ? c.first : r.date; c.last = c.last > r.date ? c.last : r.date; c.entries++;
        (years[year] ??= blank())[r.kind] += r.amount;
    }
    const withProfit = (x) => ({ ...x, profit: x.income - x.cost, margin: x.income > 0 ? (x.income - x.cost) / x.income : null });
    // Arrays, not objects: JS would reorder year-like keys numerically, PHP keeps income order / newest year first.
    const cl = Object.entries(clients).map(([client, c]) => ({ client, ...withProfit(c) })).sort((a, b) => b.income - a.income || b.cost - a.cost);
    return { total: withProfit(total), clients: cl, years: Object.entries(years).sort((a, b) => (a[0] < b[0] ? 1 : -1)).map(([year, v]) => ({ year, ...withProfit(v) })) };
}

const f = (v) => Math.round(Math.abs(v)).toLocaleString('en-US').replace(/^/, v < 0 ? '-' : '');
/** Rule-based insights for one venture (VentureLedger::advice). due: [{client,due,overdue}], soon: [[client,date,amount]]. */
export function advice(label, summary, due, soon, year) {
    const aliases = {};
    const alias = (client) => { let k = Object.keys(aliases).find((x) => aliases[x] === client); if (!k) aliases[k = `Client ${Object.keys(aliases).length + 1}`] = client; return k; };
    const t = summary.total, pct = (v) => (v === null ? null : round(v * 100, 1));
    const clients = summary.clients.map((c) => ({ client: c.client === 'Not tagged' ? 'untagged entries' : alias(c.client), income: round(c.income), cost: round(c.cost), profit: round(c.profit),
        margin_percent: pct(c.margin), share_of_income_percent: t.income > 0 ? pct(c.income / t.income) : 0, last_entry: c.last }));
    const years = Object.fromEntries(summary.years.map((v) => [v.year, { income: round(v.income), cost: round(v.cost), profit: round(v.profit) }]));
    const m = { venture: label, income: round(t.income), cost: round(t.cost), profit: round(t.profit), margin_percent: pct(t.margin), by_year: years, clients,
        due_from_clients: round(sum(due.map((d) => d.due))), overdue: round(sum(due.map((d) => d.overdue))), bills_to_send_soon: soon.map((s) => ({ client: alias(s[0]), date: s[1], amount: round(s[2]) })) };
    const ins = [m.income > 0 ? `${label} earned ${f(m.income)} with ${f(m.cost)} of costs: profit ${f(m.profit)} (${m.margin_percent}% margin).` : `${label} has spent ${f(m.cost)} so far and has no income yet.`];
    const act = [];
    const paying = clients.filter((c) => c.income > 0);
    if (paying.length) {
        ins.push(`${paying[0].client} is the biggest client: ${f(paying[0].income)} (${paying[0].share_of_income_percent}% of income).`);
        if (paying[0].share_of_income_percent >= 50 && paying.length > 1) act.push(`${paying[0].client} brings ${paying[0].share_of_income_percent}% of income: win one more client so a single loss does not hurt as much.`);
        const low = paying.reduce((a, c) => (a === null || c.margin_percent < a.margin_percent ? c : a), null);
        if (low.margin_percent !== null && low.margin_percent < 60) ins.push(`${low.client} has the thinnest margin at ${low.margin_percent}%.`);
    }
    if (years[year]) ins.push(`This year so far: income ${f(years[year].income)}, profit ${f(years[year].profit)}.`);
    if (m.due_from_clients > 0) {
        ins.push(`Clients owe ${f(m.due_from_clients)}${m.overdue > 0 ? `, of which ${f(m.overdue)} is overdue` : ''}.`);
        act.push(m.overdue > 0 ? `Chase the ${f(m.overdue)} overdue before sending new bills.` : `Send a polite reminder for the ${f(m.due_from_clients)} due.`);
    }
    for (const s of m.bills_to_send_soon.slice(0, 2)) act.push(`Send ${s.client} the ${f(s.amount)} bill by ${s.date}.`);
    if (m.income === 0 && m.cost > 0) act.push(`Plan the first paying job so income starts covering the ${f(m.cost)} already spent.`);
    if (!act.length) act.push('Tag every entry with its client so profit per client stays accurate.');
    return { metrics: m, template: { insights: ins.slice(0, 5), actions: act.slice(0, 3) }, aliases };
}
