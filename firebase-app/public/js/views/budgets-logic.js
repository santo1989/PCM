// Pure helpers for the Budgets screen (older helpers kept; budgetMonth / budgetInsights live in money-logic.js).
export const level = (pct) => (pct >= 100 ? 'danger' : pct >= 80 ? 'warning' : 'success');
export const percent = (spent, budget) => (budget > 0 ? Math.round((spent / budget) * 100) : null);
/** Laravel bar colour of the Budgets page: none grey, from 100 red, from 80 yellow. */
export const barClass = (p) => (p === null ? 'bg-secondary' : p >= 100 ? 'bg-danger' : p >= 80 ? 'bg-warning' : 'bg-success');

/** One row per expense category (NOT_SPENDING excluded): budget, spent, used %, level. */
export function budgetRows(cats, lines, expenseBy, notSpending) {
    return cats.filter((c) => c.type === 'EXPENSE' && !notSpending.includes(String(c.id))).map((c) => {
        const budget = Number(lines[c.id] || 0), spent = Number(expenseBy[c.id] || 0), pct = percent(spent, budget);
        return { id: c.id, name: c.name, budget, spent, pct, level: pct == null ? (spent > 0 ? 'danger' : 'secondary') : level(pct) };
    });
}
/** Typed values {id: '1200'} -> lines for db.saveBudget (blank means none). */
export const linesFromInputs = (values) => Object.fromEntries(Object.entries(values).map(([id, v]) => [id, v === '' ? '' : Number(v)]));
export const standingLines = (cats, notSpending) => Object.fromEntries(cats.filter((c) => c.type === 'EXPENSE' && c.monthlyBudget > 0 && !notSpending.includes(String(c.id))).map((c) => [c.id, c.monthlyBudget]));
/** { id: suggested } for rows with a suggestion above 0, rounded as the Laravel "use" links do. */
export const suggestedLines = (rows) => Object.fromEntries(rows.filter((r) => r.suggested > 0).map((r) => [r.category_id, Math.round(r.suggested)]));
