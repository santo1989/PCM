// Bounded loads of per-entry rows for the engine functions that cannot work from month summaries (one-off detection,
// recurring detection, installments), plus the ready-made BudgetPredictor.
// COST: every document returned is one read. A year of entries is a few hundred to a few thousand reads, so ask for the
// narrowest range, and keep the result: loadRows() caches by range for the session and serves a narrower range from a wider cached one.
import { col, all, forgetAll, getDocs, query, where, orderBy, limit, startAfter, documentId, rows } from './store.js';
import { monthDocs, categories, settings } from '../db.js';
import { inputsFromMonths, BudgetPredictor, monthlyFromRows, INSTALLMENT_ACCOUNTS } from '../engine/budget.js';
import * as M from '../model.js';

const cache = []; // { kind, from, to, rows }
export const forgetLedger = () => { cache.length = 0; predictor = null; forgetAll(); };

/**
 * Rows of 'entries' | 'transfers' | 'cash' dated from..to (inclusive 'YYYY-MM-DD'), oldest first, paged 500 at a time.
 * Reads = rows returned (once per session per range).
 */
export async function loadRows(kind, from, to) {
    const hit = cache.find((c) => c.kind === kind && c.from <= from && c.to >= to);
    if (hit) return hit.rows.filter((r) => r.date >= from && r.date <= to);
    const out = [];
    let after = null;
    for (;;) {
        const snap = await getDocs(query(col(kind), where('date', '>=', from), where('date', '<=', to), orderBy('date'), orderBy(documentId()), ...(after ? [startAfter(after.date, after.id)] : []), limit(500)));
        const page = rows(snap);
        out.push(...page);
        if (page.length < 500) break;
        after = page.at(-1);
    }
    cache.push({ kind, from, to, rows: out });
    return out;
}

/** Rows shaped for engine/reports.js detectOneOffs: EXPENSE entries of NEEDS/WANTS categories up to today. */
export async function oneOffRows(from, to = M.today()) {
    const mode = (await settings()).periodMode;
    return (await loadRows('entries', from, to)).filter((e) => e.type === 'EXPENSE' && ['NEEDS', 'WANTS'].includes(e.rule))
        .map((e) => ({ id: e.id, cat: String(e.categoryId), ym: M.monthKey(e.date, mode), amount: e.amount }));
}

async function byField(name, field, op, value, extra = []) {
    return rows(await getDocs(query(col(name), where(field, op, value), ...extra)));
}

let predictor = null;
/**
 * The BudgetPredictor (engine/budget.js) for this account: predict(month), compare(month), analytics(month), month = 'YYYY-MM'.
 * Reads once per session: all month summaries, categories, budgets, plus the DPS/FD/INVESTMENT rows
 * (transfers into DPS/FD and cash rows, and the INVESTMENT account's rows) - normally a few hundred documents.
 */
export async function budgetPredictor() {
    if (predictor) return predictor;
    const mode = (await settings()).periodMode;
    const [months, cats, budgets] = await Promise.all([monthDocs(), categories(), all('budgets')]);
    const inst = [
        ...(await byField('transfers', 'to', 'in', INSTALLMENT_ACCOUNTS)).map((t) => ({ date: t.date, amount: t.amount })),
        ...(await byField('cash', 'account', 'in', INSTALLMENT_ACCOUNTS)).filter((c) => c.type === 'SAVE').map((c) => ({ date: c.date, amount: c.amount })),
    ];
    const inv = [
        ...(await byField('entries', 'account', '==', 'INVESTMENT')).map((e) => ({ date: e.date, amount: e.amount, sign: e.cashType === 'SAVE' ? 1 : -1 })),
        ...(await byField('transfers', 'to', '==', 'INVESTMENT')).map((t) => ({ date: t.date, amount: t.amount })),
        ...(await byField('transfers', 'from', '==', 'INVESTMENT')).map((t) => ({ date: t.date, amount: t.amount, sign: -1 })),
        ...(await byField('cash', 'account', '==', 'INVESTMENT')).map((c) => ({ date: c.date, amount: c.amount, sign: c.type === 'SAVE' ? 1 : -1 })),
    ];
    const saved = Object.fromEntries(budgets.map((b) => [b.date.slice(0, 7), { lines: b.lines }]));
    return (predictor = new BudgetPredictor(inputsFromMonths(months, cats, { mode, installments: monthlyFromRows(inst, mode), invested: monthlyFromRows(inv, mode), budgets: saved })));
}
