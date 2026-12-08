// Firestore reads the report pages need beyond the month summaries (db.monthDocs / categories / budget). Every function caches for the session.
// COST (documents read, once per session): investRows ~ rows of the INVESTMENT account (a few hundred); handCashRows ~ entries with an account
// + all transfers + all cash rows (about 2,200 for this account); entryRows = every entry (about 2,400). Pages say so before using them.
import { col, all, getDocs, query, where, rows } from '../data/store.js';
import { loadRows } from '../data/ledger.js';
import * as M from '../model.js';

const by = async (name, field, op, value) => rows(await getDocs(query(col(name), where(field, op, value))));
const memo = {};
const once = (k, fn) => (memo[k] ??= fn());
export const forgetReportData = () => { for (const k of Object.keys(memo)) delete memo[k]; };

/** Signed movements of the INVESTMENT account: [{ date, amount }] (SAVE / transfer in +, WIDROWS / transfer out -), as HandCash rules = INVESTMENT. */
export const investRows = () => once('invest', async () => [
    ...(await by('entries', 'account', '==', 'INVESTMENT')).map((e) => ({ date: e.date, amount: e.cashType === 'SAVE' ? e.amount : -e.amount })),
    ...(await by('transfers', 'to', '==', 'INVESTMENT')).map((t) => ({ date: t.date, amount: t.amount })),
    ...(await by('transfers', 'from', '==', 'INVESTMENT')).map((t) => ({ date: t.date, amount: -t.amount })),
    ...(await by('cash', 'account', '==', 'INVESTMENT')).map((c) => ({ date: c.date, amount: c.type === 'SAVE' ? c.amount : -c.amount })),
]);

/** Every hand-cash movement: [{ date, account, sign, amount }]. */
export const handCashRows = () => once('hand', async () => {
    const entries = await by('entries', 'account', 'in', Object.keys(M.ACCOUNTS));
    return [
        ...entries.map((e) => ({ date: e.date, account: e.account, sign: e.cashType === 'SAVE' ? 1 : -1, amount: e.amount })),
        ...(await all('transfers')).flatMap((t) => [{ date: t.date, account: t.from, sign: -1, amount: t.amount }, { date: t.date, account: t.to, sign: 1, amount: t.amount }]),
        ...(await all('cash')).map((c) => ({ date: c.date, account: c.account, sign: c.type === 'SAVE' ? 1 : -1, amount: c.amount })),
    ];
});

/** Every entry row (type, categoryId, date, amount): the multi-year averages need per-entry counts. */
export const entryRows = () => once('entries', () => loadRows('entries', '2000-01-01', '2999-12-31'));
