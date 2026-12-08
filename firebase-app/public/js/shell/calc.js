// Pure maths for the shell and the dashboard (no DOM, no Firebase): date presets, budget rows and alerts, search, rule totals.
import * as M from '../model.js';
import { ITEMS } from '../nav.js';

export const WARN_AT = 80; // % of budget at which a category raises an alert (BudgetService::WARN_AT)

/** 'Good morning' etc. for an hour 0-23 (Laravel top bar: 5-11 morning, 12-17 afternoon, else evening). */
export const greeting = (hour) => (hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening');

/** [from, to] of a whole year of label months (official: 26 Dec of the year before to 25 Dec). */
export const yearRange = (y, mode) => [M.monthRange(y, 1, mode)[0], M.monthRange(y, 12, mode)[1]];

/**
 * The date-range filter presets (date-range-filter.blade.php): [{ label, from, to }].
 * today 'YYYY-MM-DD', min = first record date or null (All time then starts 5 years back).
 */
export function presets(mode, today, min) {
    const cur = M.monthOf(today, mode), ago = (n) => M.monthRange(...Object.values(M.shiftMonth(cur, -n)), mode);
    const fiveBack = `${+today.slice(0, 4) - 5}${today.slice(4)}`;
    return [
        { label: 'This month', from: M.currentMonth(mode, today)[0], to: today },
        { label: 'Last month', from: ago(1)[0], to: ago(1)[1] },
        { label: 'Last 3 months', from: ago(2)[0], to: today },
        { label: 'This year', from: yearRange(cur.y, mode)[0], to: today },
        { label: 'Last 12 months', from: ago(11)[0], to: today },
        { label: 'All time', from: min || fiveBack, to: today },
    ];
}

/** Budget rows like BudgetService::currentMonth: [{ id, name, budget, spent, remaining, percent }], most used first. */
export function budgetRows(lines, expenseBy, categories) {
    const name = Object.fromEntries(categories.map((c) => [String(c.id), c.name]));
    return Object.entries(lines)
        .filter(([id, b]) => Number(b) > 0 && !M.NOT_SPENDING.includes(id))
        .map(([id, b]) => {
            const budget = Number(b), spent = expenseBy[id] || 0;
            return { id, name: name[id] || `Category ${id}`, budget, spent, remaining: budget - spent, percent: Math.round((spent / budget) * 100) };
        })
        .sort((a, b) => b.percent - a.percent);
}

/** Rows at or over warnAt percent of budget (the top-bar bell). */
export const budgetAlerts = (rows, warnAt = WARN_AT) => rows.filter((r) => r.percent >= warnAt);

/** Progress-bar colour: danger from 100 %, warning from WARN_AT, else success. */
export const barClass = (percent) => (percent >= 100 ? 'bg-danger' : percent >= WARN_AT ? 'bg-warning' : 'bg-success');

/** Menu pages whose label contains q (case-insensitive): [{ route, label, icon }]. */
export const searchPages = (q, items = ITEMS) => {
    const s = String(q || '').trim().toLowerCase();
    return s ? items.filter((i) => i.label.toLowerCase().includes(s)) : [];
};

/** Entries whose name contains q, newest first, from rows already in memory. */
export function searchEntries(pool, q, limit = 8) {
    const s = String(q || '').trim().toLowerCase();
    if (s.length < 2) return [];
    return pool.filter((e) => String(e.name || '').toLowerCase().includes(s)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, limit);
}

/** Spending by 50/30/20 rule from { categoryId: amount } and the categories ({ NEEDS, WANTS, SAVINGS }). */
export function ruleTotals(expenseBy, categories) {
    const rule = Object.fromEntries(categories.map((c) => [String(c.id), c.rule]));
    const out = { NEEDS: 0, WANTS: 0, SAVINGS: 0 };
    for (const [id, v] of Object.entries(expenseBy)) if (rule[id] in out) out[rule[id]] += v;
    return out;
}

/** One row of the dashboard month table: salary (income category 1) split 50/30/20 against the spending of each rule. */
export function monthRow(t, categories, salaryId = '1') {
    const salary = t.incomeBy[salaryId] || 0, spent = ruleTotals(t.expenseBy, categories);
    const r = (v) => Math.round(v * 100) / 100;
    return { income: t.income, expense: t.expense, needs: r(salary * 0.5), wants: r(salary * 0.3), savings: r(salary * 0.2),
        spentNeeds: spent.NEEDS, spentWants: spent.WANTS, spentSavings: spent.SAVINGS };
}

/** Share of the expense total per category: [{ id, name, amount, percent }], biggest first, top n. */
export function topShare(expenseBy, categories, expense, n = 3) {
    const name = Object.fromEntries(categories.map((c) => [String(c.id), c.name]));
    return Object.entries(expenseBy).sort((a, b) => b[1] - a[1]).slice(0, n)
        .map(([id, amount]) => ({ id, name: name[id] || `Category ${id}`, amount, percent: expense > 0 ? (amount / expense) * 100 : 0 }));
}

export const savingsRate = (income, expense) => (income > 0 ? ((income - expense) / income) * 100 : 0);
