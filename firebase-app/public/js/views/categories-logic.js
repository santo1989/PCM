// Pure helpers for the Categories & Budgets screen.
export const RULES = ['0', 'NEEDS', 'WANTS', 'SAVINGS'];
/** Form values -> object for db.saveCategory. Income categories carry no rule or budget. */
export function categoryRow(f) {
    const expense = f.type === 'EXPENSE';
    const b = f.monthlyBudget === '' || f.monthlyBudget == null ? null : Number(f.monthlyBudget);
    return { ...(f.id ? { id: f.id } : {}), name: String(f.name || '').trim(), type: f.type, rule: expense && RULES.includes(f.rule) ? f.rule : '0', monthlyBudget: expense && b > 0 ? b : null };
}
/** Laravel: name required|min:3|max:191. */
export const categoryError = (c) => (!c.name || c.name.length < 3 ? 'The name must be at least 3 characters.' : c.name.length > 191 ? 'The name must not be greater than 191 characters.' : !['INCOME', 'EXPENSE'].includes(c.type) ? 'Choose income or expense.' : null);
/** Search (name, type, rule) and Types filter of the list; types [] = all. */
export function filterCategories(cats, { search = '', types = [] } = {}) {
    const s = search.trim().toLowerCase();
    return cats.filter((c) => (!types.length || types.includes(c.type)) && (!s || [c.name, c.type, c.rule].some((x) => String(x ?? '').toLowerCase().includes(s))));
}
/** Budget lines to store as standing category budgets: { id: amount } for expense categories only (applyBudgets). */
export const applyLines = (cats, lines) => cats.filter((c) => c.type === 'EXPENSE' && lines[c.id] > 0).map((c) => ({ ...c, monthlyBudget: Number(lines[c.id]) }));
