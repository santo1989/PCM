// Pure helpers for the shell, dashboard and importer. Imports only model.js, so `node --test` can load it.
import * as M from './model.js';

const AUTH_MESSAGES = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/invalid-email': 'That email address does not look right.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes, or reset your password.',
    'auth/network-request-failed': 'No connection. Check your internet and try again.',
    'auth/missing-password': 'Enter your password.',
    'auth/missing-email': 'Enter your email address.',
    'permission-denied': 'Not allowed. Sign in again, or check the Firestore rules.',
    unavailable: 'The server cannot be reached right now. Changes are kept and sent when you are back online.',
    'resource-exhausted': 'The free daily limit of Firebase has been reached. Try again tomorrow.',
};

/** Friendly text for a Firebase (or any) error. */
export function friendlyError(e) {
    const code = String(e?.code || '').replace(/^firestore\//, '');
    return AUTH_MESSAGES[code] || (e?.message && !/^Firebase:/.test(e.message) ? e.message : 'Something went wrong. Please try again.');
}

import { ROUTES } from './nav.js';
export { ROUTES }; // the whitelist is derived from nav.js: add a page there and it routes

/** '#/entries?account=X&x=1' -> { name: 'entries', params: { account: 'X', x: '1' } }; unknown or empty name -> 'dashboard'. */
export function parseHash(hash) {
    const [path, ...q] = String(hash || '').replace(/^#\/?/, '').split('?');
    const name = path.split('/')[0];
    return { name: ROUTES.includes(name) ? name : 'dashboard', params: Object.fromEntries(new URLSearchParams(q.join('?'))) };
}
/** '#/entries?x=1' -> 'entries'; unknown or empty -> 'dashboard'. */
export const routeOf = (hash) => parseHash(hash).name;

// ---------- dashboard ----------

/** Last 7 days (ending today) of spending from a totals() result: [{date, expense}], oldest first. */
export function lastDays(byDay, today, n = 7) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) {
        const date = M.ymd(new Date(M.parse(today).getTime() - i * 86400000));
        out.push({ date, expense: byDay[date]?.expense || 0 });
    }
    return out;
}

/** Top n categories of a { categoryId: amount } map with names: [{id, name, amount}]. */
export function topCategories(by, categories, n = 5) {
    const name = Object.fromEntries(categories.map((c) => [String(c.id), c.name]));
    return Object.entries(by).map(([id, amount]) => ({ id, name: name[id] || `Category ${id}`, amount }))
        .sort((a, b) => b.amount - a.amount).slice(0, n);
}

/** Budget used: the month spending against the whole budget, as a % (null without a budget). */
export function budgetUsed(lines, expenseBy) {
    const budget = Object.entries(lines).reduce((s, [id, v]) => s + (M.NOT_SPENDING.includes(id) ? 0 : Number(v)), 0);
    const spent = Object.entries(expenseBy).reduce((s, [id, v]) => s + (M.NOT_SPENDING.includes(id) ? 0 : v), 0);
    return { budget, spent, pct: budget > 0 ? Math.round((spent / budget) * 100) : null };
}

/** Sum of everyday (LIQUID) account balances and the per-account list, biggest first. */
export function liquid(balances) {
    const list = M.LIQUID.map((k) => ({ key: k, name: M.ACCOUNTS[k], balance: balances[k] || 0 }));
    return { total: Math.round(list.reduce((s, a) => s + a.balance * 100, 0)) / 100, list: list.filter((a) => a.balance !== 0).sort((a, b) => b.balance - a.balance) };
}

// ---------- import ----------

const ARRAYS = ['categories', 'entries', 'transfers', 'cash', 'budgets'];

/** Returns { error } or { counts } for a parsed export file. Row-level checks happen again in db.importAll. */
export function validateExport(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'This is not an export file (expected a JSON object).' };
    const counts = {};
    for (const k of ARRAYS) {
        if (!Array.isArray(data[k])) return { error: `The file has no "${k}" list. Use the file made by php artisan firestore:export.` };
        counts[k] = data[k].length;
    }
    if (!counts.entries && !counts.transfers && !counts.cash) return { error: 'The file has no entries, transfers or cash rows.' };
    for (const k of ['categories', 'entries', 'transfers', 'cash']) {
        const bad = data[k].findIndex((r) => !r || typeof r !== 'object' || r.id == null || r.id === '');
        if (bad >= 0) return { error: `${k} row ${bad + 1} has no id.` };
    }
    const rows = counts.categories + counts.entries + counts.transfers + counts.cash + counts.budgets;
    return { counts, rows, writes: rows + Object.keys(M.build(data)).length + 1 };
}

/**
 * Compare the export's checks with what the app computes. checks: { income, expense, balances: { ACCOUNT: taka } }.
 * app: { income, expense, balances }. Returns rows { label, expected, actual, match } (cent tolerance).
 */
export function compareChecks(checks, app) {
    const rows = [];
    const add = (label, expected, actual) => {
        if (expected == null) return;
        rows.push({ label, expected: Number(expected), actual, match: Math.abs(Number(expected) - actual) < 0.005 });
    };
    add('Total income', checks?.income, app.income);
    add('Total spending', checks?.expense, app.expense);
    // Both sides: the export leaves zero balances out, and an account only the app has must show too.
    if (checks) for (const k of new Set([...Object.keys(checks.balances || {}), ...Object.keys(app.balances || {})])) add(M.ACCOUNTS[k] || k, checks.balances?.[k] ?? 0, app.balances[k] || 0);
    return rows;
}
