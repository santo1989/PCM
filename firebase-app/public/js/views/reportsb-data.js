// Data for the report pages Analytics, Financial Analysis, Interactive Dashboard: everything is computed in the browser from the month
// summaries (one read per month, once per session); per-entry documents are read only when a page needs them, bounded, and kept for the session.
// "Recompute" (Analytics) = forget(): drops everything computed here, the next render rebuilds it.
import * as db from '../db.js';
import * as M from '../model.js';
import { cells, monthly, categoryMonthly, detectOneOffs, monthFlags } from '../engine/reports.js';
import { loadRows, forgetLedger } from '../data/ledger.js';
import { col, getDocs, query, where, rows as docRows } from '../data/store.js';
import { run, accounts, handCashRows, monthAnomalies, LIQUID } from '../engine/analysis-run.js';
import { addDays, periodContext, contextMetrics, budgetUtilization } from '../engine/analysis.js';

const covered = [];
let S = null, detailMemo = null, handMemo = null, runMemo = null, invMemo = null;
const budgets = new Map();
export const reads = { months: 0, entries: 0, transfers: 0, cash: 0, other: 0 };

/** Start of a page render: re-read the month summaries (the owner may have saved entries); per-entry rows stay cached until forget(). */
export function fresh() { S = runMemo = invMemo = null; budgets.clear(); reads.months = 0; reads.other = 0; }
/** Everything, including the per-entry rows (the Recompute button). */
export function forget() { S = detailMemo = handMemo = runMemo = invMemo = null; forgetLedger(); budgets.clear(); covered.length = 0; Object.keys(reads).forEach((k) => { reads[k] = 0; }); }
export const readText = () => {
    const parts = [`${reads.months} monthly summaries`];
    if (reads.entries || reads.transfers || reads.cash) parts.push(`${reads.entries + reads.transfers + reads.cash} entry documents`);
    if (reads.other) parts.push(`${reads.other} other documents`);
    return `Loaded from ${parts.join(' and ')} (kept for this session; Refresh and auto-refresh read nothing more).`;
};

/** The base data bag of engine/analysis.js `d`, from the summaries. */
export async function base() {
    if (S) return S;
    const mode = (await db.settings()).periodMode, today = M.today();
    const [monthsDocs, cats] = await Promise.all([db.monthDocs(), db.categories()]);
    reads.months = Object.keys(monthsDocs).length;
    const cs = cells(monthsDocs, mode, '9999-12-31'), balances = M.balances(monthsDocs);
    const first = cs.reduce((a, c) => (a === null || c.date < a ? c.date : a), null) ?? today;
    S = { mode, today, cats, months: monthsDocs, cs, balances, balance: Object.values(balances).reduce((s, v) => s + v, 0), first, budgets: {}, inv: [] };
    return S;
}

/** Budget lines of label months (db.budget: saved for the month, else the standing category budgets); fills d.budgets. */
export async function withBudgets(d, yms) {
    for (const ym of yms) {
        if (!budgets.has(ym)) { const b = await db.budget({ y: +ym.slice(0, 4), m: +ym.slice(5, 7) }); budgets.set(ym, b.lines || {}); reads.other += 1; }
        d.budgets[ym] = budgets.get(ym);
    }
    return d;
}

/** INVESTMENT account movements [{ date, net }] (a few documents). */
export async function withInvestments(d) {
    if (!invMemo) {
        const q = (name, f, v) => getDocs(query(col(name), where(f, '==', v))).then(docRows);
        const [e, tIn, tOut, c] = await Promise.all([q('entries', 'account', 'INVESTMENT'), q('transfers', 'to', 'INVESTMENT'), q('transfers', 'from', 'INVESTMENT'), q('cash', 'account', 'INVESTMENT')]);
        reads.other += e.length + tIn.length + tOut.length + c.length;
        invMemo = [...e.map((r) => ({ date: r.date, net: r.cashType === 'SAVE' ? r.amount : -r.amount })), ...tIn.map((r) => ({ date: r.date, net: r.amount })),
            ...tOut.map((r) => ({ date: r.date, net: -r.amount })), ...c.map((r) => ({ date: r.date, net: r.type === 'SAVE' ? r.amount : -r.amount }))];
    }
    d.inv = invMemo;
    return d;
}

/** Hand-cash rows only (entries with an account, cash rows, transfers): the Interactive Dashboard's savings chart and running balance. */
export const handLoaded = () => !!handMemo;
export async function handRows() {
    if (handMemo) return handMemo;
    const [entries, transfers, cash] = await Promise.all([getDocs(query(col('entries'), where('account', '>', ''))).then(docRows), getDocs(col('transfers')).then(docRows), getDocs(col('cash')).then(docRows)]);
    reads.entries += entries.length; reads.transfers += transfers.length; reads.cash += cash.length;
    return (handMemo = { entries, transfers, cash });
}

/** Entries dated from..to (inclusive), bounded and kept for the session; counts the reads once. */
export async function entriesIn(from, to) {
    const hit = covered.some((r) => r[0] <= from && r[1] >= to), rows = await loadRows('entries', from, to);
    if (!hit) { covered.push([from, to]); reads.entries += rows.length; }
    return rows;
}

export const hasDetail = () => !!detailMemo;
/** Every entry, transfer and cash row (about the number of rows you have; once per session): one-offs, regular payments, unusual transactions, hand cash. */
export async function detail() {
    if (detailMemo) return detailMemo;
    const all = '9999-12-31', from = '0000-01-01';
    const [entries, transfers, cash] = await Promise.all([loadRows('entries', from, all), loadRows('transfers', from, all), loadRows('cash', from, all)]);
    reads.entries += entries.length; reads.transfers += transfers.length; reads.cash += cash.length; covered.push([from, all]);
    runMemo = null;
    return (detailMemo = { entries, transfers, cash });
}

/** Per label month / per category one-off amounts from the per-entry detail (LedgerSeries::detectOneOffs); {} without detail. */
function oneOffs(d) {
    if (!detailMemo) return { byYm: {}, byCat: {}, ids: new Set() };
    const rows = detailMemo.entries.filter((e) => e.type === 'EXPENSE' && ['NEEDS', 'WANTS'].includes(e.rule) && e.date <= d.today)
        .map((e) => ({ id: e.id, cat: String(e.categoryId), ym: M.monthKey(e.date, d.mode), amount: e.amount }));
    const ids = new Set(detectOneOffs(rows)), byYm = {}, byCat = {};
    for (const r of rows) if (ids.has(r.id)) { byYm[r.ym] = (byYm[r.ym] || 0) + r.amount; ((byCat[r.cat] ??= {})[r.ym] = (byCat[r.cat][r.ym] || 0) + r.amount); }
    return { byYm, byCat, ids };
}

/** analytics:run in the browser (completed months only). Cached for the session. */
export async function analyticsRun() {
    if (runMemo) return runMemo;
    const d = await base(), o = oneOffs(d), cutoff = cells(d.months, d.mode, d.today), to = addDays(M.currentMonth(d.mode, d.today)[0], -1);
    const mon = monthly(cutoff, d.cats, d.mode, { to, oneOff: o.byYm }), catM = categoryMonthly(cutoff, d.cats, d.mode, { to });
    let closings = d.balances;
    if (detailMemo) {
        const hr = handCashRows(detailMemo), acc = accounts(hr, hr.reduce((a, r) => (r.date < a ? r.date : a), d.today), d.today, d.mode);
        closings = Object.fromEntries(Object.entries(acc).map(([k, a]) => [k, a.closing]));
    }
    const res = run({ monthly: mon, catMonthly: catM, oneOffByCat: o.byCat, cats: d.cats, mode: d.mode, today: d.today, detail: detailMemo, closings });
    return (runMemo = { ...res, computedAt: new Date(), monthlyMap: mon, oneOff: o, detail: !!detailMemo, mode: d.mode });
}

const roles = { debt: ['LOAN', 'DPSLOAN', 'CREDITCARD', 'MYLOAN'] };
/** AnalyticsReportController::accounts(): balance, 12-month flows, last activity, idle flag, monthly closings. Flows need the detail rows. */
export async function accountDetails() {
    const d = await base(), todayD = d.today;
    const cur = M.monthOf(todayD, d.mode), from = M.monthRange(...Object.values(M.shiftMonth(cur, -23)), d.mode)[0], out = {};
    if (detailMemo) {
        const hc = handCashRows(detailMemo).filter((r) => r.date <= todayD), acc = accounts(hc, from, todayD, d.mode), last = {};
        for (const r of hc) if (!last[r.account] || r.date > last[r.account]) last[r.account] = r.date;
        for (const [name, a] of Object.entries(acc).sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
            const year = Object.values(a.months).slice(-12), s = (k) => Math.round(year.reduce((t, m) => t + m[k], 0) * 100) / 100;
            const role = LIQUID.includes(name) ? 'everyday' : roles.debt.includes(name) ? 'debt' : 'savings', quiet = last[name] ? Math.floor((new Date(`${todayD}T00:00:00Z`) - new Date(`${last[name]}T00:00:00Z`)) / 864e5) : null;
            out[name] = { name: name.replace(/_/g, ' '), role, balance: a.closing, in: s('in'), out: s('out'), transfer_in: s('transfer_in'), transfer_out: s('transfer_out'),
                net: Math.round((s('in') + s('transfer_in') - s('out') - s('transfer_out')) * 100) / 100, last_activity: last[name] ?? null, idle: role === 'everyday' && a.closing >= 1000 && quiet !== null && quiet >= 90,
                months: Object.keys(a.months), balances: Object.values(a.months).map((m) => m.closing) };
        }
    } else {
        for (const [name, bal] of Object.entries(d.balances).sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
            const role = LIQUID.includes(name) ? 'everyday' : roles.debt.includes(name) ? 'debt' : 'savings';
            out[name] = { name: name.replace(/_/g, ' '), role, balance: bal, in: null, out: null, transfer_in: 0, transfer_out: 0, net: null, last_activity: null, idle: false, months: [], balances: [] };
        }
    }
    return Object.fromEntries(Object.entries(out).sort((x, y) => (x[1].role !== 'everyday') - (y[1].role !== 'everyday') || -Math.abs(x[1].balance) + Math.abs(y[1].balance)));
}

/** PeriodContext::build for a range: comparisons, unusual month, forecast, unusual items, data-quality note. */
export async function contextFor(start, end) {
    const d = await base(), o = oneOffs(d), res = await analyticsRun();
    const c = periodContext(d, start, end, { oneOff: o.byYm, first: d.first });
    let unusual = null;
    if (c.whole === 1) {
        const [a] = M.monthRange(...Object.values(M.shiftMonth(M.monthOf(c.from, d.mode), -12)), d.mode), from = a > d.first ? a : d.first;
        const hist = monthly(cells(d.months, d.mode, d.today), d.cats, d.mode, { from, to: c.to, oneOff: o.byYm }), keys = Object.keys(hist);
        if (keys.length === 13) { const hit = monthAnomalies(keys.map((k) => hist[k].expense)).find((x) => x.idx === 12); unusual = hit ? { usual: Math.round(hit.expected), score: Math.round(hit.z * 10) / 10 } : false; }
    }
    const forecast = {};
    for (const key of ['income', 'core']) {
        const s = res.series.find((x) => x.name === key), f = s?.forecast[0];
        if (f) { const m = s.models.find((x) => x.model === s.chosen); forecast[key] = { month: res.future[0], expected: Math.round(f.mean), range_80: [Math.round(f.lo80), Math.round(f.hi80)], model: s.chosen, backtest_mase: m?.mase != null ? Math.round(m.mase * 100) / 100 : null }; }
    }
    const k1 = M.monthKey(c.from, d.mode), k2 = M.monthKey(c.to, d.mode), names = Object.fromEntries(d.cats.map((x) => [String(x.id), x.name]));
    const anomalies = res.series.filter((s) => ['income', 'expense', 'core'].includes(s.name)).flatMap((s) => s.anomalies.map((a) => ({ series: s.name, month: res.months[s.offset + a.idx] }))).filter((a) => a.month >= k1 && a.month <= k2);
    const ids = new Set(res.transactions.map((t) => t.id)), tx = detailMemo ? detailMemo.entries.filter((e) => ids.has(e.id) && e.date >= c.from && e.date <= c.to)
        .map((e) => ({ date: e.date, name: e.name, amount: e.amount, category: names[String(e.categoryId)] ?? 'Unknown', reason: res.transactions.find((t) => t.id === e.id).reason })).sort((a, b) => (a.date < b.date ? 1 : -1)) : [];
    const ctx = { ...c, unusual, forecast, anomalies, transactions: tx, detail: !!detailMemo,
        quality: { cut_at_today: end > d.today, one_offs: o.ids.size ? [...o.ids].filter((id) => detailMemo.entries.some((e) => e.id === id && e.date >= c.from && e.date <= c.to)).length : 0, comma_amounts: 0, months_without_entries: c.current.empty_months } };
    return { ctx, ...contextMetrics(ctx) };
}

export { budgetUtilization, monthFlags };
