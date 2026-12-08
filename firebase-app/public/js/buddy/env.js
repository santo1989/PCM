// Wires tools.js to the app's data modules (reads only). Built once per panel; refresh() before each question re-reads cheap, memoised data.
import * as M from '../model.js';
import * as Ledger from '../data/ledger.js';
import * as Stocks from '../data/stocks.js';
import * as Recurring from '../data/recurring.js';
import * as Ventures from '../data/ventures.js';
import { search } from './help.js';

export async function makeEnv(db) {
    const env = {
        mode: 'calendar', today: M.today(), cats: [],
        totals: (f, t) => db.totals(f, t), balances: () => db.balances(), budget: (m) => db.budget(m),
        predictor: () => Ledger.budgetPredictor(), portfolio: () => Stocks.portfolio(), recurring: () => Recurring.rules(), invoices: () => Ventures.invoices(),
        // shortcut: at most the newest 300 matching entries are read for a list / search; ask for a narrower period to see further back
        entries: ({ from, to, categoryId }) => db.list('entry', { from, to, categoryId, limit: 300 }),
        help: async (q) => search(q),
        async refresh() { env.mode = (await db.settings()).periodMode; env.today = M.today(); env.cats = (await db.categories()).map((c) => ({ id: String(c.id), name: c.name, type: c.type, rule: c.rule })); return env; },
    };
    return env.refresh();
}

/** Lines shown when the panel opens (Buddy::opening): over-budget categories, bills to send, unpaid invoices. */
export async function brief(db, env) {
    const out = [], month = M.monthOf(env.today, env.mode), [from, to] = M.monthRange(month.y, month.m, env.mode);
    const [b, t] = await Promise.all([db.budget(month), db.totals(from, to)]);
    const over = env.cats.filter((c) => b.lines[c.id] > 0 && (t.expenseBy[c.id] || 0) >= b.lines[c.id]).slice(0, 3).map((c) => c.name);
    if (over.length) out.push(`Over budget: ${over.join(', ')}.`);
    const r = await Ventures.reminders(env.today);
    if (r.send.length) out.push(`${r.send.length} bill(s) to send.`);
    if (r.unpaid.length) out.push(`${r.unpaid.length} unpaid invoice(s).`);
    return out;
}
