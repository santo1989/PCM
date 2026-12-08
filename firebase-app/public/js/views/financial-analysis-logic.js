// Pure part of the Financial Analysis page: FinancialAnalysisService::getDashboardData over the engine/analysis.js functions.
import * as A from '../engine/analysis.js';
import { dayOfWeekSpending } from '../engine/reports.js';

export const PERIODS = [['this_month', 'This Month'], ['last_month', 'Last Month'], ['last_3_months', 'Last 3 Months'], ['last_6_months', 'Last 6 Months'], ['last_12_months', 'Last 12 Months'], ['this_year', 'This Year'], ['last_year', 'Last Year'], ['custom', 'Custom Range']];

import * as M from '../model.js';
/** The label months whose budgets the dashboard needs (health score: current month; budget widget: the range end). */
export const budgetMonths = (d, range) => [...new Set([`${range.year}-${String(range.month).padStart(2, '0')}`, M.monthKey(d.today, d.mode)])];

/** FinancialAnalysisDataTable::rows: the entries of the range (optionally one category), newest first, at most 500. */
export function transactionRows(entries, cats, range, categoryId, limit = 500) {
    const name = Object.fromEntries(cats.map((c) => [String(c.id), c.name]));
    return entries.filter((e) => e.date >= range.start && e.date <= range.end && (!categoryId || String(e.categoryId) === String(categoryId)))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, limit)
        .map((e) => ({ id: e.id, date: e.date, name: e.name, category: name[String(e.categoryId)] ?? 'Unknown', category_id: e.categoryId, types: e.type, rules: e.rule, amount: e.amount }));
}

export function dashboardData(d, f, transactions = []) {
    const range = A.resolveDateRange(f, d.mode, d.today), categoryId = f.category_id || null, { start, end } = range;
    return { range: { start, end, label: range.label }, kpis: A.kpiSet(d, start, end), trend: A.trendData(d, start, end), category_breakdown: A.categoryBreakdown(d, start, end, categoryId),
        spending_by_rule: A.spendingByRule(d, start, end), budget: A.budgetWidget(d, range.year, range.month), investment: A.investmentWidget(d), day_of_week: dayOfWeekSpending(d.cs, start, end),
        monthly_comparison: A.monthlyComparison(d, range.year, range.month), health_score: A.healthScore(d), transactions, ai_insights: A.aiInsights(d, start, end) };
}
