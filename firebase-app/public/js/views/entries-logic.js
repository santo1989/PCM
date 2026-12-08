// Pure helpers for the Income & Expenses screen (no DOM, no Firebase).
import * as M from '../model.js';

export const DIRECTION = { EXPENSE: 'WIDROWS', INCOME: 'SAVE' };
export const categoriesFor = (cats, type) => cats.filter((c) => c.type === type);
export const matchName = (rows, q) => { const s = String(q || '').trim().toLowerCase(); return s ? rows.filter((r) => String(r.name).toLowerCase().includes(s)) : rows; };
const num = (v) => (v === '' || v == null ? NaN : Number(v));

/** Form values (strings) -> row for db.save. The category's rule is copied onto the entry, as the PHP app does. Validation stays with M.invalid. */
export function entryRow(f, cats) {
    const cat = cats.find((c) => String(c.id) === String(f.categoryId));
    return {
        ...(f.id ? { id: f.id } : {}),
        date: f.date, name: f.name, type: f.type, categoryId: f.categoryId, rule: cat ? cat.rule : '0',
        amount: num(f.amount), account: f.account || null, cashType: f.account ? (f.cashType || DIRECTION[f.type]) : null,
        client: String(f.client || '').trim() || null,
    };
}

/** The on-screen filters that Firestore cannot run: Types (multi) and Name. types [] = all. */
export function filterEntries(rows, { types = [], name = '' } = {}) {
    const t = types.map((x) => String(x).toUpperCase());
    return matchName(rows.filter((r) => !t.length || t.includes(r.type)), name);
}

/**
 * Category-wise table of a period: { categoryId: taka } -> [{ name, amount }], biggest first, zero rows left out
 * (the breakdown modals of the Laravel page). Categories in id order first, so equal amounts keep that order.
 */
export function breakdown(by, cats) {
    const rows = cats.filter((c) => Number(by[c.id] || 0) !== 0).map((c) => ({ name: c.name, amount: Number(by[c.id]) }));
    return rows.map((r, i) => [r, i]).sort((a, b) => b[0].amount - a[0].amount || a[1] - b[1]).map((x) => x[0]);
}

/**
 * The create modal's rows -> what to save. raw: [{ date, categoryId, name, amount (number|null), amountText, cashType, account }].
 * Rows with an empty amount are skipped (the Laravel store() does the same). Names are saved in capitals as the Laravel app does.
 * Returns { rows: [{ index, row }], errors: ['Row 2: Choose a category.'] }; nothing at all to save is an error too.
 */
export function createRows(raw, cats) {
    const rows = [], errors = [];
    raw.forEach((r, i) => {
        if (r.amountText === '' || r.amountText == null) return;
        const cat = cats.find((c) => String(c.id) === String(r.categoryId));
        const row = entryRow({ date: r.date, name: String(r.name || '').trim().toUpperCase(), type: cat ? cat.type : '', categoryId: r.categoryId, amount: r.amount, account: r.account, cashType: r.cashType }, cats);
        const bad = !cat ? 'Choose a category.' : r.amount === null ? 'Enter an amount of 0 or more.' : M.invalid('entry', row);
        if (bad) errors.push(`Row ${i + 1}: ${bad}`); else rows.push({ index: i, row });
    });
    if (!rows.length && !errors.length) errors.push('All fields are null, Please fill up at least one field');
    return { rows, errors };
}

/** Edit form -> row: date, category, name and amount change; the cash link and the client stay as they were unless the form changes the account. */
export function editRow(before, f, cats) {
    const cat = cats.find((c) => String(c.id) === String(f.categoryId));
    return entryRow({ id: before.id, date: f.date, name: String(f.name || '').trim().toUpperCase(), type: cat ? cat.type : before.type, categoryId: f.categoryId, amount: f.amount,
        account: f.account, cashType: f.cashType, client: before.client }, cats);
}
