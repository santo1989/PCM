// Ports of the report-side analytics (LedgerSeries, ForecastingEngine::rangeOutlook, PatternAnalyzer, AnomalyDetector severity, Inflation)
// working from month summaries (model.js) instead of SQL. Pure JS. Money is taka; months are label months 'YYYY-MM' of `mode`.
// Not ported: CashFlow, Engine.php, FinancialAnalyticsService::anomalies/livePace, InsightEngine, FinancialAnalysisService (see final report).
import * as M from '../model.js';
import { median, mad, linearForecast, round } from './timeseries.js';

const sum = (a) => a.reduce((s, v) => s + v, 0);
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
export const ymLabel = (k) => `${MON[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
export const shiftYm = (k, n) => { const { y, m } = M.shiftMonth({ y: +k.slice(0, 4), m: +k.slice(5, 7) }, n); return `${y}-${pad(m)}`; };
export const monthsBetween = (a, b) => { const out = []; for (let k = a; k <= b; k = shiftYm(k, 1)) out.push(k); return out; };

/**
 * Flat ledger cells from month summaries: [{ date, kind:'INCOME'|'EXPENSE', cat, amount, ym }] (one per day and category).
 * Days after `cutoff` are left out (LedgerSeries ignores rows dated after today). Category 34 stays in, as in the PHP ledger series.
 */
export function cells(months, mode = 'calendar', cutoff = M.today()) {
    const out = [];
    for (const [cal, doc] of Object.entries(months)) {
        for (const [key, kind] of [['i', 'INCOME'], ['e', 'EXPENSE']]) {
            for (const [dd, cs] of Object.entries(doc?.[key] || {})) {
                const date = `${cal}-${dd}`;
                if (date > cutoff) continue;
                for (const [cat, p] of Object.entries(cs)) if (p) out.push({ date, kind, cat, amount: M.taka(p), ym: M.monthKey(date, mode) });
            }
        }
    }
    return out;
}
export const firstDate = (cs) => cs.reduce((a, c) => (a === null || c.date < a ? c.date : a), null);

/** LedgerSeries::monthly: totals per month, zero-filled; buckets by the category's rule. oneOff: { ym: amount } of needs/wants one-offs (detectOneOffs). */
export function monthly(cs, categories, mode = 'calendar', { from, to = M.today(), oneOff = {} } = {}) {
    const rule = Object.fromEntries(categories.map((c) => [String(c.id), c.rule]));
    from ??= firstDate(cs);
    if (!from) return {};
    const out = {};
    for (const ym of monthsBetween(M.monthKey(from, mode), M.monthKey(to, mode))) out[ym] = { income: 0, expense: 0, needs: 0, wants: 0, savings: 0, other: 0, core: 0, one_off: 0 };
    for (const c of cs) {
        const m = out[c.ym];
        if (!m || c.date < from || c.date > to) continue;
        if (c.kind === 'INCOME') { m.income += c.amount; continue; }
        m.expense += c.amount;
        const b = { NEEDS: 'needs', WANTS: 'wants', SAVINGS: 'savings' }[rule[c.cat]] ?? 'other';
        m[b] += c.amount;
        if (b === 'needs' || b === 'wants') m.core += c.amount;
    }
    for (const [ym, m] of Object.entries(out)) {
        const o = Math.min(oneOff[ym] || 0, m.core);
        m.core -= o; m.one_off += o;
        for (const k of Object.keys(m)) m[k] = round(m[k], 2);
        Object.assign(m, monthFlags(ym, mode));
    }
    return out;
}

/** LedgerSeries::categoryMonthly. true_zero[ym] is true when the ledger has any row that month. */
export function categoryMonthly(cs, categories, mode = 'calendar', { from, to = M.today() } = {}) {
    from ??= firstDate(cs);
    if (!from) return { categories: {}, true_zero: {} };
    const months = monthsBetween(M.monthKey(from, mode), M.monthKey(to, mode)), out = {}, recorded = {};
    for (const c of categories) out[c.id] = { name: c.name, type: c.type, rule: c.rule, months: Object.fromEntries(months.map((m) => [m, 0])) };
    for (const c of cs) { if (c.date < from || c.date > to) continue; recorded[c.ym] = true; if (out[c.cat]) out[c.cat].months[c.ym] += c.amount; }
    return { categories: out, true_zero: Object.fromEntries(months.map((m) => [m, !!recorded[m]])) };
}

/** Closing balance per account per label month, from month summaries 'a' (calendar months; in-flow/transfer split needs rows, not ported). */
export function accountClosings(months, mode = 'calendar', { to = M.today() } = {}) {
    const keys = Object.keys(months).sort(), out = {};
    const end = M.monthKey(to, mode);
    const run = {};
    for (const k of monthsBetween(keys[0], keys.at(-1) > end ? keys.at(-1) : end)) {
        for (const [acc, p] of Object.entries(months[k]?.a || {})) run[acc] = (run[acc] || 0) + p;
        for (const [acc, p] of Object.entries(run)) (out[acc] ??= {})[k] = M.taka(p);
    }
    return out;
}

/**
 * LedgerSeries::detectOneOffs. rows: [{ id, cat, ym, amount }] of EXPENSE NEEDS/WANTS entries up to today.
 * Needs per-entry rows: load them with data/ledger.js loadRows (reads = number of entries in the range).
 */
export function detectOneOffs(rows) {
    const byMonth = {}, byCat = {};
    for (const r of rows) { byMonth[r.ym] = (byMonth[r.ym] || 0) + r.amount; (byCat[r.cat] ??= []).push(r); }
    if (!Object.keys(byMonth).length) return [];
    const floor = 0.25 * median(Object.values(byMonth));
    const ids = [];
    for (const list of Object.values(byCat)) {
        if (list.length < 5) continue;
        const amounts = list.map((r) => r.amount), med = median(amounts), md = mad(amounts);
        for (const r of list) {
            const outlier = md > 0 ? (r.amount - med) / md > 5 : r.amount > 3 * med;
            if (!outlier || r.amount < floor) continue;
            if (!list.some((o) => o.ym !== r.ym && Math.abs(o.amount - r.amount) <= 0.1 * r.amount)) ids.push(r.id);
        }
    }
    return ids;
}

/** Ramadan days, Eid-ul-Fitr and Eid-ul-Adha in a label month (Umm al-Qura calendar, like the PHP). */
export function monthFlags(ym, mode = 'calendar') {
    const fmt = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { timeZone: 'UTC', month: 'numeric', day: 'numeric' });
    const f = { ramadan_days: 0, eid_fitr: false, eid_adha: false };
    const [a, b] = M.monthRange(+ym.slice(0, 4), +ym.slice(5, 7), mode);
    for (let d = M.parse(a); M.ymd(d) <= b; d.setUTCDate(d.getUTCDate() + 1)) {
        const parts = Object.fromEntries(fmt.formatToParts(d).map((p) => [p.type, p.value])), hm = +parts.month - 1, hd = +parts.day;
        if (hm === 8) f.ramadan_days++;
        f.eid_fitr ||= hm === 9 && hd === 1;
        f.eid_adha ||= hm === 11 && hd === 10;
    }
    return f;
}

/** Inflation::factors: month => index(until) / index(month). rates: { 'YYYY-MM': percent } (config/cpi.php). */
export function inflationFactors(rates, until) {
    const keys = Object.keys(rates).sort();
    if (!keys.length) return {};
    const index = {};
    let level = 100, rate = rates[keys[0]];
    for (const ym of monthsBetween(keys[0], until > keys.at(-1) ? until : keys.at(-1))) { rate = rates[ym] ?? rate; level *= (1 + rate / 100) ** (1 / 12); index[ym] = level; }
    const now = index[until] ?? Object.values(index).at(-1);
    return Object.fromEntries(Object.entries(index).map(([k, v]) => [k, now / v]));
}

/**
 * ForecastingEngine::rangeOutlook from cells. start/end 'YYYY-MM-DD' (the report's range), now = today.
 * Uses every category (incl. 34) like the SQL did. Returns the same keys as PHP.
 */
export function rangeOutlook(cs, categories, mode, start, end, ahead = 3) {
    const last = M.monthKey(end, mode), months = Math.min(Math.max(monthsBetween(M.monthKey(start, mode), last).length, 6), 24);
    const keys = monthsBetween(shiftYm(last, -(months - 1)), last), labels = keys.map(ymLabel);
    const idx = { INCOME: { all: {} }, EXPENSE: { all: {} } };
    for (const c of cs) { const t = idx[c.kind]; t.all[c.ym] = (t.all[c.ym] || 0) + c.amount; (t[c.cat] ??= {})[c.ym] = (t[c.cat][c.ym] || 0) + c.amount; }
    const series = (type, cat = 'all') => keys.map((k) => idx[type][cat]?.[k] ?? 0);
    const income = series('INCOME'), expense = series('EXPENSE');
    const fi = linearForecast(income, ahead), fe = linearForecast(expense, ahead), clamp = (v) => v.map((x) => Math.max(x, 0));
    const fl = Array.from({ length: ahead }, (_, i) => ymLabel(shiftYm(last, i + 1)));
    const incomeNext = clamp(fi.forecast), expenseNext = clamp(fe.forecast);
    const trend = (values, slope) => { const avg = sum(values) / Math.max(values.length, 1); return avg > 0 ? slope / avg * 100 : 0; };
    let budgets = [], savings = [];
    for (const c of categories.filter((x) => x.type === 'EXPENSE').sort((a, b) => Number(a.id) - Number(b.id))) {
        const h = series('EXPENSE', String(c.id));
        if (sum(h) <= 0) continue;
        const next = Math.max(linearForecast(h, 1).forecast[0], 0), med = [...h].sort((a, b) => a - b)[Math.floor(h.length / 2)];
        const recent = sum(h.slice(-3)) / Math.min(3, h.length), average = sum(h) / h.length;
        budgets.push({ category: c.name, average, forecast: next, suggested: Math.ceil(Math.min(next, average) / 100) * 100 });
        if (med > 0 && recent > med * 1.15) savings.push({ category: c.name, recent, usual: med, potential: recent - med });
    }
    budgets = budgets.map((r, i) => [r, i]).sort((a, b) => b[0].suggested - a[0].suggested || a[1] - b[1]).map((x) => x[0]);
    savings = savings.map((r, i) => [r, i]).sort((a, b) => b[0].potential - a[0].potential || a[1] - b[1]).map((x) => x[0]);
    return { window: { from: labels[0], to: labels.at(-1), months }, history: { labels, income, expense },
        forecast: { labels: fl, income: incomeNext, expense: expenseNext, net: incomeNext.map((v, i) => v - expenseNext[i]) },
        trend: { income: trend(income, fi.slope), expense: trend(expense, fe.slope) }, budgets, savings: savings.slice(0, 6), savings_total: sum(savings.map((s) => s.potential)) };
}

/** PatternAnalyzer::dayOfWeekSpending for a date range from cells. */
export function dayOfWeekSpending(cs, start, end) {
    const order = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], totals = Object.fromEntries(order.map((d) => [d, 0])), occ = { ...totals };
    const dow = (date) => order[(M.parse(date).getUTCDay() + 6) % 7];
    for (const c of cs) if (c.kind === 'EXPENSE' && c.date >= start && c.date <= end) totals[dow(c.date)] += c.amount;
    for (let d = M.parse(start); M.ymd(d) <= end; d.setUTCDate(d.getUTCDate() + 1)) occ[dow(M.ymd(d))]++;
    return order.map((day) => ({ day, total: totals[day], average: occ[day] > 0 ? totals[day] / occ[day] : 0 }));
}

/** PatternAnalyzer::ruleTrend: needs/wants/savings share of spending for the `n` label months ending at `today`'s month. */
export function ruleTrend(cs, categories, mode, today = M.today(), n = 6) {
    const rule = Object.fromEntries(categories.map((c) => [String(c.id), c.rule])), cur = M.monthKey(today, mode);
    const out = { labels: [], needs: [], wants: [], savings: [] };
    for (let i = n - 1; i >= 0; i--) {
        const k = shiftYm(cur, -i), by = { NEEDS: 0, WANTS: 0, SAVINGS: 0 };
        let total = 0;
        for (const c of cs) if (c.kind === 'EXPENSE' && c.ym === k) { total += c.amount; if (rule[c.cat] in by) by[rule[c.cat]] += c.amount; }
        out.labels.push(ymLabel(k));
        for (const [r, key] of [['NEEDS', 'needs'], ['WANTS', 'wants'], ['SAVINGS', 'savings']]) out[key].push(total > 0 ? by[r] / total * 100 : 0);
    }
    return out;
}

/** PatternAnalyzer::seasonalNotes. The PHP counts the whole current month, so pass cells(months, mode, "9999-12-31") (no cutoff). */
export function seasonalNotes(cs, mode, today = M.today()) {
    const cur = M.monthKey(today, mode), y = +cur.slice(0, 4), m = cur.slice(5, 7);
    const spend = (k) => sum(cs.filter((c) => c.kind === 'EXPENSE' && c.ym === k).map((c) => c.amount));
    const prior = [1, 2, 3].map((i) => spend(`${y - i}-${m}`)).filter((v) => v > 0);
    if (prior.length < 2) return [];
    const avg = sum(prior) / prior.length, change = (spend(cur) - avg) / avg * 100;
    if (avg <= 0 || Math.abs(change) < 15) return [];
    const name = new Date(Date.UTC(y, +m - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
    return [{ type: change > 0 ? 'warning' : 'success', message: `${name} spending is typically ${change > 0 ? 'higher' : 'lower'} year-over-year — this ${name} is ${change > 0 ? '+' : ''}${Math.round(change)}% versus the average of the last ${prior.length} years.` }];
}

/** AnomalyDetector::classifySeverity */
export const severity = (v) => (v >= 75 ? 'critical' : v >= 40 ? 'high' : v >= 15 ? 'medium' : 'low');
