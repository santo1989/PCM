// Pure logic of the report pages Yearly / Monthly / Income vs Expense / Monthly Investment / Budget Projection / Predictive Budget /
// Cost Optimisation (ports of ReportController, IncomeExpenseSheetController, AnalyticsController, FinancialAnalyticsService
// livePace/anomalies/budgetUtilization, MLPipeline::advice, PeriodContext). No DOM, no Firebase: runs under node --test.
// Money is taka. Ledger cells come from engine/reports.js cells() WITHOUT the today cut-off (the PHP controllers sum every row);
// the LedgerSeries based parts (outlook, period context) cut at today like the PHP.
// Known gaps (not ported, see the page notes): financial health score, InsightEngine sentences, one-off detection, MASE / PHP Engine models.
import * as M from '../model.js';
import { cells, monthly, monthsBetween, shiftYm, ymLabel, rangeOutlook, inflationFactors, dayOfWeekSpending } from '../engine/reports.js';
import { linearForecast, ensemble, median, round } from '../engine/timeseries.js';
export { round };

// ---------- formatting and dates ----------
/** PHP number_format($v, $d): thousands separators, no "-0.00". */
export const nf = (v, d = 2) => { const n = Number(v || 0), r = Math.abs(n) < 0.5 * 10 ** -d ? 0 : n; return r.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }); };
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MON = MONTH_NAMES.map((m) => m.slice(0, 3));
export const sum = (a) => a.reduce((s, v) => s + v, 0);
export const addDays = (d, n) => { const x = M.parse(d); x.setUTCDate(x.getUTCDate() + n); return M.ymd(x); };
export const diffDays = (a, b) => Math.round((M.parse(b) - M.parse(a)) / 864e5);
/** Carbon subYear (overflow: 29 Feb -> 1 Mar) or subYearNoOverflow. */
export const subYear = (d, noOverflow = false) => { const x = M.parse(d); const day = x.getUTCDate(); x.setUTCDate(1); x.setUTCFullYear(x.getUTCFullYear() - 1); if (noOverflow) x.setUTCDate(Math.min(day, new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate())); else x.setUTCDate(day); return M.ymd(x); };
/** Carbon diffInMonths (whole months). */
export function diffMonths(a, b) { const [ya, ma, da] = a.split('-').map(Number), [yb, mb, db] = b.split('-').map(Number); let n = (yb - ya) * 12 + (mb - ma); if (db < da) n--; return Math.max(n, 0); }
export const yearRange = (y, mode) => [M.monthRange(y, 1, mode)[0], M.monthRange(y, 12, mode)[1]];
/** Period::monthsAgo($n, $date): [from, to] of the label month n months before the one holding date. */
export const monthsAgo = (mode, n, date) => { const c = M.shiftMonth(M.monthOf(date, mode), -n); return M.monthRange(c.y, c.m, mode); };
export const daysInPeriod = (y, m, mode) => { const [a, b] = M.monthRange(y, m, mode); return diffDays(a, b) + 1; };
export const ymOfLabel = (y, m) => `${y}-${String(m).padStart(2, '0')}`;
export const fmtDate = (d, f) => { const x = M.parse(d); return f === 'M d, Y' ? `${MON[x.getUTCMonth()]} ${String(x.getUTCDate()).padStart(2, '0')}, ${x.getUTCFullYear()}` : `${String(x.getUTCDate()).padStart(2, '0')}-${MON[x.getUTCMonth()]}-${String(x.getUTCFullYear()).slice(2)}`; };

// ---------- ledger ----------
export const ledger = (months, mode) => cells(months, mode, '9999-12-31');
export const within = (cs, a, b) => cs.filter((c) => c.date >= a && c.date <= b);
export const total = (cs, kind) => cs.reduce((s, c) => (c.kind === kind ? s + c.amount : s), 0);
export const ruleMap = (cats) => Object.fromEntries(cats.map((c) => [String(c.id), c.rule]));
export const nameMap = (cats) => Object.fromEntries(cats.map((c) => [String(c.id), c.name]));
/** [[cat, total]] of one kind, biggest first (stable). */
export function byCategory(cs, kind) { const m = new Map(); for (const c of cs) if (c.kind === kind) m.set(c.cat, (m.get(c.cat) || 0) + c.amount); return [...m].sort((a, b) => b[1] - a[1]); }
const ruleTotal = (cs, rule, r) => sum(cs.filter((c) => rule[c.cat] === r).map((c) => c.amount));
export const firstLast = (cs) => ({ first: cs.reduce((a, c) => (a === null || c.date < a ? c.date : a), null), last: cs.reduce((a, c) => (a === null || c.date > a ? c.date : a), null) });

// ---------- Yearly report ----------
/** ReportController::buildYearlyMonthlyData: one entry per calendar month name touched by the range, years inside. Sorted by month number. */
export function yearlyData(cs, cats, mode, from, to) {
    const name = nameMap(cats), rule = ruleMap(cats);
    const empty = () => ({ income: 0, expense: 0, thisMonthneeds: 0, thisMonthwants: 0, thisMonthsavings: 0, incomeByCategory: {}, expenseByCategory: {} });
    const out = {};
    let cur = M.monthOf(from, mode);
    const last = M.monthOf(to, mode);
    while (cur.y * 12 + cur.m <= last.y * 12 + last.m) {
        const [ps, pe] = M.monthRange(cur.y, cur.m, mode);
        out[cur.m] ??= { month: cur.m, label: MONTH_NAMES[cur.m - 1], years: {}, ...empty() };
        out[cur.m].years[cur.y] = { year: cur.y, rangeStart: ps > from ? ps : from, rangeEnd: pe < to ? pe : to, ...empty() };
        cur = M.shiftMonth(cur, 1);
    }
    for (const c of within(cs, from, to)) {
        const y = +c.ym.slice(0, 4), m = +c.ym.slice(5, 7), yb = out[m]?.years[y];
        if (!yb) continue;
        const f = c.kind === 'INCOME' ? 'income' : 'expense', cf = `${f}ByCategory`, nm = name[c.cat] ?? 'Uncategorized';
        for (const b of [out[m], yb]) { b[f] += c.amount; b[cf][nm] = (b[cf][nm] || 0) + c.amount; }
        const r = rule[c.cat];
        if (['NEEDS', 'WANTS', 'SAVINGS'].includes(r)) for (const b of [out[m], yb]) b[`thisMonth${r.toLowerCase()}`] += c.amount;
    }
    const sorted = (o) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]));
    return Object.values(out).sort((a, b) => a.month - b.month).map((d) => {
        d.incomeByCategory = sorted(d.incomeByCategory); d.expenseByCategory = sorted(d.expenseByCategory);
        for (const y of Object.values(d.years)) { y.incomeByCategory = sorted(y.incomeByCategory); y.expenseByCategory = sorted(y.expenseByCategory); }
        return { ...d, needs: d.income * 0.5, wants: d.income * 0.3, savings: d.income * 0.2, net: d.income - d.expense };
    });
}

const pick = (arr, f, max) => { let b = null; for (const x of arr) if (b === null || (max ? f(x) > f(b) : f(x) < f(b))) b = x; return b; };
/** ReportController::Yearly_report analysis block. */
export function yearlyAnalysis(data, cs, from, to) {
    const days = diffDays(from, to) + 1, prevEnd = addDays(from, -1), prevStart = addDays(prevEnd, -(days - 1));
    const prev = within(cs, prevStart, prevEnd), pi = total(prev, 'INCOME'), pe = total(prev, 'EXPENSE');
    const ti = sum(data.map((d) => d.income)), te = sum(data.map((d) => d.expense));
    const wi = data.filter((d) => d.income > 0), we = data.filter((d) => d.expense > 0);
    return { totalIncome: ti, totalExpense: te, netTotal: ti - te, avgSavingsRate: ti > 0 ? (ti - te) / ti * 100 : 0,
        bestIncomeMonth: pick(wi, (d) => d.income, true)?.label ?? null, worstIncomeMonth: pick(wi, (d) => d.income, false)?.label ?? null,
        highestExpenseMonth: pick(we, (d) => d.expense, true)?.label ?? null, lowestExpenseMonth: pick(we, (d) => d.expense, false)?.label ?? null,
        prevRangeStart: prevStart, prevRangeEnd: prevEnd, prevPeriodIncome: pi, prevPeriodExpense: pe,
        incomeYoyChange: pi > 0 ? (ti - pi) / pi * 100 : null, expenseYoyChange: pe > 0 ? (te - pe) / pe * 100 : null };
}

/** Print section of the yearly page / Excel: Category x Year tables per section (partials/_yearly_category_rows). */
export function yearlyCategorySections(data) {
    const rangeYears = {};
    for (const d of data) for (const [y, yd] of Object.entries(d.years)) for (const k of ['incomeByCategory', 'expenseByCategory']) {
        const t = ((rangeYears[y] ??= { incomeByCategory: {}, expenseByCategory: {} })[k]);
        for (const [n, a] of Object.entries(yd[k])) t[n] = (t[n] || 0) + a;
    }
    const sections = [{ title: 'Total Category-wise', buckets: Object.fromEntries(Object.entries(rangeYears).sort((a, b) => a[0] - b[0])) }];
    for (const d of data) sections.push({ title: d.label, buckets: d.years });
    return sections;
}
export function pivot(buckets, type) {
    const rows = {};
    for (const [y, b] of Object.entries(buckets)) for (const [n, a] of Object.entries(b[`${type}ByCategory`])) { (rows[n] ??= { total: 0 })[y] = (rows[n][y] || 0) + a; rows[n].total += a; }
    return Object.entries(rows).sort((a, b) => b[1].total - a[1].total);
}

// ---------- Monthly report ----------
export function monthlyReport(cs, cats, mode, from, to) {
    const rule = ruleMap(cats), inR = within(cs, from, to);
    const incomeBy = byCategory(inR, 'INCOME'), expenseBy = byCategory(inR, 'EXPENSE');
    const currentYear = M.monthOf(from, mode).y, [yf, yt] = yearRange(currentYear, mode), yr = within(cs, yf, yt);
    const periodDays = diffDays(from, to) + 1, prevStart = addDays(from, -periodDays), prevEnd = addDays(from, -1);
    const prev = within(cs, prevStart, prevEnd), pi = total(prev, 'INCOME'), pe = total(prev, 'EXPENSE');
    const periodIncome = total(inR, 'INCOME'), periodExpense = total(inR, 'EXPENSE');
    const dow = [0, 0, 0, 0, 0, 0, 0];
    for (const c of inR) if (c.kind === 'EXPENSE') dow[M.parse(c.date).getUTCDay()] += c.amount;
    const ly = [subYear(from), subYear(to)], lyc = within(cs, ly[0], ly[1]);
    const prevBy = Object.fromEntries(byCategory(prev, 'EXPENSE'));
    let topSavingCategory = null, topSavingAmount = 0;
    for (const [cat, v] of expenseBy) { const dec = (prevBy[cat] || 0) - v; if (dec > topSavingAmount) { topSavingAmount = dec; topSavingCategory = cat; } }
    return { incomeBy, expenseBy, needs: ruleTotal(inR, rule, 'NEEDS'), wants: ruleTotal(inR, rule, 'WANTS'), savings: ruleTotal(inR, rule, 'SAVINGS'),
        periodIncome, periodExpense, currentYear, yearIncomeBy: byCategory(yr, 'INCOME'), yearExpenseBy: byCategory(yr, 'EXPENSE'),
        analysis: { periodDays, prevStart, prevEnd, prevIncome: pi, prevExpense: pe, incomeChange: pi > 0 ? (periodIncome - pi) / pi * 100 : null, expenseChange: pe > 0 ? (periodExpense - pe) / pe * 100 : null,
            savingsRate: periodIncome > 0 ? (periodIncome - periodExpense) / periodIncome * 100 : 0, topExpenseCategory: expenseBy[0] ?? null, topIncomeCategory: incomeBy[0] ?? null,
            dayOfWeekLabels: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], dayOfWeekData: dow, lastYearStart: ly[0], lastYearEnd: ly[1],
            lastYearPeriodIncome: total(lyc, 'INCOME'), lastYearPeriodExpense: total(lyc, 'EXPENSE'), topSavingCategory, topSavingAmount } };
}

// ---------- Monthly investment ----------
export const SHARE = { needs: 0.70 * 0.50, wants: 0.70 * 0.30, installments: 0.70 * 0.20, savings: 0.20, invest: 0.10 };
export const INVEST_START_YEAR = 2022;
const RULE_KEY = { NEEDS: 'needs', WANTS: 'wants', SAVINGS: 'installments' };

/** ReportController::incomeAllocation. invest: [{date, amount (signed)}] rows of the INVESTMENT account. */
export function incomeAllocation(cs, cats, mode, from, to, invest) {
    const rule = ruleMap(cats), inR = within(cs, from, to);
    const salary = {}, exp = {}, inv = {};
    for (const c of inR) {
        if (c.kind === 'INCOME' && c.cat === '1') salary[c.ym] = (salary[c.ym] || 0) + c.amount;
        if (c.kind === 'EXPENSE') { const e = (exp[c.ym] ??= { total: 0 }); e.total += c.amount; const k = RULE_KEY[rule[c.cat]]; if (k) e[k] = (e[k] || 0) + c.amount; }
    }
    for (const r of invest) if (r.date >= from && r.date <= to) { const k = M.monthKey(r.date, mode); inv[k] = (inv[k] || 0) + r.amount; }
    const rows = {};
    for (const key of monthsBetween(M.monthKey(from, mode), M.monthKey(to, mode))) {
        const e = exp[key] ?? { total: 0 }, income = salary[key] || 0;
        const actual = { needs: e.needs || 0, wants: e.wants || 0, installments: e.installments || 0, invest: inv[key] || 0 };
        actual.savings = income - e.total - actual.invest; actual.expense = e.total;
        rows[key] = { label: ymLabel(key), salary: income, target: { needs: income * SHARE.needs, wants: income * SHARE.wants, installments: income * SHARE.installments, savings: income * SHARE.savings, invest: income * SHARE.invest, expense: income * (SHARE.needs + SHARE.wants + SHARE.installments) }, actual };
    }
    const keys = ['needs', 'wants', 'installments', 'expense', 'savings', 'invest'], list = Object.values(rows);
    const tot = { label: 'Total', salary: sum(list.map((r) => r.salary)), target: {}, actual: {} };
    for (const k of keys) { tot.target[k] = sum(list.map((r) => r.target[k])); tot.actual[k] = sum(list.map((r) => r.actual[k])); }
    return { share: SHARE, months: rows, total: tot };
}

/** Everything Monthly_invest shows besides the allocation table. balances = db.balances() (taka per account). */
export function investReport(cs, cats, mode, from, to, balances, today, invest) {
    const rule = ruleMap(cats), inR = within(cs, from, to);
    const incomes = inR.filter((c) => c.kind === 'INCOME' && c.cat === '1').sort((a, b) => b.amount - a.amount)
        .map((c) => ({ date: c.date, amount: c.amount, investment: c.amount * SHARE.invest, needs: c.amount * SHARE.needs, wants: c.amount * SHARE.wants, future: c.amount * SHARE.installments, savings: c.amount * SHARE.savings }));
    const byRule = new Map();
    for (const c of inR) if (c.kind === 'EXPENSE') { const r = rule[c.cat] ?? '0'; byRule.set(r, (byRule.get(r) || 0) + c.amount); }
    const expenses = [...byRule];
    const totalExpenses = sum(expenses.map((e) => e[1]));
    const cur = M.monthOf(today, mode).y;
    const growth = { years: [], amounts: [] };
    for (let y = INVEST_START_YEAR; y <= cur; y++) {
        const [a, b] = yearRange(y, mode), inc = sum(within(cs, a, b).filter((c) => c.kind === 'INCOME' && c.cat === '1').map((c) => c.amount));
        growth.years.push(y); growth.amounts.push(inc * Math.min(0.3 * 1.1 ** (y - INVEST_START_YEAR), 0.8));
    }
    const totalIncome = sum(incomes.map((i) => i.amount)), totalInvestment = sum(incomes.map((i) => i.investment));
    const assetAllocation = {};
    for (const r of ['DPS', 'ISLAMIC_DPS', 'FD', 'INVESTMENT']) if ((balances[r] || 0) > 0) assetAllocation[r] = balances[r];
    const invested = sum(Object.values(assetAllocation)), monthlyRate = 0.07 / 12, periodMonths = Math.max(diffMonths(from, to), 1);
    const avgInv = totalInvestment / periodMonths, compound = {};
    for (const y of [5, 10, 20]) { const n = y * 12; compound[y] = (avgInv > 0 ? avgInv * (((1 + monthlyRate) ** n - 1) / monthlyRate) : 0) + invested * (1 + monthlyRate) ** n; }
    const target = totalExpenses / periodMonths * 12 * 25;
    let years = null;
    if (target > 0 && (avgInv > 0 || invested > 0)) { let b = invested, n = 0; while (b < target && n < 1200) { b = b * (1 + monthlyRate) + avgInv; n++; } years = n < 1200 ? round(n / 12, 1) : null; }
    const top = [...expenses].sort((a, b) => b[1] - a[1])[0];
    return { incomes, expenses, totalExpenses, investmentGrowth: growth, allocation: incomeAllocation(cs, cats, mode, from, to, invest),
        analysis: { totalIncome, totalExpenses, netPosition: totalIncome - totalExpenses, totalInvestment, investmentRatePercent: SHARE.invest * 100,
            actualSavingsRatePercent: totalIncome > 0 ? (totalIncome - totalExpenses) / totalIncome * 100 : 0, topExpenseRule: top?.[0] ?? null, topExpenseRuleAmount: top?.[1] ?? null,
            assetAllocation, currentInvestedBalance: invested, assumedAnnualReturn: 0.07, compoundProjection: compound, fourPercentTarget: target, yearsToFourPercentTarget: years } };
}

// ---------- Income vs Expense sheet ----------
export const PAIRS = [
    [['INTERNET BILL PAYMENT REFUND BY MOTHER'], ['PHONE AND INTERNET BILL']],
    [['FREELANCING INCOME'], ['FREELANCING COST']],
    [['AUGUSTA IT INCOME'], ['AUGUSTA IT COST']],
    [['STOCK INCOME FROM DSE'], ['STOCK COMM. FROM DSE', 'STOCK UNREALIZE LOSS FROM DSE', 'STOCK LOSS FROM DSE']],
    [['BANK INTEREST'], ['ZAKAT 2.5%']],
];
/** hc: [{date, account, sign: 1|-1, amount}] every hand-cash movement (entries with an account, transfers both sides, cash rows). year: number | 'all'. */
export function sheetData(cs, cats, hc, mode, yearParam) {
    const lab = (d) => M.monthOf(d, mode);
    const yearSet = new Set([...cs.map((c) => +c.ym.slice(0, 4)), ...hc.map((r) => lab(r.date).y)]);
    const years = [...yearSet].sort((a, b) => b - a);
    const year = years.includes(+yearParam) ? +yearParam : 'all', all = year === 'all';
    const periods = all ? Object.fromEntries([...years].sort((a, b) => a - b).map((y) => [y, String(y)])) : Object.fromEntries(MON.map((m, i) => [i + 1, m]));
    const keys = Object.keys(periods);
    const filled = (v = {}) => Object.fromEntries(keys.map((k) => [k, v[k] || 0]));
    const per = (y, m) => (all ? y : (y === year ? m : null));
    const byCat = {};
    for (const c of cs) { const y = +c.ym.slice(0, 4), p = per(y, +c.ym.slice(5, 7)); if (p === null) continue; ((byCat[c.cat] ??= {})[p] = (byCat[c.cat][p] || 0) + c.amount); }
    const item = (c) => ({ name: c.name, months: filled(byCat[String(c.id)]) });
    const sorted = [...cats].sort((a, b) => Number(a.id) - Number(b.id)), byName = new Map(sorted.map((c) => [c.name, c]));
    const paired = PAIRS.flat(2), main = sorted.filter((c) => !paired.includes(c.name));
    const groups = [{ income: main.filter((c) => c.type === 'INCOME').map(item), expense: main.filter((c) => c.type === 'EXPENSE').map(item) }];
    for (const [i, o] of PAIRS) { const pickN = (ns) => ns.map((n) => byName.get(n)).filter(Boolean).map(item); groups.push({ income: pickN(i), expense: pickN(o) }); }
    groups.forEach((g, i) => {
        g.label = i === 0 ? 'Main income / living costs' : g.income.map((x) => x.name).join(' / ');
        g.months = {};
        for (const k of keys) g.months[k] = sum(g.income.map((x) => x.months[k])) - sum(g.expense.map((x) => x.months[k]));
    });
    const acc = {};
    for (const r of hc) { const l = lab(r.date), p = per(l.y, l.m); if (p === null) continue; const a = (acc[r.account] ??= { name: r.account, in: {}, out: {} }); const t = r.sign > 0 ? a.in : a.out; t[p] = (t[p] || 0) + r.amount; }
    const rules = Object.values(acc).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map((r) => {
        const o = { name: r.name, in: filled(r.in), out: filled(r.out), months: {} };
        for (const k of keys) o.months[k] = o.in[k] - o.out[k];
        return o;
    });
    return { year, years, periods, groups, rules, advice: sheetAdvice(groups, rules, periods, all ? 'all years' : String(year)) };
}

export function sheetAdvice(groups, rules, periods, scope) {
    const sm = (items) => sum(items.map((i) => sum(Object.values(i.months))));
    let income = 0, expense = 0;
    const blocks = [], cat = new Map();
    for (const g of groups) {
        const [i, o] = [sm(g.income), sm(g.expense)];
        income += i; expense += o;
        blocks.push({ block: g.label, income: round(i), expense: round(o), difference: round(i - o) });
        for (const e of g.expense) cat.set(e.name, sum(Object.values(e.months)));
    }
    const top = [...cat].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, v]) => ({ category: name, amount: round(v), share_percent: expense > 0 ? round(v / expense * 100, 1) : 0 }));
    const byPeriod = {};
    for (const [k, label] of Object.entries(periods)) {
        const pi = sum(groups.map((g) => sum(g.income.map((i) => i.months[k])))), pe = sum(groups.map((g) => sum(g.expense.map((i) => i.months[k]))));
        if (pi || pe) byPeriod[label] = { income: round(pi), expense: round(pe), difference: round(pi - pe) };
    }
    const savings = round(sum(rules.map((r) => sum(Object.values(r.months)))));
    const m = { scope, income: round(income), expense: round(expense), difference: round(income - expense), kept_percent_of_income: income > 0 ? round((income - expense) / income * 100, 1) : 0,
        added_to_hand_cash_accounts: savings, blocks, top_expense_categories: top, by_period: byPeriod };
    const f = (v) => nf(v, 0), ins = [`For ${scope}: income ${f(m.income)}, expenses ${f(m.expense)}, difference ${f(m.difference)} (${m.kept_percent_of_income}% of income kept).`], act = [];
    if (top.length) {
        ins.push(`${top[0].category} is the largest expense at ${f(top[0].amount)} (${top[0].share_percent}% of all expenses).`);
        act.push(`Set or tighten a monthly budget for ${top[0].category}, the biggest cost at ${top[0].share_percent}%.`);
    }
    for (const b of blocks) if (b.difference < 0 && b.income > 0) ins.push(`${b.block} spends more than it earns: ${f(b.difference)}.`);
    const labels = Object.keys(byPeriod);
    if (labels.length > 1) {
        const d = labels.map((l) => byPeriod[l].difference), mx = Math.max(...d), mn = Math.min(...d);
        ins.push(`Best period: ${labels[d.indexOf(mx)]} (${f(mx)}); weakest: ${labels[d.indexOf(mn)]} (${f(mn)}).`);
    }
    ins.push(`Hand-cash accounts grew by ${f(savings)} in this period.`);
    if (m.difference > 0 && savings < m.difference) act.push(`Only ${f(savings)} of the ${f(m.difference)} left over reached savings accounts: move the rest on salary day.`);
    if (m.difference < 0) act.push(`Expenses exceed income by ${f(Math.abs(m.difference))}: cut the top categories first.`);
    if (!act.length) act.push('Keep tagging every entry to the right category so these blocks stay accurate.');
    return { metrics: m, template: { insights: ins.slice(0, 5), actions: act.slice(0, 3) } };
}

// ---------- FinancialAnalyticsService: livePace, anomalies, budgetUtilization ----------
/** { cat: { ym: expense } } from ledger cells. */
export function spendByCatMonth(cs) { const o = {}; for (const c of cs) if (c.kind === 'EXPENSE') ((o[c.cat] ??= {})[c.ym] = (o[c.cat][c.ym] || 0) + c.amount); return o; }
const percentile = (s, p) => { const n = s.length; if (!n) return 0; if (n === 1) return s[0]; const i = p / 100 * (n - 1), lo = Math.floor(i), hi = Math.ceil(i); return lo === hi ? s[lo] : s[lo] + (i - lo) * (s[hi] - s[lo]); };
const med = (v) => percentile([...v].sort((a, b) => a - b), 50);

export function livePace(spend, names, y, m, mode, today, hist = 6) {
    const ym = ymOfLabel(y, m), [rs] = M.monthRange(y, m, mode), dip = daysInPeriod(y, m, mode);
    const isCur = ym === M.monthKey(today, mode), elapsed = isCur ? diffDays(rs, today) + 1 : dip;
    const rows = [];
    for (const [cat, by] of Object.entries(spend)) {
        const amount = by[ym] || 0;
        if (!amount) continue;
        const paces = [];
        for (let i = 1; i <= hist; i++) { const k = shiftYm(ym, -i), t = by[k] || 0; if (t > 0) paces.push(t / daysInPeriod(+k.slice(0, 4), +k.slice(5, 7), mode)); }
        if (!paces.length) continue;
        const cp = elapsed > 0 ? amount / elapsed : 0, avg = sum(paces) / paces.length;
        rows.push({ category_id: cat, category_name: names[cat] ?? 'Unknown', month_to_date: amount, days_elapsed: elapsed, current_daily_pace: cp, historical_daily_pace: avg,
            variance_percent: avg > 0 ? (cp - avg) / avg * 100 : 0, projected_month_total: cp * dip, history_months_used: paces.length });
    }
    return rows.sort((a, b) => b.variance_percent - a.variance_percent);
}
export function anomalies(spend, names, y, m) {
    const ym = ymOfLabel(y, m), out = [];
    for (const [cat, by] of Object.entries(spend)) {
        const amount = by[ym] || 0;
        if (!amount) continue;
        const hist = Object.entries(by).filter(([k]) => k < ym).map(([, v]) => v).sort((a, b) => a - b);
        if (hist.length < 4) continue;
        const p90 = percentile(hist, 90);
        if (amount > p90 && p90 > 0) out.push({ category_id: cat, category_name: names[cat] ?? 'Unknown', current: amount, p90_historical: p90, over_percent: (amount - p90) / p90 * 100, potential_saving: amount - med(hist) });
    }
    return out.sort((a, b) => b.potential_saving - a.potential_saving);
}
export function budgetUtilization(saved, spend, names, ym) {
    return Object.entries(saved || {}).map(([cat, p]) => { const proj = Number(p), act = spend[cat]?.[ym] || 0;
        return { category_id: cat, category_name: names[cat] ?? 'Unknown', projected: proj, actual: act, utilization_percent: proj > 0 ? act / proj * 100 : 0 }; })
        .sort((a, b) => b.utilization_percent - a.utilization_percent);
}
const f0 = (v) => Math.round(v).toString(); // sprintf('%.0f')
export const paceSuggestion = (r, dip) => `${r.category_name} is on pace for ${nf(r.projected_month_total)} this month (${f0(r.variance_percent)}% above its usual daily rate over the last ${r.days_elapsed} day${r.days_elapsed === 1 ? '' : 's'}). At the historical rate it would land around ${nf(r.historical_daily_pace * dip)} instead.`;
export const anomalySuggestion = (r) => `${r.category_name} is running ${f0(r.over_percent)}% above its typical month. Bringing it back toward its usual level would free up about ${nf(Math.max(r.potential_saving, 0))}.`;

/** AnalyticsController::buildCostOptimisationData figures (without the AI parts). */
export function costOptimisation(csAll, cats, mode, endDate, today) {
    const ref = M.monthOf(endDate, mode), names = nameMap(cats), spend = spendByCatMonth(csAll), dip = daysInPeriod(ref.y, ref.m, mode);
    const paceRows = livePace(spend, names, ref.y, ref.m, mode, today).filter((r) => r.variance_percent >= 15).map((r) => ({ ...r, suggestion: paceSuggestion(r, dip) }));
    const suggestions = anomalies(spend, names, ref.y, ref.m).map((r) => ({ ...r, suggestion: anomalySuggestion(r) }));
    return { ref, paceRows, totalProjectedOverspend: sum(paceRows.map((r) => Math.max(r.projected_month_total - r.historical_daily_pace * dip, 0))), suggestions, totalPotentialSaving: sum(suggestions.map((r) => r.potential_saving)) };
}

// ---------- MLPipeline pieces for the shared AI panel ----------
export const classifySeverity = (v) => (v >= 75 ? 'critical' : v >= 40 ? 'high' : v >= 15 ? 'medium' : 'low');
/** AnomalyDetector::detect (month-end + live pace, variance >= 15, top 10). */
export function detectAnomalies(spend, names, y, m, mode, today) {
    const dip = daysInPeriod(y, m, mode);
    const a = anomalies(spend, names, y, m).filter((r) => r.over_percent >= 15).map((r) => ({ category: r.category_name, current: r.current, typical: r.p90_historical, variance: r.over_percent, severity: classifySeverity(r.over_percent), suggestion: anomalySuggestion(r), source: 'month_end' }));
    const l = livePace(spend, names, y, m, mode, today).filter((r) => r.variance_percent >= 15).map((r) => ({ category: r.category_name, current: r.month_to_date, typical: r.historical_daily_pace * dip, variance: r.variance_percent, severity: classifySeverity(r.variance_percent), suggestion: paceSuggestion(r, dip), source: 'live_pace' }));
    return [...a, ...l].sort((x, z) => z.variance - x.variance).slice(0, 10);
}
/** RecommendationsGenerator::generate without the health-score rules (the health score is not ported). */
export function recommendations(anoms, budgetRows) {
    const out = [];
    for (const a of anoms) if (['high', 'critical'].includes(a.severity)) { const imp = Math.max(a.current - a.typical, 0); out.push({ priority: a.severity, title: `Rein in ${a.category} spending`, message: `Reduce ${a.category} spending toward its typical level to save about ${nf(imp)}/month.`, potential_impact: imp }); }
    for (const r of budgetRows) { if (r.utilization_percent <= 100) continue; const o = r.actual - r.projected; out.push({ priority: r.utilization_percent > 130 ? 'high' : 'medium', title: `Over budget: ${r.category_name}`, message: `You've exceeded your ${r.category_name} budget by ${nf(o)}; consider reallocating.`, potential_impact: o }); }
    const order = { critical: 0, high: 1, medium: 2, low: 3 };
    return out.map((r, i) => [r, i]).sort((a, b) => (order[a[0].priority] ?? 99) - (order[b[0].priority] ?? 99) || a[1] - b[1]).map((x) => x[0]).slice(0, 8);
}
/** ForecastingEngine::forecastOverall: 6 completed label months before today's, linear forecast. */
export function forecastOverall(csAll, mode, today, ahead = 3) {
    const cur = M.monthKey(today, mode), by = {};
    for (const c of csAll) if (c.kind === 'EXPENSE') by[c.ym] = (by[c.ym] || 0) + c.amount;
    const history = []; for (let i = 6; i >= 1; i--) { const k = shiftYm(cur, -i); history.push({ label: ymLabel(k), total: by[k] || 0 }); }
    return { history, forecast_labels: Array.from({ length: ahead }, (_, i) => ymLabel(shiftYm(cur, i))), forecast: linearForecast(history.map((h) => h.total), ahead) };
}
/** NaturalLanguageGenerator without the InsightEngine and health sentences. */
export function summary(fo, anoms) {
    const out = [], n = fo.forecast.forecast[0];
    if (n != null) out.push({ type: 'info', message: `Based on recent trends, next month's spending is projected around ${nf(Math.max(n, 0))}.` });
    if (anoms[0]) out.push({ type: 'warning', message: `${anoms[0].category} is the biggest outlier right now, running ${f0(anoms[0].variance)}% above its typical level.` });
    return out;
}
/** MLPipeline::run (subset) for a range. csAll = no cut-off ledger, csToday = LedgerSeries (cut at today). savedLines = saved budget of the label month of `end` or null. */
export function aiInsights({ csAll, csToday, cats, mode, start, end, today, savedLines }) {
    const names = nameMap(cats), spend = spendByCatMonth(csAll), l = M.monthOf(end, mode), ym = ymOfLabel(l.y, l.m);
    const anoms = detectAnomalies(spend, names, l.y, l.m, mode, today), fo = forecastOverall(csAll, mode, today);
    const budgetRows = budgetUtilization(savedLines, spend, names, ym);
    return { summary: summary(fo, anoms), anomalies: anoms, forecast: { overall: fo }, recommendations: recommendations(anoms, budgetRows), outlook: rangeOutlook(csToday, cats, mode, start, end),
        patterns: { day_of_week: dayOfWeekSpending(csToday, start, end) } };
}
/** MLPipeline::advice (health score fields stay null: not ported). */
export function mlAdvice(ai) {
    const o = ai.outlook, m = { health_score: null, health_label: null, health_parts: [], unusual_spending: (ai.anomalies || []).slice(0, 3).map((a) => ({ category: a.category, this_month: round(a.current || 0), typical: round(a.typical || 0) })) };
    if (o) {
        m.next_month = { month: o.forecast.labels[0], income: round(o.forecast.income[0]), expense: round(o.forecast.expense[0]), net: round(o.forecast.net[0]) };
        m.savings_ideas = (o.savings || []).slice(0, 3).map((s) => ({ category: s.category, recent: round(s.recent), usual: round(s.usual), could_save: round(s.potential) }));
    }
    const f = (v) => nf(v, 0), ins = [], act = [];
    if (m.next_month) { const n = m.next_month; ins.push(`${n.month} is forecast at ${f(n.income)} income and ${f(n.expense)} expense, leaving ${f(n.net)}.`); }
    for (const a of m.unusual_spending.slice(0, 2)) ins.push(`${a.category} is ${f(a.this_month)} this month against a typical ${f(a.typical)}.`);
    for (const s of (m.savings_ideas || []).slice(0, 2)) act.push(`Bring ${s.category} back from ${f(s.recent)} to about ${f(s.usual)} a month to save ${f(s.could_save)}.`);
    if (m.next_month && m.next_month.net < 0) act.push(`The forecast shows a ${f(Math.abs(m.next_month.net))} shortfall: postpone non-essential spending.`);
    if (!act.length) act.push('Spending is within its usual range: keep moving the surplus to savings each month.');
    if (!ins.length) ins.push('Not enough history yet for a forecast.');
    return { metrics: m, template: { insights: ins.slice(0, 5), actions: act.slice(0, 3) } };
}

// ---------- analytics-context component (PeriodContext, without the analytics-run tables) ----------
export const CPI = { '2023-01': 8.57, '2023-02': 8.78, '2023-03': 9.01, '2023-04': 9.24, '2023-05': 9.94, '2023-06': 9.74, '2023-07': 9.69, '2023-08': 9.92, '2023-09': 9.63, '2023-10': 9.93, '2023-11': 9.49, '2023-12': 9.52,
    '2024-01': 9.56, '2024-02': 9.59, '2024-03': 9.62, '2024-04': 9.66, '2024-05': 9.69, '2024-06': 9.72, '2024-07': 11.66, '2024-08': 10.49, '2024-09': 9.92, '2024-10': 10.87, '2024-11': 10.48, '2024-12': 10.10,
    '2025-01': 9.71, '2025-02': 9.32, '2025-03': 9.35, '2025-04': 9.20, '2025-05': 9.05, '2025-06': 8.48, '2025-07': 8.55, '2025-08': 8.29, '2025-09': 8.36, '2025-10': 8.17, '2025-11': 8.29, '2025-12': 8.49,
    '2026-01': 8.58, '2026-02': 9.13, '2026-03': 8.71, '2026-04': 9.04, '2026-05': 9.42, '2026-06': 9.16, '2026-07': 8.71, '2026-08': 8.26, '2026-09': 8.34 };
const HIJRI_YEAR_DAYS = 354;

/** csToday: ledger cut at today. Returns the ctx of components/analytics-context. */
export function periodContext({ csToday, cats, mode, start, end, today }) {
    const s = start, e0 = end < today ? end : today, e = e0 < s ? s : e0, days = diffDays(s, e) + 1;
    const ms = M.monthOf(s, mode), me = M.monthOf(e, mode);
    const whole = s === M.currentMonth(mode, s)[0] && e === M.currentMonth(mode, e)[1] ? (me.y - ms.y) * 12 + me.m - ms.m + 1 : null;
    const periodMonths = whole || days / 30.44;
    const first = firstLast(csToday).first ?? today;
    const mon = (a, b) => monthly(csToday, cats, mode, { from: a, to: b });
    const tot = (a, b) => {
        const m = mon(a, b), v = Object.values(m), rec = new Set(within(csToday, a, b).map((c) => c.ym));
        return { income: round(sum(v.map((x) => x.income)), 2), expense: round(sum(v.map((x) => x.expense)), 2), core: round(sum(v.map((x) => x.core)), 2), one_off: round(sum(v.map((x) => x.one_off)), 2),
            one_off_rows: 0, empty_months: Object.keys(m).filter((k) => !rec.has(k)).length };
    };
    const cur = tot(s, e);
    const refs = { previous_period: whole ? [monthsAgo(mode, whole, s)[0], addDays(s, -1)] : [addDays(s, -days), addDays(s, -1)],
        same_period_last_year: [subYear(s, true), subYear(e, true)], same_hijri_period_last_year: [addDays(s, -HIJRI_YEAR_DAYS), addDays(e, -HIJRI_YEAR_DAYS)] };
    const compare = {};
    for (const [k, [a, b]] of Object.entries(refs)) { if (b < first) continue; compare[k] = { from: a, to: b, ...tot(a, b) }; }
    const firstCm = M.currentMonth(mode, first)[0];
    for (const k of [3, 6, 12]) {
        let from = monthsAgo(mode, k, s)[0]; if (from < firstCm) from = firstCm;
        const to = addDays(M.currentMonth(mode, s)[0], -1);
        if (to < from) continue;
        const m = Object.values(mon(from, to)), n = m.length, avg = (key) => round(sum(m.map((x) => x[key])) / n * periodMonths, 2);
        compare[`average_${k}_months`] = { from, to, months: n, income: avg('income'), expense: avg('expense'), core: avg('core'), one_off: avg('one_off') };
    }
    const factors = inflationFactors(CPI, today.slice(0, 7));
    const fac = (ym) => { const ks = Object.keys(factors).sort(); if (!ks.length) return 1; return factors[ym < ks[0] ? ks[0] : ym] ?? 1; };
    const mid = (a, b) => M.monthKey(addDays(a, Math.floor(diffDays(a, b) / 2)), mode);
    const fCur = fac(mid(s, e));
    for (const c of Object.values(compare)) {
        const fRef = fac(mid(c.from, c.to));
        for (const f of ['income', 'expense', 'core']) {
            c[`${f}_change_percent`] = c[f] > 0 ? round(100 * (cur[f] - c[f]) / c[f]) : null;
            c[`${f}_real_change_percent`] = c[f] > 0 ? round(100 * (cur[f] * fCur - c[f] * fRef) / (c[f] * fRef)) : null;
        }
    }
    // Forecast of the first not-completed month from the completed months (the PHP reads its stored analytics run; this is the ensemble of engine/timeseries).
    const curKey = M.monthKey(today, mode), all = monthly(csToday, cats, mode, { to: today }), done = Object.entries(all).filter(([k]) => k < curKey).map(([, v]) => v);
    const forecast = {};
    for (const [series, label] of [['income', 'income'], ['core', 'core']]) {
        const y = done.map((v) => v[series]);
        if (y.length >= 4) { const r = ensemble(y); forecast[series] = { month: curKey, expected: round(r.forecast), range_80: [round(r.lo), round(r.hi)], model: r.method, backtest_mase: null }; }
    }
    const metrics = { period: [s, e], income: round(cur.income), expense: round(cur.expense), everyday_spending: round(cur.core), one_off_spending: round(cur.one_off) };
    for (const [k, r] of Object.entries(compare)) (metrics.compared_with ??= {})[k] = { expense: round(r.expense), expense_change_percent: r.expense_change_percent, expense_change_after_inflation_percent: r.expense_real_change_percent,
        income: round(r.income), income_change_percent: r.income_change_percent, income_change_after_inflation_percent: r.income_real_change_percent };
    metrics.unusual_transactions = 0;
    const t = [`Between ${s} and ${e} you earned ${nf(metrics.income, 0)} and the ledger shows ${nf(metrics.expense, 0)} of expenses.`];
    if (metrics.one_off_spending > 0) t.push(`One-off purchases account for ${nf(metrics.one_off_spending, 0)}; everyday spending was ${nf(metrics.everyday_spending, 0)}.`);
    for (const [k, w] of [['previous_period', 'the previous period'], ['same_period_last_year', 'the same period last year'], ['average_12_months', 'the 12-month average']]) {
        const p = metrics.compared_with?.[k]?.expense_change_percent;
        if (p != null) t.push(`Expenses were ${Math.abs(p)}% ${p >= 0 ? 'above' : 'below'} ${w} (${nf(metrics.compared_with[k].expense, 0)}).`);
    }
    return { from: s, to: e, current: cur, compare, unusual: null, forecast, quality: { cut_at_today: end > today, one_offs: 0, comma_amounts: 0, months_without_entries: cur.empty_months },
        insights: { metrics, template: { insights: t.slice(0, 5), actions: ['No single transaction stands out; compare the largest categories with last year.'] } } };
}

// ---------- Budget projection ----------
/** BudgetPredictor::historyColumns. expense cells = ledger EXPENSE. */
export function historyColumns(cs, mode, today, start, end, savedLines) {
    const exp = cs.filter((c) => c.kind === 'EXPENSE');
    const sums = (a, b) => { const o = {}; for (const c of exp) if (c.date >= a && c.date <= b) o[c.cat] = (o[c.cat] || 0) + c.amount; return o; };
    let from, to, months, label;
    if (start && end) { from = start; to = end; months = Math.max(1, round((diffDays(from, to) + 1) / 30.4375, 1)); label = `${from} to ${to}`; }
    else {
        const first = exp.reduce((a, c) => (a === null || c.date < a ? c.date : a), null) ?? today;
        from = M.currentMonth(mode, first)[0]; to = addDays(M.currentMonth(mode, today)[0], -1);
        months = Math.max(1, diffMonths(from, addDays(to, 1)));
        label = `All Time: ${ymLabel(M.monthKey(from, mode))} – ${ymLabel(M.monthKey(to, mode))}`;
    }
    const prev = monthsAgo(mode, 1, today), cur = M.monthOf(today, mode);
    return { avg: Object.fromEntries(Object.entries(sums(from, to)).map(([k, v]) => [k, round(v / months, 2)])), months, label, last: sums(prev[0], prev[1]),
        last_label: new Date(`${prev[1]}T00:00:00Z`).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }), saved: savedLines || {}, saved_label: M.label(cur) };
}
export const METHOD_NAMES = { seasonalNaive: 'Seasonal', wma: 'Weighted avg', ses: 'Exp. smoothing', holtDamped: 'Holt trend', holtWinters: 'Holt-Winters', croston: 'Croston', none: '—' };

/** AnalyticsController::budgetForecast: 6 completed label months before the current one, linear forecast. */
export function budgetForecast(csAll, mode, today) {
    const cur = M.monthKey(today, mode), by = {};
    for (const c of csAll) if (c.kind === 'EXPENSE') by[c.ym] = (by[c.ym] || 0) + c.amount;
    const history = []; for (let i = 6; i >= 1; i--) { const k = shiftYm(cur, -i); history.push({ label: ymLabel(k), total: by[k] || 0 }); }
    return { history, forecast_labels: [0, 1, 2].map((i) => ymLabel(shiftYm(cur, i))), forecast: linearForecast(history.map((h) => h.total), 3) };
}

/** Multi-year monthly averages from per-entry rows (rows: EXPENSE entries): { cat: { month: {avg_amount,total_amount,years_count,transaction_count} } } + overall. */
export function multiYearAverages(rows, expenseCatIds, mode) {
    const ids = new Set(expenseCatIds.map(String)), perCat = {}, overall = {};
    const add = (o, key, r, l) => { const x = (o[key] ??= { total: 0, n: 0, years: new Set() }); x.total += r.amount; x.n++; x.years.add(l.y); };
    for (const r of rows) {
        if (r.type !== 'EXPENSE' || !ids.has(String(r.categoryId))) continue;
        const l = M.monthOf(r.date, mode);
        add((perCat[r.categoryId] ??= {}), l.m, r, l); add(overall, l.m, r, l);
    }
    const shape = (x, m) => ({ month: +m, month_name: MONTH_NAMES[m - 1], avg_amount: Math.ceil(x.total / x.n), total_amount: Math.ceil(x.total), years_count: x.years.size, transaction_count: x.n });
    return { perCat: Object.fromEntries(Object.entries(perCat).map(([c, o]) => [c, Object.fromEntries(Object.entries(o).map(([m, x]) => [m, shape(x, +m)]))])),
        overall: Object.fromEntries(Object.entries(overall).map(([m, x]) => [m, shape(x, +m)])) };
}

// ---------- Predictive budget ----------
/** AnalyticsController::predictiveBudget rows. The PHP engine's per-category back-test is replaced by engine/timeseries ensemble (one step ahead only). */
export function predictiveBudget(csAll, cats, mode, start, end, today) {
    const spend = spendByCatMonth(csAll), hist = monthsBetween(M.monthKey(start, mode), M.monthKey(end, mode));
    const months = hist.length ? hist : [M.monthKey(end, mode)];
    const target = shiftYm(months.at(-1), 1), curKey = M.monthKey(today, mode);
    const lastCompleted = [shiftYm(target, -1), shiftYm(curKey, -1)].sort()[0];
    const ahead = (+target.slice(0, 4) - +lastCompleted.slice(0, 4)) * 12 + (+target.slice(5, 7) - +lastCompleted.slice(5, 7));
    const first = csAll.reduce((a, c) => (a === null || c.ym < a ? c.ym : a), null);
    const rows = [];
    for (const c of cats.filter((x) => x.type === 'EXPENSE')) {
        const by = spend[String(c.id)] || {}, totals = months.map((k) => by[k] || 0);
        if (sum(totals) <= 0) continue;
        const lin = linearForecast(totals, 1), linear = Math.max(lin.forecast[0], 0);
        let b = null;
        if (ahead >= 1 && ahead <= 3 && first && lastCompleted >= first) {
            // shortcut: more than one month ahead feeds each forecast back in (recursive); the PHP engine has direct multi-step models.
            const series = monthsBetween(first, lastCompleted).map((k) => by[k] || 0);
            let r = ensemble(series);
            for (let i = 1; i < ahead && r.method !== 'none'; i++) { series.push(r.forecast); r = ensemble(series); }
            if (r.method !== 'none') b = { mean: r.forecast, lo80: r.lo, hi80: r.hi, model: METHOD_NAMES[r.method] ?? r.method, note: `Best of ${Object.keys(r.weights).length} models, back-tested on the last 6 months.` };
        }
        rows.push({ category: c.name, last_6_months: totals, predicted_next_month: b ? b.mean : linear, lower: b ? b.lo80 : Math.max(lin.lower[0], 0), upper: b ? b.hi80 : Math.max(lin.upper[0], 0),
            model: b?.model ?? 'Linear trend', mase: null, note: b?.note ?? 'No back-tested model for this category; linear trend shown.', linear_prediction: linear });
    }
    rows.sort((a, b) => b.predicted_next_month - a.predicted_next_month);
    return { rows, target, targetLabel: ymLabelLong(target), totalLinear: sum(rows.map((r) => r.linear_prediction)), totalPredicted: sum(rows.map((r) => r.predicted_next_month)) };
}
export const ymLabelLong = (k) => `${MONTH_NAMES[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
