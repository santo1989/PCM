// Pure parts of the two dashboard widgets that need the data modules: "This Month's Insights" (InsightEngine::forPeriod) and "Upcoming recurring".
import { addDays } from '../engine/ventures.js';

/** Dates of the period before [start, end] with the same length. */
export function previousPeriod(start, end) {
    const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 864e5) + 1;
    return { days, from: addDays(start, -days), to: addDays(start, -1) };
}

/** [{type: success|warning|danger|info, message}] from period totals: { income, expense, expenseBy:{catId:n} }, prevExpense, days, names {catId:name}. */
export function insightsFor({ income, expense, expenseBy = {}, prevExpense = 0, days, names = {} }) {
    if (income <= 0 && expense <= 0) return [{ type: 'info', message: 'No transactions recorded for this period yet.' }];
    const out = [];
    if (income > 0) {
        const rate = ((income - expense) / income) * 100;
        if (rate >= 20) out.push({ type: 'success', message: `Savings rate is ${rate.toFixed(1)}% — comfortably above the healthy 20% target.` });
        else if (rate >= 0) out.push({ type: 'warning', message: `Savings rate is ${rate.toFixed(1)}%, below the healthy 20% target.` });
        else out.push({ type: 'danger', message: `Spending exceeded income by ${Math.abs(rate).toFixed(1)}% this period — a net loss.` });
    }
    if (prevExpense > 0 && expense > 0) {
        const change = ((expense - prevExpense) / prevExpense) * 100;
        if (Math.abs(change) >= 10) out.push({ type: change > 0 ? 'warning' : 'success', message: `Expenses are ${change > 0 ? 'up ' : 'down '}${Math.abs(change).toFixed(1)}% compared to the previous ${days}-day period.` });
    }
    const top = Object.entries(expenseBy).sort((a, b) => b[1] - a[1])[0];
    if (expense > 0 && top && names[top[0]] && (top[1] / expense) * 100 >= 25) out.push({ type: 'info', message: `${names[top[0]]} is the biggest expense category, making up ${((top[1] / expense) * 100).toFixed(0)}% of spending this period.` });
    return out;
}

/** The next n active rules by next run date. */
export const upcoming = (rules, n = 5) => rules.filter((r) => r.isActive && r.nextRunOn).sort((a, b) => (a.nextRunOn < b.nextRunOn ? -1 : a.nextRunOn > b.nextRunOn ? 1 : 0)).slice(0, n);
