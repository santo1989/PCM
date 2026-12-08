// Ports of FinancialAnalyticsService, FinancialAnalysisService, InsightEngine, NaturalLanguageGenerator, RecommendationsGenerator,
// AnomalyDetector, MLPipeline::run and PeriodContext (analytics-context) working from ledger cells (engine/reports.js cells()).
// Pure JS, no Firebase. Money is taka, months are label months 'YYYY-MM' of `mode`.
//
// The data bag `d` every function takes:
//   cs       cells(months, mode, '9999-12-31')  every day/category cell, future-dated ones too (the PHP services sum rows up to the range end)
//   cats     categories docs                    mode 'calendar'|'official'      today 'YYYY-MM-DD'
//   balance  sum of every account balance (HandCash SAVE minus WIDROWS)          balances  { ACCOUNT: taka }
//   inv      [{ date, net }] INVESTMENT account movements (SAVE +, WIDROWS -)  -- only needed by the investment widgets
//   budgets  { 'YYYY-MM': { categoryId: amount } } the budget lines of each label month (ProjectedExpense rows)
// Like the PHP, expense includes category 34 (stock valuation rows) everywhere here.
import * as M from '../model.js';
import { median, quantile, linearForecast, round } from './timeseries.js';
import { shiftYm, ymLabel, monthsBetween, severity, dayOfWeekSpending, rangeOutlook } from './reports.js';
import { yearRange } from '../shell/calc.js';

const sum = (a) => a.reduce((s, v) => s + v, 0);
export const nf = (v, dec = 0) => Number(v).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
export const addDays = (date, n) => { const x = M.parse(date); x.setUTCDate(x.getUTCDate() + n); return M.ymd(x); };
export const daysBetween = (a, b) => Math.round((M.parse(b) - M.parse(a)) / 864e5);
const ymOf = (date, mode) => M.monthKey(date, mode);
const yearMonth = (ym) => ({ y: +ym.slice(0, 4), m: +ym.slice(5, 7) });
export const monthRangeOf = (ym, mode) => M.monthRange(+ym.slice(0, 4), +ym.slice(5, 7), mode);
const sumRange = (cs, kind, from, to, cat) => { let t = 0; for (const c of cs) if (c.kind === kind && c.date >= from && c.date <= to && (cat === undefined || c.cat === cat)) t += c.amount; return t; };
const byCat = (cs, kind, from, to) => { const o = {}; for (const c of cs) if (c.kind === kind && c.date >= from && c.date <= to) o[c.cat] = (o[c.cat] || 0) + c.amount; return o; };
const catNames = (d) => Object.fromEntries(d.cats.map((c) => [String(c.id), c.name]));
const curYm = (d) => ymOf(d.today, d.mode);
const stable = (a, cmp) => a.map((v, i) => [v, i]).sort((x, y) => cmp(x[0], y[0]) || x[1] - y[1]).map((x) => x[0]);
const dateLabel = (s) => `${new Date(`${s}T00:00:00Z`).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${+s.slice(8)}, ${s.slice(0, 4)}`;

// ---------- FinancialAnalyticsService ----------

export const currentCashBalance = (d) => d.balance;
export const burnRate = (d, start, end) => sumRange(d.cs, 'EXPENSE', start, end) / Math.max(daysBetween(start, end) + 1, 1);

export function projectedMonthEndBalance(d) {
    const [start, monthEnd] = M.currentMonth(d.mode, d.today);
    const elapsed = Math.max(daysBetween(start, d.today) + 1, 1), inMonth = daysBetween(start, monthEnd) + 1;
    const inc = sumRange(d.cs, 'INCOME', start, d.today), exp = sumRange(d.cs, 'EXPENSE', start, d.today);
    return d.balance + (inc / elapsed - exp / elapsed) * Math.max(inMonth - elapsed, 0);
}

export function budgetUtilization(d, ym) {
    const lines = d.budgets?.[ym] || {}, [from, to] = monthRangeOf(ym, d.mode), names = catNames(d), actual = byCat(d.cs, 'EXPENSE', from, to);
    const rows = Object.entries(lines).filter(([, v]) => Number(v) > 0).map(([id, v]) => {
        const projected = Number(v), act = actual[id] || 0;
        return { category_id: id, category_name: names[id] ?? 'Unknown', projected, actual: act, utilization_percent: projected > 0 ? act / projected * 100 : 0 };
    });
    return stable(rows, (a, b) => b.utilization_percent - a.utilization_percent);
}

export function savingsRateTrend(d, n = 3) {
    const cur = yearMonth(curYm(d)), months = [];
    for (let i = n - 1; i >= 0; i--) {
        const s = M.shiftMonth(cur, -i), [a, b] = M.monthRange(s.y, s.m, d.mode), inc = sumRange(d.cs, 'INCOME', a, b), exp = sumRange(d.cs, 'EXPENSE', a, b);
        months.push({ label: ymLabel(`${s.y}-${String(s.m).padStart(2, '0')}`), rate: inc > 0 ? (inc - exp) / inc * 100 : 0 });
    }
    return { months, average: months.length ? sum(months.map((m) => m.rate)) / months.length : 0 };
}

/** Per label month and category expense totals before `before` (a date): { cat: { ym: total } }. */
function history(d, before, only) {
    const out = {};
    for (const c of d.cs) if (c.kind === 'EXPENSE' && c.date < before && (!only || only.has(c.cat))) { const o = (out[c.cat] ??= {}); o[ymOf(c.date, d.mode)] = (o[ymOf(c.date, d.mode)] || 0) + c.amount; }
    return out;
}

export function anomalies(d, ym) {
    const [from, to] = monthRangeOf(ym, d.mode), cur = byCat(d.cs, 'EXPENSE', from, to), names = catNames(d), hist = history(d, from, new Set(Object.keys(cur)));
    const flagged = [];
    for (const [cat, amount] of Object.entries(cur)) {
        const h = Object.values(hist[cat] || {}).sort((a, b) => a - b);
        if (h.length < 4) continue;
        const p90 = quantile(h, 0.9);
        if (amount > p90 && p90 > 0) flagged.push({ category_id: cat, category_name: names[cat] ?? 'Unknown', current: amount, p90_historical: p90, over_percent: (amount - p90) / p90 * 100, potential_saving: amount - median(h) });
    }
    return stable(flagged, (a, b) => b.potential_saving - a.potential_saving);
}

const daysInPeriod = (d, ym) => { const [a, b] = monthRangeOf(ym, d.mode); return daysBetween(a, b) + 1; };

export function livePace(d, ym, historyMonths = 6) {
    const [from, to] = monthRangeOf(ym, d.mode), inPeriod = daysInPeriod(d, ym), isCur = ym === curYm(d);
    const elapsed = isCur ? daysBetween(from, d.today) + 1 : inPeriod, cur = byCat(d.cs, 'EXPENSE', from, to), names = catNames(d);
    const hist = history(d, from, new Set(Object.keys(cur))), rows = [];
    for (const [cat, amount] of Object.entries(cur)) {
        const pace = elapsed > 0 ? amount / elapsed : 0, paces = [];
        for (let i = 1; i <= historyMonths; i++) { const k = shiftYm(ym, -i), t = hist[cat]?.[k] || 0; if (t > 0) paces.push(t / daysInPeriod(d, k)); }
        if (!paces.length) continue;
        const avg = sum(paces) / paces.length;
        rows.push({ category_id: cat, category_name: names[cat] ?? 'Unknown', month_to_date: amount, days_elapsed: elapsed, current_daily_pace: pace, historical_daily_pace: avg,
            variance_percent: avg > 0 ? (pace - avg) / avg * 100 : 0, projected_month_total: pace * inPeriod, history_months_used: paces.length });
    }
    return stable(rows, (a, b) => b.variance_percent - a.variance_percent);
}

export function cashRunway(d) {
    const daily = burnRate(d, addDays(d.today, -90), d.today);
    return daily <= 0 ? Infinity : Math.max(d.balance, 0) / daily;
}

export function investmentContributionTrend(d, months = 12) {
    const cur = yearMonth(curYm(d)), out = [];
    let cumulative = 0;
    for (let i = months - 1; i >= 0; i--) {
        const s = M.shiftMonth(cur, -i), [a, b] = M.monthRange(s.y, s.m, d.mode);
        let net = 0;
        for (const r of d.inv || []) if (r.date >= a && r.date <= b) net += r.net;
        cumulative += net;
        out.push({ label: ymLabel(`${s.y}-${String(s.m).padStart(2, '0')}`), net_contributed: net, cumulative });
    }
    return out;
}

// ---------- FinancialAnalysisService ----------

export function resolveDateRange(f, mode, today) {
    const period = f.period || 'this_month', cur = M.monthOf(today, mode);
    const ago = (n) => { const s = M.shiftMonth(cur, -n); return M.monthRange(s.y, s.m, mode); };
    const curEnd = M.monthRange(cur.y, cur.m, mode)[1];
    let start, end, label;
    if (period === 'custom' && f.start_date && f.end_date) { start = f.start_date; end = f.end_date; label = `${dateLabel(start)} - ${dateLabel(end)}`; }
    else if (period === 'last_month') { [start, end] = ago(1); label = 'Last Month'; }
    else if (period === 'last_3_months') { start = ago(2)[0]; end = curEnd; label = 'Last 3 Months'; }
    else if (period === 'last_6_months') { start = ago(5)[0]; end = curEnd; label = 'Last 6 Months'; }
    else if (period === 'last_12_months') { start = ago(11)[0]; end = curEnd; label = 'Last 12 Months'; }
    else if (period === 'this_year') { [start, end] = yearRange(cur.y, mode); label = 'This Year'; }
    else if (period === 'last_year') { [start, end] = yearRange(cur.y - 1, mode); label = 'Last Year'; }
    else { [start, end] = M.currentMonth(mode, today); label = 'This Month'; }
    const e = M.monthOf(end, mode);
    return { start, end, label, year: e.y, month: e.m };
}

export function monthTotals(d, y, m) {
    const [a, b] = M.monthRange(y, m, d.mode), income = sumRange(d.cs, 'INCOME', a, b), expense = sumRange(d.cs, 'EXPENSE', a, b);
    return { income, expense, net: income - expense };
}

export function trendData(d, start, end) {
    const months = [];
    for (const ym of monthsBetween(ymOf(start, d.mode), ymOf(end, d.mode))) {
        const t = monthTotals(d, +ym.slice(0, 4), +ym.slice(5, 7));
        months.push({ label: ymLabel(ym), ...t, savings_rate: t.income > 0 ? (t.income - t.expense) / t.income * 100 : 0 });
    }
    const f = linearForecast(months.map((m) => m.expense), 3), last = ymOf(end, d.mode);
    return { labels: months.map((m) => m.label), income: months.map((m) => m.income), expense: months.map((m) => m.expense), net: months.map((m) => m.net), savings_rate: months.map((m) => m.savings_rate),
        forecast: { labels: [1, 2, 3].map((i) => ymLabel(shiftYm(last, i))), expense: f.forecast, lower: f.lower, upper: f.upper } };
}

export function categoryBreakdown(d, start, end, categoryId = null) {
    const names = catNames(d), by = byCat(d.cs, 'EXPENSE', start, end);
    const rows = Object.entries(by).filter(([c]) => !categoryId || c === String(categoryId)).sort((a, b) => b[1] - a[1]);
    const total = sum(rows.map((r) => r[1]));
    return rows.map(([id, amount]) => ({ category_id: id, category_name: names[id] ?? 'Unknown', amount, percent: total > 0 ? amount / total * 100 : 0 }));
}

/** Needs/Wants/Savings split. The rule of each cell is its category's rule (the entry's own rule is the same in this data). */
export function spendingByRule(d, start, end) {
    const rule = Object.fromEntries(d.cats.map((c) => [String(c.id), c.rule])), by = {};
    for (const c of d.cs) if (c.kind === 'EXPENSE' && c.date >= start && c.date <= end) by[rule[c.cat] ?? '0'] = (by[rule[c.cat] ?? '0'] || 0) + c.amount;
    const total = sum(Object.values(by));
    return stable(Object.entries(by).map(([r, t]) => ({ rule: r, total: t, percent: total > 0 ? t / total * 100 : 0 })), (a, b) => b.total - a.total);
}

export function budgetWidget(d, year, month) {
    const rows = budgetUtilization(d, `${year}-${String(month).padStart(2, '0')}`), p = sum(rows.map((r) => r.projected)), a = sum(rows.map((r) => r.actual));
    return { rows, total_projected: p, total_actual: a, overall_utilization_percent: p > 0 ? a / p * 100 : 0, over_budget_count: rows.filter((r) => r.utilization_percent > 100).length };
}

export const ANNUAL_RETURN = 0.07;
const compound = (principal, monthly, years) => { const n = years * 12, r = ANNUAL_RETURN / 12; return principal * (1 + r) ** n + monthly * (((1 + r) ** n - 1) / r); };

export function investmentWidget(d) {
    const trend = investmentContributionTrend(d, 12);
    const alloc = Object.entries(d.balances || {}).filter(([, v]) => v > 0), principal = sum(alloc.map((r) => r[1]));
    const asset_allocation = stable(alloc.map(([rule, balance]) => ({ rule, balance, percent: principal > 0 ? balance / principal * 100 : 0 })), (a, b) => b.balance - a.balance);
    const pos = trend.filter((m) => m.net_contributed > 0), monthly = pos.length ? sum(pos.map((m) => m.net_contributed)) / pos.length : 0;
    const projections = [5, 10, 20].map((years) => ({ years, projected_value: compound(principal, monthly, years) }));
    const cur = yearMonth(curYm(d));
    let annual = 0;
    for (let i = 0; i < 12; i++) { const s = M.shiftMonth(cur, -i), [a, b] = M.monthRange(s.y, s.m, d.mode); annual += sumRange(d.cs, 'EXPENSE', a, b); }
    const target = annual > 0 ? annual / 0.04 : 0;
    let eta = null;
    if (target > 0) { if (principal >= target) eta = 0; else for (let y = 1; y <= 40; y++) if (compound(principal, monthly, y) >= target) { eta = y; break; } }
    return { contribution_trend: trend, asset_allocation, total_invested: principal, monthly_contribution: monthly,
        compound_growth_projection: { assumed_annual_return_rate: ANNUAL_RETURN, assumptions: `No market-valuation data source exists in this app; projections assume a flat ${Math.round(ANNUAL_RETURN * 10000) / 100}% annual return compounded monthly on current holdings plus the average recent monthly contribution.`, projections },
        four_percent_rule: { target_amount: target, current_amount: principal, progress_percent: target > 0 ? principal / target * 100 : 0, eta_years: eta } };
}

export function monthlyComparison(d, year, month) {
    const prev = M.shiftMonth({ y: year, m: month }, -1), c = monthTotals(d, year, month), p = monthTotals(d, prev.y, prev.m);
    const pct = (a, b) => (b > 0 ? (a - b) / b * 100 : null), lab = (y, m) => ymLabel(`${y}-${String(m).padStart(2, '0')}`);
    return { current: { label: lab(year, month), ...c }, previous: { label: lab(prev.y, prev.m), ...p },
        income_change_percent: pct(c.income, p.income), expense_change_percent: pct(c.expense, p.expense), net_change_percent: pct(c.net, p.net) };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const healthLabel = (s) => (s >= 80 ? 'Excellent' : s >= 60 ? 'Good' : s >= 40 ? 'Fair' : s >= 20 ? 'Needs Attention' : 'Critical');

/** Weights 25/20/20/20/15: savings rate, budget adherence, investment growth, expense management, cash runway. */
export function healthScore(d) {
    const ym = curYm(d), rate = savingsRateTrend(d, 3).average, savings = clamp(rate / 20 * 100, 0, 100);
    const rows = budgetUtilization(d, ym), noBudget = !rows.length;
    const budget = noBudget ? 50 : sum(rows.map((r) => (r.utilization_percent <= 100 ? 100 : Math.max(100 - (r.utilization_percent - 100), 0)))) / rows.length;
    const positive = investmentContributionTrend(d, 6).filter((m) => m.net_contributed > 0).length, invest = clamp(positive / 6 * 100, 0, 100);
    const an = anomalies(d, ym);
    let expense = 100;
    for (const a of an) expense -= Math.min(a.over_percent / 2, 15);
    expense = Math.max(expense, 0);
    const runway = cashRunway(d), rw = Number.isFinite(runway) ? clamp(runway / 90 * 100, 0, 100) : 100;
    const components = {
        savings_rate: { weight: 25, score: round(savings), raw_value: round(rate, 2) },
        budget_adherence: { weight: 20, score: round(budget), raw_value: round(budget, 2), insufficient_data: noBudget },
        investment_growth: { weight: 20, score: round(invest), raw_value: positive },
        expense_management: { weight: 20, score: round(expense), raw_value: an.length },
        cash_runway: { weight: 15, score: round(rw), raw_value: Number.isFinite(runway) ? round(runway, 1) : null },
    };
    const score = round(clamp(savings * 0.25 + budget * 0.20 + invest * 0.20 + expense * 0.20 + rw * 0.15, 0, 100));
    return { score, label: healthLabel(score), components };
}

export function kpiSet(d, start, end) {
    const income = sumRange(d.cs, 'INCOME', start, end), expense = sumRange(d.cs, 'EXPENSE', start, end), runway = cashRunway(d);
    return { balance: d.balance, projected_balance: projectedMonthEndBalance(d), period_income: income, period_expense: expense, period_net: income - expense,
        savings_rate: income > 0 ? (income - expense) / income * 100 : 0, burn_rate: burnRate(d, start, end), runway_days: Number.isFinite(runway) ? Math.trunc(runway) : null,
        total_investments: d.balances?.INVESTMENT ?? 0 };
}

// ---------- InsightEngine ----------

export function forPeriod(d, start, end, categoryId = null) {
    const only = (kind, a, b) => (categoryId ? sumRange(d.cs, kind, a, b, String(categoryId)) : sumRange(d.cs, kind, a, b));
    const income = only('INCOME', start, end), expense = only('EXPENSE', start, end), out = [];
    if (income <= 0 && expense <= 0) return [{ type: 'info', message: 'No transactions recorded for this period yet.' }];
    if (income > 0) {
        const r = (income - expense) / income * 100;
        if (r >= 20) out.push({ type: 'success', message: `Savings rate is ${r.toFixed(1)}% — comfortably above the healthy 20% target.` });
        else if (r >= 0) out.push({ type: 'warning', message: `Savings rate is ${r.toFixed(1)}%, below the healthy 20% target.` });
        else out.push({ type: 'danger', message: `Spending exceeded income by ${Math.abs(r).toFixed(1)}% this period — a net loss.` });
    }
    const days = daysBetween(start, end) + 1, prev = only('EXPENSE', addDays(start, -days), addDays(start, -1));
    if (prev > 0 && expense > 0) {
        const ch = (expense - prev) / prev * 100;
        if (Math.abs(ch) >= 10) out.push({ type: ch > 0 ? 'warning' : 'success', message: `Expenses are ${ch > 0 ? 'up ' : 'down '}${Math.abs(ch).toFixed(1)}% compared to the previous ${days}-day period.` });
    }
    if (!categoryId && expense > 0) {
        const top = Object.entries(byCat(d.cs, 'EXPENSE', start, end)).sort((a, b) => b[1] - a[1])[0];
        if (top && catNames(d)[top[0]] && top[1] / expense * 100 >= 25) out.push({ type: 'info', message: `${catNames(d)[top[0]]} is the biggest expense category, making up ${Math.round(top[1] / expense * 100)}% of spending this period.` });
    }
    return out;
}

export function financialHealth(d) {
    const out = [], runway = cashRunway(d);
    if (Number.isFinite(runway)) {
        if (runway < 30) out.push({ type: 'danger', message: `At the current spending pace, your balance covers about ${Math.trunc(runway)} days — worth building a bigger buffer soon.` });
        else if (runway < 90) out.push({ type: 'warning', message: `Roughly ${Math.trunc(runway)} days of runway left at the current spending pace.` });
        else out.push({ type: 'success', message: `Healthy runway: about ${Math.trunc(runway)} days of expenses covered at the current pace.` });
    }
    const cur = d.balance, proj = projectedMonthEndBalance(d);
    if (Math.abs(proj - cur) > 0.01) out.push({ type: proj >= cur ? 'success' : 'warning', message: `At this pace, month-end balance is projected around ${nf(proj, 2)} (currently ${nf(cur, 2)}).` });
    for (const a of anomalies(d, curYm(d)).slice(0, 2)) out.push({ type: 'warning', message: `${a.category_name} spending is ${Math.round(a.over_percent)}% above its typical month — worth trimming here first.` });
    return out;
}

const GENERIC_TIPS = ['Review your top spending category each week to catch drift early.', 'Automate transfers to savings right after income lands — pay yourself first.',
    'Set a monthly budget per category and check it before big purchases.', 'Small recurring subscriptions add up — audit them every few months.',
    'Compare this month to last month, not just to your budget — trends matter more than any single month.'];
export function tipOfTheDay(d) {
    const doy = Math.round((M.parse(d.today) - Date.UTC(+d.today.slice(0, 4), 0, 0)) / 864e5);
    const pool = [...forPeriod(d, ...M.currentMonth(d.mode, d.today)), ...financialHealth(d)];
    return pool.length ? pool[doy % pool.length].message : GENERIC_TIPS[doy % GENERIC_TIPS.length];
}

// ---------- AnomalyDetector, RecommendationsGenerator, NaturalLanguageGenerator, MLPipeline ----------

export function detectAnomalies(d, year, month) {
    const ym = `${year}-${String(month).padStart(2, '0')}`, inMonth = daysInPeriod(d, ym);
    const monthEnd = anomalies(d, ym).filter((r) => r.over_percent >= 15).map((r) => ({ category: r.category_name, current: r.current, typical: r.p90_historical, variance: r.over_percent, severity: severity(r.over_percent),
        suggestion: `${r.category_name} is running ${r.over_percent.toFixed(0)}% above its typical month. Bringing it back toward its usual level would free up about ${nf(Math.max(r.potential_saving, 0), 2)}.`, source: 'month_end' }));
    const live = livePace(d, ym).filter((r) => r.variance_percent >= 15).map((r) => ({ category: r.category_name, current: r.month_to_date, typical: r.historical_daily_pace * inMonth, variance: r.variance_percent, severity: severity(r.variance_percent),
        suggestion: `${r.category_name} is on pace for ${nf(r.projected_month_total, 2)} this month (${r.variance_percent.toFixed(0)}% above its usual daily rate over the last ${r.days_elapsed} day${r.days_elapsed === 1 ? '' : 's'}). At the historical rate it would land around ${nf(r.historical_daily_pace * inMonth, 2)} instead.`, source: 'live_pace' }));
    return stable([...monthEnd, ...live], (a, b) => b.variance - a.variance).slice(0, 10);
}

export function recommendations(anoms, budgetRows, comp) {
    const out = [];
    for (const a of anoms) {
        if (!['high', 'critical'].includes(a.severity)) continue;
        const impact = Math.max(a.current - a.typical, 0);
        out.push({ priority: a.severity, title: `Rein in ${a.category} spending`, message: `Reduce ${a.category} spending toward its typical level to save about ${nf(impact, 2)}/month.`, potential_impact: impact });
    }
    for (const r of budgetRows) {
        if (r.utilization_percent <= 100) continue;
        const over = r.actual - r.projected;
        out.push({ priority: r.utilization_percent > 130 ? 'high' : 'medium', title: `Over budget: ${r.category_name}`, message: `You've exceeded your ${r.category_name} budget by ${nf(over, 2)}; consider reallocating.`, potential_impact: over });
    }
    if ((comp.savings_rate?.score ?? 100) < 50) out.push({ priority: 'medium', title: 'Boost your savings rate', message: `Your average savings rate is ${Number(comp.savings_rate?.raw_value ?? 0).toFixed(1)}% — moving it toward the healthy 20% target would meaningfully improve your health score.`, potential_impact: null });
    if ((comp.cash_runway?.score ?? 100) < 40) out.push({ priority: 'high', title: 'Build a bigger cash buffer', message: `At the current spending pace your runway is about ${comp.cash_runway?.raw_value ?? 'a few'} days — building toward 90 days would give you more breathing room.`, potential_impact: null });
    if ((comp.investment_growth?.score ?? 100) < 50) out.push({ priority: 'medium', title: 'Contribute more consistently', message: `Only ${comp.investment_growth?.raw_value ?? 0} of the last 6 months had net positive investment contributions — automating a fixed monthly transfer would smooth this out.`, potential_impact: null });
    const order = { critical: 0, high: 1, medium: 2, low: 3 };
    return stable(out, (a, b) => (order[a.priority] ?? 99) - (order[b.priority] ?? 99)).slice(0, 8);
}

export function forecastOverall(d, ahead = 3) {
    const cur = yearMonth(curYm(d)), history = [];
    for (let i = 6; i >= 1; i--) { const s = M.shiftMonth(cur, -i), [a, b] = M.monthRange(s.y, s.m, d.mode); history.push({ label: ymLabel(`${s.y}-${String(s.m).padStart(2, '0')}`), total: sumRange(d.cs, 'EXPENSE', a, b) }); }
    return { history, forecast_labels: Array.from({ length: ahead }, (_, i) => ymLabel(shiftYm(curYm(d), i))), forecast: linearForecast(history.map((h) => h.total), ahead) };
}

export function naturalSummary(d, start, end, ctx) {
    const out = forPeriod(d, start, end), h = ctx.health_score;
    if (h) out.push({ type: h.score >= 60 ? 'success' : h.score >= 40 ? 'warning' : 'danger', message: `Your financial health score is ${h.score}/100 (${h.label}).` });
    const next = ctx.forecast?.forecast?.forecast?.[0];
    if (next != null) out.push({ type: 'info', message: `Based on recent trends, next month's spending is projected around ${nf(Math.max(next, 0), 2)}.` });
    if (ctx.top_anomaly) out.push({ type: 'warning', message: `${ctx.top_anomaly.category} is the biggest outlier right now, running ${ctx.top_anomaly.variance.toFixed(0)}% above its typical level.` });
    return out;
}

/** MLPipeline::run: summary, health score, anomalies, recommendations, outlook, day-of-week. categoryId only narrows nothing here (as in the PHP). */
export function aiInsights(d, start, end) {
    const e = M.monthOf(end, d.mode), anoms = detectAnomalies(d, e.y, e.m), fo = forecastOverall(d, 3), health = healthScore(d);
    const rows = budgetUtilization(d, `${e.y}-${String(e.m).padStart(2, '0')}`);
    return { summary: naturalSummary(d, start, end, { health_score: health, forecast: { forecast: fo.forecast }, top_anomaly: anoms[0] }), health_score: health, anomalies: anoms,
        forecast: { overall: fo }, patterns: { day_of_week: dayOfWeekSpending(d.cs, start, end) }, recommendations: recommendations(anoms, rows, health.components),
        outlook: rangeOutlook(d.cs, d.cats, d.mode, start, end) };
}

// ---------- Inflation (config/cpi.php) and PeriodContext ----------

export const CPI = { '2023-01': 8.57, '2023-02': 8.78, '2023-03': 9.01, '2023-04': 9.24, '2023-05': 9.94, '2023-06': 9.74, '2023-07': 9.69, '2023-08': 9.92, '2023-09': 9.63, '2023-10': 9.93, '2023-11': 9.49, '2023-12': 9.52,
    '2024-01': 9.56, '2024-02': 9.59, '2024-03': 9.62, '2024-04': 9.66, '2024-05': 9.69, '2024-06': 9.72, '2024-07': 11.66, '2024-08': 10.49, '2024-09': 9.92, '2024-10': 10.87, '2024-11': 10.48, '2024-12': 10.10,
    '2025-01': 9.71, '2025-02': 9.32, '2025-03': 9.35, '2025-04': 9.20, '2025-05': 9.05, '2025-06': 8.48, '2025-07': 8.55, '2025-08': 8.29, '2025-09': 8.36, '2025-10': 8.17, '2025-11': 8.29, '2025-12': 8.49,
    '2026-01': 8.58, '2026-02': 9.13, '2026-03': 8.71, '2026-04': 9.04, '2026-05': 9.42, '2026-06': 9.16, '2026-07': 8.71, '2026-08': 8.26, '2026-09': 8.34 };

/** Inflation::factors(rates, until): month => index(until) / index(month). */
export function inflationFactors(until, rates = CPI) {
    const keys = Object.keys(rates).sort(), index = {};
    let level = 100, rate = rates[keys[0]];
    for (const ym of monthsBetween(keys[0], until > keys.at(-1) ? until : keys.at(-1))) { rate = rates[ym] ?? rate; level *= (1 + rate / 100) ** (1 / 12); index[ym] = level; }
    const now = index[until] ?? Object.values(index).at(-1);
    return Object.fromEntries(Object.entries(index).map(([k, v]) => [k, now / v]));
}
export const inflationFactor = (factors, ym) => factors[ym < Object.keys(factors)[0] ? Object.keys(factors)[0] : ym] ?? 1;

/** LedgerSeries totals of a date range: income, expense, core (needs+wants minus one-offs), one_off, empty months. oneOff: { ym: amount }. */
export function rangeTotals(d, a, b, oneOff = {}) {
    const rule = Object.fromEntries(d.cats.map((c) => [String(c.id), c.rule])), cs = d.cs.filter((c) => c.date <= d.today);
    const first = ymOf(a, d.mode), last = ymOf(b > d.today ? d.today : b, d.mode), per = {};
    for (const k of monthsBetween(first, last)) per[k] = { income: 0, core: 0, expense: 0, rows: 0 };
    for (const c of cs) {
        const m = per[c.ym ?? ymOf(c.date, d.mode)];
        if (!m || c.date < a || c.date > b) continue;
        m.rows++;
        if (c.kind === 'INCOME') { m.income += c.amount; continue; }
        m.expense += c.amount;
        if (rule[c.cat] === 'NEEDS' || rule[c.cat] === 'WANTS') m.core += c.amount;
    }
    let oneOffSum = 0;
    for (const [k, m] of Object.entries(per)) { const o = Math.min(oneOff[k] || 0, m.core); m.core -= o; oneOffSum += o; }
    const v = Object.values(per), r2 = (x) => round(x, 2);
    return { income: r2(sum(v.map((m) => m.income))), expense: r2(sum(v.map((m) => m.expense))), core: r2(sum(v.map((m) => m.core))), one_off: r2(oneOffSum), empty_months: v.filter((m) => m.rows === 0).length, months: v.length };
}

/**
 * PeriodContext::build compare section. oneOff: { ym: amount } (empty until per-entry detail is loaded), first: first ledger date.
 * Returns { from, to, current, compare, factorCur } ; forecast/anomalies/insights are added by the caller from the engine run.
 */
export function periodContext(d, start, end, { oneOff = {}, first, factors = inflationFactors(curYm(d)) } = {}) {
    const s = start, e = end > d.today ? d.today : end, ee = e < s ? s : e, days = daysBetween(s, ee) + 1;
    const ms = M.monthOf(s, d.mode), me = M.monthOf(ee, d.mode), cm = (date) => M.currentMonth(d.mode, date);
    const whole = s === cm(s)[0] && ee === cm(ee)[1] ? (me.y - ms.y) * 12 + me.m - ms.m + 1 : null, periodMonths = whole || days / 30.44;
    const cur = rangeTotals(d, s, ee, oneOff);
    const ago = (n, date) => { const x = M.shiftMonth(M.monthOf(date, d.mode), -n); return M.monthRange(x.y, x.m, d.mode); };
    const yearBack = (date) => { const [y, m, dd] = date.split('-').map(Number), last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate(); return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`; };
    const refs = { previous_period: whole ? [ago(whole, s)[0], addDays(s, -1)] : [addDays(s, -days), addDays(s, -1)],
        same_period_last_year: [yearBack(s), yearBack(ee)], same_hijri_period_last_year: [addDays(s, -354), addDays(ee, -354)] };
    const compare = {};
    for (const [k, [a, b]] of Object.entries(refs)) { if (b < first) continue; compare[k] = { from: a, to: b, ...rangeTotals(d, a, b, oneOff) }; }
    for (const k of [3, 6, 12]) {
        const from = ago(k, s)[0] > cm(first)[0] ? ago(k, s)[0] : cm(first)[0], to = addDays(cm(s)[0], -1);
        if (to < from) continue;
        const t = rangeTotals(d, from, to, oneOff), n = t.months, sc = (v) => round(v / n * periodMonths, 2);
        compare[`average_${k}_months`] = { from, to, months: n, income: sc(t.income), expense: sc(t.expense), core: sc(t.core), one_off: sc(t.one_off) };
    }
    const mid = (a, b) => ymOf(addDays(a, Math.floor(daysBetween(a, b) / 2)), d.mode), fCur = inflationFactor(factors, mid(s, ee));
    for (const [k, c] of Object.entries(compare)) {
        const fRef = inflationFactor(factors, mid(c.from, c.to));
        for (const f of ['income', 'expense', 'core']) {
            c[`${f}_change_percent`] = c[f] > 0 ? round(100 * (cur[f] - c[f]) / c[f]) : null;
            c[`${f}_real_change_percent`] = c[f] > 0 ? round(100 * (cur[f] * fCur - c[f] * fRef) / (c[f] * fRef)) : null;
        }
    }
    return { from: s, to: ee, whole, current: cur, compare };
}

/** PeriodContext::insights metrics and rule-based text from a context { from, to, current, compare, unusual, transactions }. */
export function contextMetrics(ctx) {
    const c = ctx.current, metrics = { period: [ctx.from, ctx.to], income: round(c.income), expense: round(c.expense), everyday_spending: round(c.core), one_off_spending: round(c.one_off) };
    for (const [k, r] of Object.entries(ctx.compare)) (metrics.compared_with ??= {})[k] = { expense: round(r.expense), expense_change_percent: r.expense_change_percent, expense_change_after_inflation_percent: r.expense_real_change_percent,
        income: round(r.income), income_change_percent: r.income_change_percent, income_change_after_inflation_percent: r.income_real_change_percent };
    if (ctx.unusual) metrics.spending_unusual_for_this_month = ctx.unusual;
    metrics.unusual_transactions = ctx.transactions.length;
    const t = [`Between ${ctx.from} and ${ctx.to} you earned ${nf(metrics.income)} and the ledger shows ${nf(metrics.expense)} of expenses.`];
    if (metrics.one_off_spending > 0) t.push(`One-off purchases account for ${nf(metrics.one_off_spending)}; everyday spending was ${nf(metrics.everyday_spending)}.`);
    for (const [k, w] of Object.entries({ previous_period: 'the previous period', same_period_last_year: 'the same period last year', average_12_months: 'the 12-month average' })) {
        const p = metrics.compared_with?.[k]?.expense_change_percent ?? null;
        if (p !== null) t.push(`Expenses were ${Math.abs(p)}% ${p >= 0 ? 'above' : 'below'} ${w} (${nf(metrics.compared_with[k].expense)}).`);
    }
    if (ctx.unusual) t.push(`This month's spending is unusual: about ${nf(ctx.unusual.usual)} is typical.`);
    const a = [metrics.unusual_transactions > 0 ? `Review the ${metrics.unusual_transactions} unusual transactions listed below.` : 'No single transaction stands out; compare the largest categories with last year.'];
    return { metrics, template: { insights: t.slice(0, 5), actions: a } };
}
