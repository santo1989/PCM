// Port of app/Services/BudgetPredictor.php working from month summaries (model.js) instead of SQL.
// Months are label-month keys 'YYYY-MM' (calendar or official, per `mode`). Money is taka.
import { ensemble, median, theilSen, normalCdf, round } from './timeseries.js';
import * as M from '../model.js';

export const CAP = 0.70;
const CUT_ORDER = [['WANTS', 0.60], ['OTHER', 0.40], ['NEEDS', 0.20]];
export const INSTALLMENT_ACCOUNTS = ['DPS', 'ISLAMIC_DPS', 'FD'];
export const LIQUID_ACCOUNTS = ['CASH', 'PETI', 'CITY_BANK', 'CITY_BANK_ISLAMIC', 'SONALI_BANK_GULSHAN', 'SONALI_BANK_TONGI', 'DBBL', 'PBL', 'MOBILE_BKASH', 'MOBILE_ROCKET', 'MOBILE_NAGAD'];
export const ALLOCATION = { installments: 0.70 * 0.20, savings: 0.20, invest: 0.10 };
const sum = (a) => a.reduce((s, v) => s + v, 0);
const pad = (n) => String(n).padStart(2, '0');
const nextYm = (k) => { const t = +k.slice(0, 4) * 12 + +k.slice(5, 7); return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
const prevYm = (k) => { const t = +k.slice(0, 4) * 12 + +k.slice(5, 7) - 2; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
/** "now" as milliseconds of the local wall clock read as UTC, so it compares with month ranges. */
export const clockNow = (d = new Date()) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
const sec = (date, end) => (end ? Date.parse(`${date}T23:59:59Z`) : Date.parse(`${date}T00:00:00Z`));

/**
 * Inputs of the predictor from month summaries. extras (rows are needed, summaries cannot tell linked from unlinked cash):
 *   installments: { 'YYYY-MM': taka } monthly SAVE rows to DPS/ISLAMIC_DPS/FD that are not linked to an entry (monthlyFromRows)
 *   invested:     { 'YYYY-MM': taka } net INVESTMENT account flow per month
 * categories: model.js categories docs. budgets: { lines } saved budget docs by label month { 'YYYY-MM': {lines} }.
 */
export function inputsFromMonths(months, categories, { mode = 'calendar', installments = {}, invested = {}, budgets = {}, now = clockNow() } = {}) {
    const totals = {}, spend = {}, salary = {};
    let first = null;
    for (const [cal, doc] of Object.entries(months)) {
        for (const [key, byDay] of [['e', doc?.e], ['i', doc?.i]]) {
            for (const [dd, cats] of Object.entries(byDay || {})) {
                const date = `${cal}-${dd}`, ym = M.monthKey(date, mode);
                for (const [cat, p] of Object.entries(cats)) {
                    if (!p) continue;
                    if (!first || date < first) first = date;
                    if (key === 'i') { if (cat === '1') salary[ym] = (salary[ym] || 0) + p; continue; }
                    if (M.NOT_SPENDING.includes(cat)) continue;
                    (totals[cat] ??= {})[ym] = (totals[cat][ym] || 0) + p;
                    spend[ym] = (spend[ym] || 0) + p;
                }
            }
        }
    }
    const t = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, M.taka(v)]));
    return {
        categories: categories.filter((c) => c.type === 'EXPENSE' && !M.NOT_SPENDING.includes(String(c.id))).sort((a, b) => Number(a.id) - Number(b.id)),
        totals: Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, t(v)])), spend: t(spend), salary: t(salary),
        installments, invested, balances: M.balances(months), first: first ? M.monthKey(first, mode) : null, mode, now, budgets,
        standing: Object.fromEntries(categories.filter((c) => c.type === 'EXPENSE' && c.monthlyBudget > 0 && !M.NOT_SPENDING.includes(String(c.id))).map((c) => [c.id, c.monthlyBudget])),
    };
}

/** Monthly totals of rows [{date, amount, sign?}] grouped by label month. */
export function monthlyFromRows(rows, mode = 'calendar') {
    const out = {};
    for (const r of rows) { const k = M.monthKey(r.date, mode); out[k] = Math.round(((out[k] || 0) + (r.sign ?? 1) * M.poisha(r.amount))) ; }
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, M.taka(v)]));
}

export class BudgetPredictor {
    constructor(inp) { this.i = inp; this.memo = {}; this.cats = new Map(inp.categories.map((c) => [String(c.id), c])); }

    /** Months from the first data month up to (not including) `month`; a running month = spend so far + remaining share of its forecast. */
    series(byYm, month) {
        const out = [];
        if (!this.i.first) return out;
        for (let m = this.i.first; m < month; m = nextYm(m)) {
            let actual = byYm[m] ?? 0;
            const [a, b] = M.monthRange(+m.slice(0, 4), +m.slice(5, 7), this.i.mode);
            const start = sec(a, false), end = sec(b, true);
            if (end > this.i.now) {
                const left = Math.min(1, (end - this.i.now) / (end - start));
                actual += left * Math.max(0, ensemble(out).forecast - actual);
            }
            out.push(actual);
        }
        return out;
    }
    model(key, byYm, month) { return (this.memo[`${key}@${month}`] ??= ensemble(this.series(byYm, month))); }
    categoryModel(cat, month) { return this.model(`cat${cat}`, this.i.totals[cat] ?? {}, month); }
    actual(cat, month) { return this.i.totals[cat]?.[month] ?? 0; }
    rule(cat) { const r = this.cats.get(String(cat))?.rule; return ['NEEDS', 'WANTS', 'SAVINGS'].includes(r) ? r : 'OTHER'; }

    income(month) {
        const got = this.i.salary[month] ?? 0;
        if (got > 0) return [got, 'actual'];
        const recent = this.series(this.i.salary, month).filter((v) => v).slice(-3);
        const f = this.model('salary', this.i.salary, month).forecast;
        return [round(recent.length ? Math.min(f, median(recent)) : f), 'forecast'];
    }
    counted(inst, income) { return round(Math.min(inst, income * ALLOCATION.installments)); }

    predict(month, reduction = 0) {
        const [income, source] = this.income(month);
        const limit = round(income * CAP, 2);
        const installments = round(this.model('installments', this.i.installments, month).forecast);
        const counted = this.counted(installments, income);
        const cap = Math.max(0, limit - counted);
        reduction = Math.max(0, Math.min(0.9, reduction));
        let rows = [];
        for (const c of this.i.categories) {
            const m = this.categoryModel(c.id, month), f = round(m.forecast);
            if (f <= 0) continue;
            const rule = this.rule(c.id);
            rows.push({ category_id: String(c.id), name: c.name, rule, forecast: f, lo: round(m.lo), hi: round(m.hi), method: m.method, budget: rule === 'SAVINGS' ? f : round(f * (1 - reduction)) });
        }
        let excess = sum(rows.map((r) => r.budget)) - cap;
        for (const [rule, maxShare] of CUT_ORDER) {
            if (excess <= 0 || income <= 0) break;
            const room = new Map();
            for (const r of rows) if (r.rule === rule) room.set(r, Math.max(0, r.budget - r.forecast * (1 - maxShare)));
            const available = sum([...room.values()]);
            if (available <= 0) continue;
            const take = Math.min(excess, available);
            for (const [r, v] of room) r.budget = round(r.budget - take * v / available);
            excess -= take;
        }
        rows = rows.map((r, i) => [r, i]).sort((a, b) => b[0].budget - a[0].budget || a[1] - b[1]).map((x) => x[0]);
        const totalBudget = sum(rows.map((r) => r.budget));
        return { month, income, income_source: source, limit, installments, installments_counted: counted, spend_cap: cap, rows,
            total_forecast: sum(rows.map((r) => r.forecast)), total_budget: totalBudget, fits: income > 0 && totalBudget <= cap + 1, gap: Math.max(0, totalBudget - cap) };
    }

    budgetFor(month) {
        const saved = this.i.budgets[month]?.lines;
        if (saved && Object.keys(saved).length) return [saved, 'saved'];
        const s = this.i.standing;
        return [s, Object.keys(s).length ? 'standing' : 'none'];
    }

    compare(month) {
        const plan = this.predict(month);
        const [saved, src] = this.budgetFor(month);
        const source = src === 'none' ? 'model' : src;
        const planBy = new Map(plan.rows.map((r) => [r.category_id, r]));
        const ids = [...new Set([...planBy.keys(), ...Object.keys(saved), ...this.i.categories.map((c) => String(c.id)).filter((id) => this.actual(id, month) > 0)])];
        let rows = [];
        for (const id of ids) {
            if (!this.cats.has(id)) continue;
            const p = planBy.get(id);
            const budget = source !== 'model' ? Number(saved[id] ?? 0) : (p?.budget ?? 0), actual = this.actual(id, month);
            rows.push({ category_id: id, name: this.cats.get(id).name, rule: this.rule(id), budget, actual, expected_lo: p?.lo ?? 0, expected_hi: p?.hi ?? 0, gap: budget - actual,
                used_percent: budget > 0 ? round(actual / budget * 100) : null, unusual: actual > (p?.hi ?? Infinity), overruns: this.overruns(id, month) });
        }
        rows = rows.map((r, i) => [r, i]).sort((a, b) => a[0].gap - b[0].gap || a[1] - b[1]).map((x) => x[0]);
        const totalActual = sum(rows.map((r) => r.actual));
        const installments = this.i.installments[month] ?? 0;
        const [income, incomeSource] = this.income(month);
        const limit = round(income * CAP, 2), counted = this.counted(installments, income), excess = totalActual + counted - limit;
        const cur = M.monthKey(M.today(), this.i.mode);
        return { month, label: M.label({ y: +month.slice(0, 4), m: +month.slice(5, 7) }), budget_source: source, income, income_source: incomeSource, limit, installments,
            installments_counted: counted, total_budget: sum(rows.map((r) => r.budget)), total_actual: totalActual,
            actual_percent_of_income: income > 0 ? round((totalActual + counted) / income * 100, 1) : null, over_limit: Math.max(0, excess), is_current: month === cur,
            rows, cuts: this.cuts(rows, excess), accuracy: this.accuracy(month) };
    }

    overruns(cat, month) {
        const m = this.categoryModel(cat, month);
        let n = 0;
        m.errors.forEach((err, i) => { const f = m.actuals[i] - err; if (f > 0 && err > 0.1 * f) n++; });
        return n;
    }

    cuts(rows, excess) {
        if (excess <= 0) return [];
        const pri = { WANTS: 0, OTHER: 1, NEEDS: 2, SAVINGS: 3 };
        const key = (r) => [r.gap < 0 ? 0 : 1, pri[r.rule], r.gap];
        const sorted = rows.map((r, i) => [r, i]).sort((a, b) => { const x = key(a[0]), y = key(b[0]); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || a[1] - b[1]; }).map((x) => x[0]);
        const cuts = [];
        for (const r of sorted) {
            if (excess <= 0 || r.rule === 'SAVINGS' || r.actual <= 0) continue;
            const share = Object.fromEntries(CUT_ORDER)[r.rule] ?? 0;
            const amount = round(Math.min(excess, r.gap < 0 ? -r.gap : r.actual * share));
            if (amount > 0) { cuts.push({ name: r.name, rule: r.rule, amount }); excess -= amount; }
        }
        return cuts;
    }

    accuracy(month) {
        const m = this.model('spend', this.i.spend, month), pct = [];
        m.errors.forEach((err, i) => { if (m.actuals[i] > 0) pct.push(Math.abs(err) / m.actuals[i]); });
        return pct.length ? round(sum(pct) / pct.length * 100, 1) : null;
    }

    analytics(month) {
        const plan = this.predict(month), total = this.model('spend', this.i.spend, month);
        const spendH = this.series(this.i.spend, month), salaryH = this.series(this.i.salary, month);
        const errs = total.errors;
        const sigma = errs.length > 1 ? Math.sqrt(sum(errs.map((e) => e ** 2)) / (errs.length - 1)) : 0;
        const risk = sigma > 0 ? 1 - normalCdf((plan.spend_cap - total.forecast) / sigma) : null;
        const rates = [];
        for (let i = Math.max(0, salaryH.length - 6); i < salaryH.length; i++) if (salaryH[i] > 0) rates.push((salaryH[i] - spendH[i]) / salaryH[i]);
        const bal = this.i.balances, by = (list) => sum(list.map((a) => bal[a] ?? 0));
        const liquid = by(LIQUID_ACCOUNTS), longTerm = by(INSTALLMENT_ACCOUNTS);
        const needs = sum(plan.rows.map((r) => (r.rule === 'NEEDS' ? r.forecast : 0)));
        const recentInvest = this.series(this.i.invested, month).slice(-6);
        return {
            month, label: M.label({ y: +month.slice(0, 4), m: +month.slice(5, 7) }), income: plan.income, income_source: plan.income_source,
            spend_forecast: round(total.forecast), spend_lo: round(total.lo), spend_hi: round(total.hi), spend_method: total.method,
            weights: Object.fromEntries(Object.entries(total.weights).map(([k, w]) => [k, round(w * 100)])), accuracy: this.accuracy(month), spend_cap: plan.spend_cap,
            overspend_risk: risk === null ? null : round(risk * 100), trend_per_month: round(theilSen(spendH.slice(-12))),
            savings_rate: rates.length ? round(median(rates) * 100, 1) : null, liquid: round(liquid), long_term: round(longTerm), invested_balance: round(bal.INVESTMENT ?? 0),
            runway_months: total.forecast > 0 ? round(liquid / (total.forecast + plan.installments), 1) : null, gap: plan.gap, spend_bias: round(total.bias),
            emergency_target: round(6 * needs), installments: plan.installments, installments_target: round(plan.income * ALLOCATION.installments),
            savings_target: round(plan.income * ALLOCATION.savings), invest_monthly: round(median(recentInvest)), invest_target: round(plan.income * ALLOCATION.invest),
        };
    }
}
export { prevYm };
