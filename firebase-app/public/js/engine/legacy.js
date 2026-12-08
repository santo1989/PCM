// Maps the `legacy` tables of `php artisan firestore:export` onto the add-on collections, validates them, and computes the
// figures the export's checks.extra holds (PHP StockPortfolio::load / VentureBilling) so the import can be verified.
// Pure JS, no Firebase. Ids are stable (prefix + zero-padded MySQL id), so running the import again rewrites the same documents.
import * as M from '../model.js';
import * as S from './stocks.js';
import * as V from './ventures.js';
import { round } from './timeseries.js';

export const pad = (id) => String(id).padStart(6, '0');
/** Allowed fields per collection: the same lists firestore.rules enforces. */
export const SHAPES = {
    stockSymbols: ['symbol', 'company', 'category', 'price', 'prevClose', 'priceDate'],
    stockTrades: ['date', 'side', 'symbol', 'market', 'qty', 'rate', 'commission', 'note', 'lotId'],
    stockCash: ['date', 'type', 'particulars', 'cashIn', 'cashOut'],
    stockDividends: ['symbol', 'boAccount', 'recordDate', 'percent', 'qty', 'gross', 'tax', 'net', 'receivedDate', 'status'],
    ventureInvoices: ['venture', 'type', 'number', 'client', 'billTo', 'date', 'dueDate', 'items', 'total', 'notes', 'scheduleId', 'payments'],
    ventureSchedules: ['venture', 'client', 'billTo', 'title', 'items', 'everyMonths', 'nextDue', 'remindDays', 'isActive'],
    recurring: ['kind', 'name', 'categoryId', 'fromAccount', 'toAccount', 'amount', 'dayOfMonth', 'startDate', 'endDate', 'nextRunOn', 'lastRunOn', 'isActive'],
    buddyMemories: ['kind', 'term', 'value'],
    buddyMessages: ['role', 'content', 'meta', 'rating', 'at'],
};
const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const s = (v) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v));
const d = (v) => (v ? String(v).slice(0, 10) : null);
const json = (v) => { if (v == null || v === '') return null; if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return undefined; } };

/** { collection: [{ id, data }] } from export.legacy. Missing tables map to nothing. */
export function mapLegacy(l = {}) {
    const out = Object.fromEntries(Object.keys(SHAPES).map((k) => [k, []]));
    const put = (c, id, data) => out[c].push({ id, data });
    for (const r of l.stock_symbols || []) put('stockSymbols', String(r.symbol).toUpperCase(), { symbol: String(r.symbol).toUpperCase(), company: s(r.company), category: r.category || 'A', price: n(r.price), prevClose: n(r.prev_close), priceDate: d(r.price_date) });
    for (const r of l.stock_trades || []) put('stockTrades', `t${pad(r.id)}`, { date: d(r.date), side: r.side, symbol: String(r.symbol).toUpperCase(), market: r.market || 'Public', qty: Number(r.qty), rate: Number(r.rate), commission: Number(r.commission), note: s(r.note), lotId: r.lot_id ? `t${pad(r.lot_id)}` : null });
    for (const r of l.stock_cash || []) put('stockCash', `k${pad(r.id)}`, { date: d(r.date), type: r.type, particulars: s(r.particulars), cashIn: Number(r.cash_in || 0), cashOut: Number(r.cash_out || 0) });
    for (const r of l.stock_dividends || []) put('stockDividends', `d${pad(r.id)}`, { symbol: String(r.symbol).toUpperCase(), boAccount: s(r.bo_account), recordDate: d(r.record_date), percent: n(r.percent), qty: n(r.qty), gross: Number(r.gross || 0), tax: Number(r.tax || 0), net: Number(r.net || 0), receivedDate: d(r.received_date), status: r.status });
    const pays = {};
    for (const p of l.venture_payments || []) (pays[p.invoice_id] ??= []).push({ date: d(p.date), amount: Number(p.amount), account: p.account ?? null, entryId: p.entry_id ?? null });
    for (const r of l.venture_invoices || []) put('ventureInvoices', `v${pad(r.id)}`, { venture: r.venture, type: r.type, number: r.number, client: r.client, billTo: s(r.bill_to), date: d(r.date), dueDate: d(r.due_date),
        items: normItems(json(r.items)), total: Number(r.total), notes: s(r.notes), scheduleId: r.schedule_id ? `s${pad(r.schedule_id)}` : null, payments: (pays[r.id] || []).sort((a, b) => (a.date < b.date ? -1 : 1)) });
    for (const r of l.venture_schedules || []) put('ventureSchedules', `s${pad(r.id)}`, { venture: r.venture, client: r.client, billTo: s(r.bill_to), title: r.title, items: normItems(json(r.items)), everyMonths: Number(r.every_months), nextDue: d(r.next_due), remindDays: Number(r.remind_days), isActive: !!Number(r.is_active) });
    for (const r of l.recurring_transactions || []) put('recurring', `x${pad(r.id)}`, { kind: r.kind || 'income', name: r.name, categoryId: r.category_id == null ? null : String(r.category_id), fromAccount: s(r.from_account), toAccount: s(r.to_account), amount: Number(r.amount), dayOfMonth: Number(r.day_of_month), startDate: d(r.start_date), endDate: d(r.end_date), nextRunOn: d(r.next_run_on), lastRunOn: d(r.last_run_on), isActive: !!Number(r.is_active) });
    for (const r of l.buddy_memories || []) put('buddyMemories', `m${pad(r.id)}`, { kind: r.kind, term: s(r.term), value: String(r.value) });
    for (const r of l.buddy_messages || []) put('buddyMessages', `b${pad(r.id)}`, { role: r.role, content: String(r.content), meta: json(r.meta) ?? null, rating: n(r.rating), at: iso(r.created_at) });
    return out;
}
const iso = (v) => { const x = new Date(String(v).replace(' ', 'T') + (String(v).includes('T') ? '' : 'Z')); return Number.isNaN(x.getTime()) ? new Date(0).toISOString() : x.toISOString(); };
const normItems = (v) => (Array.isArray(v) ? v.map((i) => ({ description: String(i.description ?? ''), period: String(i.period ?? ''), qty: Number(i.qty ?? 1), rate: Number(i.rate ?? 0) })) : null);

const CASH_TYPES = ['Deposit', 'Withdraw', 'Fee', 'Dividend', 'Other'];
/**
 * Everything wrong with an export for the add-on import, as readable messages (no row contents beyond ids). Empty = may be imported.
 * `mapped` is mapLegacy(export.legacy).
 */
export function validateExtra(data) {
    const err = [];
    if (!data || typeof data !== 'object' || !data.legacy || typeof data.legacy !== 'object') return ['The file has no "legacy" section. Create it with the updated php artisan firestore:export.'];
    for (const t of ['stock_trades', 'stock_cash', 'stock_dividends', 'stock_symbols', 'recurring_transactions', 'venture_invoices', 'venture_schedules']) if (!Array.isArray(data.legacy[t])) err.push(`legacy.${t} is missing.`);
    if (!Array.isArray(data.legacy.venture_payments)) err.push('legacy.venture_payments is missing: re-run the updated php artisan firestore:export.');
    if (err.length) return err;
    const m = mapLegacy(data.legacy);
    const date = (x) => x === null || M.isDate(x);
    const bad = (c, id, why) => err.push(`${c} ${id}: ${why}`);
    const ids = new Set(), numbers = new Set();
    for (const [c, rows] of Object.entries(m)) { const seen = new Set(); for (const r of rows) { if (seen.has(r.id)) bad(c, r.id, 'duplicate id'); seen.add(r.id); } }
    const symbols = new Set(m.stockSymbols.map((r) => r.id));
    const trades = new Set(m.stockTrades.map((r) => r.id));
    for (const { id, data: r } of m.stockSymbols) if (!(r.category in S.SETTLEMENT_DAYS) || !/^[A-Z0-9][A-Z0-9._&()-]{0,31}$/.test(r.symbol)) bad('stockSymbols', id, 'symbol or category');
    for (const { id, data: r } of m.stockTrades) {
        if (!date(r.date) || !r.date || !['Buy', 'Sell'].includes(r.side) || !['Public', 'Spot'].includes(r.market) || !Number.isInteger(r.qty) || r.qty < 1 || !(r.rate > 0) || !(r.commission >= 0)) bad('stockTrades', id, 'fails the trade rules');
        if (!symbols.has(r.symbol)) bad('stockTrades', id, 'symbol has no stock_symbols row');
        if (r.lotId && !trades.has(r.lotId)) bad('stockTrades', id, 'lot is not a trade');
    }
    const o = S.compute(m.stockTrades.map((r) => ({ ...r.data, id: r.id })), {}, [], [], '2000-01-01').oversold;
    if (o.length) err.push(`${o.length} sell(s) exceed the shares held on their date.`);
    for (const { id, data: r } of m.stockCash) if (!date(r.date) || !r.date || !CASH_TYPES.includes(r.type) || !(r.cashIn >= 0) || !(r.cashOut >= 0)) bad('stockCash', id, 'fails the cash rules');
    for (const { id, data: r } of m.stockDividends) if (!date(r.recordDate) || !date(r.receivedDate) || !(r.gross >= 0) || !['Received', 'Receivable'].includes(r.status)) bad('stockDividends', id, 'fails the dividend rules');
    const invIds = new Set(m.ventureInvoices.map((r) => r.id)), sched = new Set(m.ventureSchedules.map((r) => r.id));
    for (const { id, data: r } of m.ventureInvoices) {
        if (!(r.venture in V.VENTURES) || !V.TYPES.includes(r.type) || !r.number || r.number.length > 32 || !r.client || !M.isDate(r.date) || !date(r.dueDate) || !r.items || !Number.isFinite(r.total)) bad('ventureInvoices', id, 'fails the invoice rules');
        if (numbers.has(r.number)) bad('ventureInvoices', id, 'duplicate number'); numbers.add(r.number);
        if (r.items && Math.abs(V.itemsTotal(r.items) - r.total) > 0.01) bad('ventureInvoices', id, 'items do not add up to the total');
        if (r.scheduleId && !sched.has(r.scheduleId)) bad('ventureInvoices', id, 'unknown schedule');
        for (const p of r.payments) if (!M.isDate(p.date) || !(p.amount > 0) || (p.account && !(p.account in M.ACCOUNTS))) bad('ventureInvoices', id, 'a payment fails the rules');
    }
    for (const p of data.legacy.venture_payments) if (!invIds.has(`v${pad(p.invoice_id)}`)) err.push(`A payment points at invoice ${p.invoice_id}, which is not exported.`);
    for (const { id, data: r } of m.ventureSchedules) if (!(r.venture in V.VENTURES) || !r.items || !M.isDate(r.nextDue) || !(r.everyMonths >= 1 && r.everyMonths <= 60)) bad('ventureSchedules', id, 'fails the schedule rules');
    for (const { id, data: r } of m.recurring) {
        const c = r.kind === 'transfer' ? { ok: r.fromAccount in M.ACCOUNTS && r.toAccount in M.ACCOUNTS && r.fromAccount !== r.toAccount } : { ok: !!r.categoryId };
        if (!['income', 'transfer'].includes(r.kind) || !c.ok || !(r.amount > 0) || !(r.dayOfMonth >= 1 && r.dayOfMonth <= 31) || !M.isDate(r.startDate) || !date(r.endDate) || !date(r.nextRunOn) || !date(r.lastRunOn)) bad('recurring', id, 'fails the rule checks');
    }
    for (const { id, data: r } of m.buddyMemories) if (!['fact', 'alias'].includes(r.kind) || !r.value || r.value.length > 500) bad('buddyMemories', id, 'fails the memory rules');
    for (const { id, data: r } of m.buddyMessages) if (!['user', 'buddy'].includes(r.role) || !r.content) bad('buddyMessages', id, 'fails the message rules');
    return err;
}

/** The figures of checks.extra, computed from mapped documents { collection: [{id, data}] } (or from the live collections, same shape). */
export function computeExtra(mapped, today) {
    const g = (c) => (mapped[c] || []).map((r) => ({ ...r.data, id: r.id }));
    const syms = Object.fromEntries(g('stockSymbols').map((x) => [x.symbol, x]));
    const p = S.compute(g('stockTrades'), syms, g('stockCash'), g('stockDividends'), today), t = p.totals;
    const inv = V.withStatus(g('ventureInvoices'), today), by = {};
    for (const i of inv) by[i.status] = (by[i.status] || 0) + 1;
    const r = (v) => round(v, 2), sum = (a) => a.reduce((x, y) => x + y, 0);
    return { stocks: { equity: r(t.equity), realized: r(t.realized), cash_balance: r(t.cash_balance), capital: r(t.capital), cost: r(t.cost), value: r(t.value), unrealized: r(t.unrealized),
            dividends_receivable: r(t.dividends_receivable), dividends_received: r(t.dividends_received), commission: r(t.commission), shares: t.shares, holdings: p.holdings.length, lots: p.lots.length, oversold: p.oversold.length },
        ventures: { invoices: inv.length, total: r(sum(inv.map((i) => i.invoice.total))), paid: r(sum(inv.map((i) => i.paid))), due: r(sum(inv.map((i) => i.due))), overdue: r(sum(inv.map((i) => (i.status === 'Overdue' ? i.due : 0)))), by_status: Object.fromEntries(Object.entries(by).sort()) } };
}

/** [{ name, expected, got, ok }] comparing checks.extra (PHP) with computeExtra (JS); money within 0.02, counts exactly. */
export function compareExtra(checks, got) {
    const out = [], same = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 0.02 : JSON.stringify(a) === JSON.stringify(b));
    for (const area of ['stocks', 'ventures']) for (const [k, v] of Object.entries(checks?.[area] || {})) out.push({ name: `${area}.${k}`, expected: v, got: got[area][k], ok: same(v, got[area][k]) });
    return out;
}

/** Row counts the import must produce, per collection (compared with checks.extra.counts where the PHP table maps one to one). */
export const countsOf = (mapped) => Object.fromEntries(Object.entries(mapped).map(([k, v]) => [k, v.length]));
