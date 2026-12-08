// Pure part of the Interactive Dashboard: the ReportController::interactiveDashboard* JSON endpoints and AnalyticsController::budgetAlerts.
import * as M from '../model.js';
import * as A from '../engine/analysis.js';

const sum = (a) => a.reduce((s, v) => s + v, 0);
const inRange = (d, kind, start, end) => sum(d.cs.filter((c) => c.kind === kind && c.date >= start && c.date <= end).map((c) => c.amount));

/** .../data/summary */
export function summary(d, start, end) {
    const totalIncome = inRange(d, 'INCOME', start, end), totalExpense = inRange(d, 'EXPENSE', start, end);
    return { totalIncome, totalExpense, net: totalIncome - totalExpense, cashBalances: d.balances };
}
/** .../data/monthly-trend: the last 12 label months, oldest first */
export function monthlyTrend(d) {
    const cur = M.monthOf(d.today, d.mode), months = [], income = [], expense = [];
    for (let i = 11; i >= 0; i--) { const s = M.shiftMonth(cur, -i), [a, b] = M.monthRange(s.y, s.m, d.mode); months.push(`${s.y}-${String(s.m).padStart(2, '0')}`); income.push(inRange(d, 'INCOME', a, b)); expense.push(inRange(d, 'EXPENSE', a, b)); }
    return { months, income, expense };
}
/** .../data/category-breakdown (and top-categories with a limit) */
export const categoryBreakdown = (d, start, end, limit = null) => A.categoryBreakdown(d, start, end).slice(0, limit ?? undefined).map((r) => ({ category_id: r.category_id, category: r.category_name, total: r.amount }));
/** .../data/budget-alerts: the budgets of the month the range ends in that are over 100% */
export function budgetAlerts(d, end) { const e = M.monthOf(end, d.mode); return A.budgetUtilization(d, `${e.y}-${String(e.m).padStart(2, '0')}`).filter((r) => r.utilization_percent > 100); }

/** HandCash rows [{ date, name, rules, types, amount }] from the entries with an account, cash rows and both sides of each transfer. */
export function handRows({ entries, transfers, cash }) {
    const rows = [];
    for (const e of entries) if (e.account) rows.push({ date: e.date, name: e.name, rules: e.account, types: e.cashType, amount: e.amount });
    for (const c of cash) rows.push({ date: c.date, name: c.name, rules: c.account, types: c.type, amount: c.amount });
    for (const t of transfers) { rows.push({ date: t.date, name: t.name, rules: t.from, types: 'WIDROWS', amount: t.amount }); rows.push({ date: t.date, name: t.name, rules: t.to, types: 'SAVE', amount: t.amount }); }
    return rows.map((r, i) => [r, i]).sort((a, b) => (a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1])).map((x) => x[0]);
}
/** .../data/savings-loans */
export function savingsLoans(rows) {
    const t = (types, rule) => sum(rows.filter((r) => r.types === types && (!rule || r.rules === rule)).map((r) => r.amount));
    return { savings_total: t('SAVE'), withdrawals_total: t('WIDROWS'), loan_in: t('SAVE', 'LOAN'), loan_out: t('WIDROWS', 'LOAN') };
}
/** .../data/running-balance: the first 1000 rows, oldest first, with the running balance */
export function runningBalance(rows, limit = 1000) {
    let balance = 0;
    return rows.slice(0, limit).map((r) => { balance += r.types.toLowerCase() === 'save' ? r.amount : -r.amount; return { ...r, balance: Math.round(balance * 100) / 100 }; });
}
/** The four insight cards (savings rate, expense ratio, month-over-month). */
export function insightCards(s, trend) {
    const rate = s.totalIncome > 0 ? s.net / s.totalIncome * 100 : 0, ratio = s.totalIncome > 0 ? s.totalExpense / s.totalIncome * 100 : 0;
    let inc = null, exp = null;
    if (trend?.income?.length >= 2) {
        const n = trend.income.length, pi = trend.income[n - 2], pe = trend.expense[n - 2];
        inc = pi > 0 ? (trend.income[n - 1] - pi) / pi * 100 : null; exp = pe > 0 ? (trend.expense[n - 1] - pe) / pe * 100 : null;
    }
    const pct = (v) => (v === null || Number.isNaN(v) ? 'N/A' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
    return [['Savings Rate (Range)', `${rate.toFixed(1)}%`], ['Expense Ratio (Range)', `${ratio.toFixed(1)}%`], ['Income vs Last Month', pct(inc)], ['Expense vs Last Month', pct(exp)]];
}
export const whatIf = (total, reducePercent) => (Number(total) || 0) * (Number(reducePercent) / 100);
