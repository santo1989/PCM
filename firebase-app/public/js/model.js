// Pure logic shared by every screen and by the importer. No Firebase here, so it runs under `node --test`.
//
// Firestore layout (everything under users/{uid}/):
//   categories/{id}  { name, type: INCOME|EXPENSE, rule: NEEDS|WANTS|SAVINGS|0, monthlyBudget|null }
//   entries/{id}     { date 'YYYY-MM-DD', name, categoryId, type, rule, amount, account|null, cashType: SAVE|WIDROWS|null, client|null }
//   transfers/{id}   { date, name, from, to, amount }        money moved between own accounts
//   cash/{id}        { date, name, account, type: SAVE|WIDROWS, amount }   other account movements
//   budgets/{date}   { date: 1st of the label month, lines: { categoryId: amount } }
//   months/{YYYY-MM} calendar month summary, in poisha (integers, no float drift):
//                    { e: { DD: { categoryId: n } }, i: { DD: { categoryId: n } }, a: { ACCOUNT: n } }
//   settings/main    { periodMode: 'calendar'|'official' }
// Every write of an entry, transfer or cash row changes its month summary in the same batch.

export const START_DAY = 26;
export const SAVE = 'SAVE';
export const WIDROWS = 'WIDROWS';
export const ACCOUNTS = {
    PETI: 'Peti Cash', CASH: 'Cash', CITY_BANK: 'City Bank', CITY_BANK_ISLAMIC: 'City Bank Islamic', SONALI_BANK_GULSHAN: 'Sonali Bank Gulshan',
    SONALI_BANK_TONGI: 'Sonali Bank Tongi', DBBL: 'Dutch Bangla Bank', PBL: 'Prime Bank Ltd', FD: 'FD', DPS: 'DPS', ISLAMIC_DPS: 'Islamic DPS',
    MYLOAN: 'MyLoan', DPSLOAN: 'DPS Loan', LOAN: 'Loan To Other', CREDITCARD: 'Credit Card', MOBILE_BKASH: 'Bkash', MOBILE_ROCKET: 'Rocket',
    MOBILE_NAGAD: 'Nagad', INVESTMENT: 'Investment',
};
export const LIQUID = ['PETI', 'CASH', 'CITY_BANK', 'CITY_BANK_ISLAMIC', 'MOBILE_BKASH', 'MOBILE_ROCKET', 'MOBILE_NAGAD', 'SONALI_BANK_GULSHAN', 'SONALI_BANK_TONGI', 'DBBL', 'PBL'];
/** Valuation rows, not spending (stock unrealized loss): left out of budgets, as in the PHP app. */
export const NOT_SPENDING = ['34'];

export const poisha = (taka) => Math.round(Number(taka) * 100);
export const taka = (p) => Math.round(p) / 100;

// ---------- dates and the month method (same rules as App\Support\Period) ----------

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(parse(s)) === s;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const today = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };

/** Label month of a date: { y, m }. Official: the 26th and later belong to the next month. */
export function monthOf(date, mode) {
    let [y, m, d] = date.split('-').map(Number);
    if (mode === 'official' && d >= START_DAY) { m++; if (m > 12) { m = 1; y++; } }
    return { y, m };
}

export const monthKey = (date, mode) => { const { y, m } = monthOf(date, mode); return `${y}-${pad(m)}`; };

/** [from, to] of label month m of year y. */
export function monthRange(y, m, mode) {
    if (mode !== 'official') return [`${y}-${pad(m)}-01`, `${y}-${pad(m)}-${pad(lastDay(y, m))}`];
    const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
    return [`${py}-${pad(pm)}-${START_DAY}`, `${y}-${pad(m)}-${START_DAY - 1}`];
}

export const currentMonth = (mode, date = today()) => { const { y, m } = monthOf(date, mode); return monthRange(y, m, mode); };
export const shiftMonth = ({ y, m }, n) => { const t = y * 12 + (m - 1) + n; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; };
export const label = ({ y, m }) => new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Calendar months 'YYYY-MM' that a date range touches (the summary documents to read). */
export function calendarMonths(from, to) {
    const out = [];
    let { y, m } = { y: +from.slice(0, 4), m: +from.slice(5, 7) };
    const end = to.slice(0, 7);
    while (`${y}-${pad(m)}` <= end) { out.push(`${y}-${pad(m)}`); ({ y, m } = shiftMonth({ y, m }, 1)); }
    return out;
}

// ---------- validation (also enforced by firestore.rules) ----------

const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const amount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e11;

/** Returns an error message, or null when the row may be saved. kind: entry|transfer|cash */
export function invalid(kind, r) {
    if (!r || !isDate(r.date)) return 'Enter a valid date.';
    if (!text(r.name, 191)) return 'Enter a name.';
    if (!amount(r.amount)) return 'Enter an amount of 0 or more.';
    if (kind === 'entry') {
        if (!['INCOME', 'EXPENSE'].includes(r.type)) return 'Choose income or expense.';
        if (!text(String(r.categoryId ?? ''), 40)) return 'Choose a category.';
        if (r.account != null && !(r.account in ACCOUNTS)) return 'Unknown account.';
        if ((r.account == null) !== (r.cashType == null) || (r.cashType != null && ![SAVE, WIDROWS].includes(r.cashType))) return 'Choose the account and direction together.';
    } else if (kind === 'transfer') {
        if (!(r.from in ACCOUNTS) || !(r.to in ACCOUNTS) || r.from === r.to) return 'Choose two different accounts.';
    } else if (kind === 'cash') {
        if (!(r.account in ACCOUNTS) || ![SAVE, WIDROWS].includes(r.type)) return 'Choose an account and direction.';
    } else return 'Unknown kind.';
    return null;
}

// ---------- month summaries ----------

/**
 * What one row adds to the month summaries, times sign (+1 add, -1 remove).
 * @returns {Object<string, Object<string, number>>} { 'YYYY-MM': { 'e.07.12': poisha, 'a.CITY_BANK': poisha } }
 */
export function delta(kind, r, sign = 1) {
    const ym = r.date.slice(0, 7), dd = r.date.slice(8, 10), p = sign * poisha(r.amount);
    const out = {};
    const add = (path, v) => { if (v) out[path] = (out[path] || 0) + v; };
    if (kind === 'entry') {
        add(`${r.type === 'INCOME' ? 'i' : 'e'}.${dd}.${r.categoryId}`, p);
        if (r.account) add(`a.${r.account}`, r.cashType === SAVE ? p : -p);
    } else if (kind === 'transfer') {
        add(`a.${r.from}`, -p);
        add(`a.${r.to}`, p);
    } else if (kind === 'cash') {
        add(`a.${r.account}`, r.type === SAVE ? p : -p);
    }
    return Object.keys(out).length ? { [ym]: out } : {};
}

/** Several deltas into one; zero changes dropped. */
export function merge(...deltas) {
    const out = {};
    for (const d of deltas) for (const [ym, paths] of Object.entries(d)) for (const [k, v] of Object.entries(paths)) {
        out[ym] ??= {};
        out[ym][k] = (out[ym][k] || 0) + v;
    }
    for (const ym of Object.keys(out)) {
        for (const k of Object.keys(out[ym])) if (!out[ym][k]) delete out[ym][k];
        if (!Object.keys(out[ym]).length) delete out[ym];
    }
    return out;
}

/** Change of an edit: remove the old row, add the new one. */
export const change = (kind, before, after) => merge(before ? delta(kind, before, -1) : {}, after ? delta(kind, after, 1) : {});

/** 'e.07.12' paths -> nested object, for a merge write. wrap turns each number into a Firestore increment. */
export function nest(paths, wrap = (v) => v) {
    const out = {};
    for (const [path, v] of Object.entries(paths)) {
        const keys = path.split('.');
        let o = out;
        keys.slice(0, -1).forEach((k) => { o = o[k] ??= {}; });
        o[keys.at(-1)] = wrap(v);
    }
    return out;
}

/** Whole summaries from scratch (importer, and a repair check). rows: { entries:[], transfers:[], cash:[] } */
export function build(rows) {
    const d = merge(...rows.entries.map((r) => delta('entry', r)), ...rows.transfers.map((r) => delta('transfer', r)), ...rows.cash.map((r) => delta('cash', r)));
    return Object.fromEntries(Object.entries(d).map(([ym, paths]) => [ym, nest(paths)]));
}

/**
 * Totals of a date range from month summaries. months: { 'YYYY-MM': summaryDoc }.
 * Returns taka: { income, expense, incomeBy: {cat: n}, expenseBy: {cat: n}, byDay: {date: {income, expense}} }
 * Spending leaves NOT_SPENDING out, as the reports do.
 */
export function totals(months, from, to) {
    const r = { income: 0, expense: 0, incomeBy: {}, expenseBy: {}, byDay: {} };
    for (const [ym, doc] of Object.entries(months)) {
        for (const [key, field, by] of [['i', 'income', 'incomeBy'], ['e', 'expense', 'expenseBy']]) {
            for (const [dd, cats] of Object.entries(doc?.[key] || {})) {
                const date = `${ym}-${dd}`;
                if (date < from || date > to) continue;
                for (const [cat, p] of Object.entries(cats)) {
                    if (key === 'e' && NOT_SPENDING.includes(cat)) continue;
                    r[field] += p;
                    r[by][cat] = (r[by][cat] || 0) + p;
                    r.byDay[date] ??= { income: 0, expense: 0 };
                    r.byDay[date][field] += p;
                }
            }
        }
    }
    const t = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, taka(v)]));
    return { income: taka(r.income), expense: taka(r.expense), incomeBy: t(r.incomeBy), expenseBy: t(r.expenseBy),
        byDay: Object.fromEntries(Object.entries(r.byDay).map(([d, v]) => [d, { income: taka(v.income), expense: taka(v.expense) }])) };
}

/** Account balances from all month summaries (every month, from the first). */
export function balances(months) {
    const out = {};
    for (const doc of Object.values(months)) for (const [acc, p] of Object.entries(doc?.a || {})) out[acc] = (out[acc] || 0) + p;
    return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, taka(v)]));
}

/** The budget of a label month: saved for that month, else the standing category budgets. */
export function budgetFor(saved, categories) {
    if (saved && Object.keys(saved.lines || {}).length) return { lines: saved.lines, source: 'saved' };
    const lines = {};
    for (const c of categories) if (c.type === 'EXPENSE' && c.monthlyBudget > 0 && !NOT_SPENDING.includes(String(c.id))) lines[c.id] = c.monthlyBudget;
    return { lines, source: Object.keys(lines).length ? 'standing' : 'none' };
}

/** Taka for display. */
export const tk = (v) => 'Tk ' + Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
