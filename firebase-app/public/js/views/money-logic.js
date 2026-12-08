// Pure helpers shared by the four Money pages (entries, accounts, categories, budgets). No DOM, no Firebase.
import * as M from '../model.js';

// ---------- wording and formats (config/finance.php, PHP number_format / Carbon formats) ----------

export const HANDCASH_TYPES = { SAVE: 'Savings', WIDROWS: 'Withdraws' };
export const BUDGET_RULES = { NEEDS: '50% of income: needs', WANTS: '30% of income: wants', SAVINGS: '20% of income: savings' };
export const CATEGORY_TYPES = { INCOME: 'Income', EXPENSE: 'Expense' };

export const n0 = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
export const n2 = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Carbon 'd-M-Y': 05-Jan-2026 */
export const fmtDate = (s) => (M.isDate(s) ? `${s.slice(8, 10)}-${MON[+s.slice(5, 7) - 1]}-${s.slice(0, 4)}` : '');
/** Carbon 'j M': 5 Jan */
export const fmtDay = (s) => `${+s.slice(8, 10)} ${MON[+s.slice(5, 7) - 1]}`;
/** Carbon 'j M Y': 5 Jan 2026 */
export const fmtDayYear = (s) => `${fmtDay(s)} ${s.slice(0, 4)}`;
/** 'Sl#' text of a row: its numeric id when it has one ('e123' from the old app, '45'), else the running number. */
export const serial = (id, i) => { const m = /^e?(\d+)$/.exec(String(id)); return m ? m[1] : String(i + 1); };

/** Account keys, the ones used most in `used` first (AutocompleteSource::ranked); ties keep the config order. */
export function rankedAccounts(used = []) {
    const count = {};
    used.forEach((k) => { if (k in M.ACCOUNTS) count[k] = (count[k] || 0) + 1; });
    return Object.keys(M.ACCOUNTS).map((k, i) => [k, i]).sort((a, b) => (count[b[0]] || 0) - (count[a[0]] || 0) || a[1] - b[1]).map((x) => x[0]);
}

/** Distinct names, most frequent first, for a <datalist>. */
export function nameSuggestions(rows, max = 200) {
    const c = new Map();
    rows.forEach((r) => { const n = String(r.name || '').trim(); if (n) c.set(n, (c.get(n) || 0) + 1); });
    return [...c].sort((a, b) => b[1] - a[1]).slice(0, max).map((x) => x[0]);
}

// ---------- paging several Firestore queries as one list ----------

const newer = (a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : String(a.id) < String(b.id) ? 1 : String(a.id) > String(b.id) ? -1 : 0);

/**
 * One date-descending list from several paged queries ("streams": one per category, or cash + transfers + entries).
 * stream: { rows, more, last }  rows = what the page gave (already filtered), more = the query may have further pages,
 * last = the last raw row of the last page (the paging cursor; defaults to the last row).
 * A row is only shown when no stream that still has pages could hold a newer unseen row, so the list never has gaps.
 * Returns { rows, more, advance }: advance = the streams to read the next page of (only the ones holding the list back).
 */
export function mergeStreams(streams) {
    const all = streams.flatMap((s) => s.rows).sort(newer);
    const holding = streams.filter((s) => s.more && (s.last || s.rows.at(-1)));
    if (!holding.length) return { rows: all, more: false, advance: [] };
    const date = (s) => (s.last || s.rows.at(-1)).date;
    const mark = holding.map(date).reduce((a, b) => (a > b ? a : b));
    return { rows: all.filter((r) => r.date >= mark), more: true, advance: holding.filter((s) => date(s) === mark) };
}

/** Ids of the categories to query: the chosen ones, or [undefined] = no category filter (one query). */
export const categoryStreams = (ids) => (ids && ids.length ? ids : [undefined]);

// ---------- one month of the Budgets page (App\Services\Budgets::month) ----------

const dayDiff = (a, b) => Math.round((M.parse(b) - M.parse(a)) / 864e5);
export const ruleOf = (c) => (['NEEDS', 'WANTS', 'SAVINGS'].includes(c.rule) ? c.rule : 'OTHER');

/**
 * month {y,m}; cats categories; lines {id: amount} + source from db.budget(); plan = BudgetPredictor.predict(key);
 * expenseBy {id: taka} from db.totals(from, to).
 */
export function budgetMonth({ month, mode, today, cats, lines, source, plan, expenseBy }) {
    const [from, to] = M.monthRange(month.y, month.m, mode);
    const days = dayDiff(from, to) + 1;
    const elapsed = today < from ? 0 : Math.min(days, dayDiff(from, today) + 1);
    const planBy = new Map(plan.rows.map((r) => [String(r.category_id), r]));
    let rows = [];
    for (const c of cats) {
        if (c.type !== 'EXPENSE' || M.NOT_SPENDING.includes(String(c.id))) continue;
        const id = String(c.id), p = planBy.get(id), b = lines[id] > 0 ? Number(lines[id]) : null, a = Number(expenseBy[id] || 0);
        if (b === null && !p && a === 0) continue;
        rows.push({
            category_id: id, name: c.name, rule: ruleOf(c), budget: b, suggested: p?.budget ?? 0, forecast: p?.forecast ?? 0, lo: p?.lo ?? 0, hi: p?.hi ?? 0,
            actual: a, remaining: b === null ? null : b - a, used_percent: b ? Math.round((a / b) * 100) : null,
            // Straight-line pace, as in the Laravel app: ignores bills paid once a month, so early in the month it overstates.
            projected: elapsed > 0 && elapsed < days ? Math.round((a / elapsed) * days * 100) / 100 : a,
        });
    }
    rows = rows.map((r, i) => [r, i]).sort((x, y) => (y[0].budget ?? y[0].suggested) - (x[0].budget ?? x[0].suggested) || y[0].actual - x[0].actual || x[1] - y[1]).map((x) => x[0]);
    const sum = (k, f = (r) => r[k]) => rows.reduce((s, r) => s + f(r), 0);
    return {
        month: `${month.y}-${String(month.m).padStart(2, '0')}`, label: M.label(month), from, to, source,
        is_current: M.monthKey(today, mode) === `${month.y}-${String(month.m).padStart(2, '0')}`, is_future: from > today, days, days_elapsed: elapsed,
        income: plan.income, income_source: plan.income_source, spend_cap: plan.spend_cap, gap: plan.gap,
        total_budget: sum('budget', (r) => r.budget ?? 0), total_suggested: sum('suggested'), total_actual: sum('actual'), total_projected: sum('projected'), rows,
    };
}

/** The "AI recommendations" text of the Budgets page when no AI answers: insights and actions from the compare() report. */
export function budgetInsights(report) {
    const over = report.rows.filter((r) => r.budget > 0 && r.gap < 0);
    const savings = over.reduce((s, r) => s - r.gap, 0);
    const unusual = report.rows.filter((r) => r.unusual).length;
    const insights = [], actions = [];
    if (report.limit > 0) {
        insights.push(report.over_limit > 0 ? `Spending is ${n0(report.over_limit)} over the 70% of salary limit (${n0(report.limit)}).` : `Spending is within the 70% of salary limit (${n0(report.limit)}).`);
    }
    if (over.length) insights.push(`${over.length} categories are over budget by ${n0(savings)} in total.`);
    if (unusual) insights.push(`${unusual} categories are above their usual range.`);
    report.cuts.slice(0, 3).forEach((c) => actions.push(`Cut ${c.name} by about ${n0(c.amount)}.`));
    if (!actions.length && over.length) actions.push('Bring the overspent categories back to their budgets.');
    if (!insights.length) insights.push('Not enough budget or spending data for this month yet.');
    if (!actions.length) actions.push('Keep spending at this pace and review again next week.');
    return { insights, actions, over: over.length, savings };
}

/** { amount: n } lines with an amount above 0, for a "Saved N budget lines" message. */
export const lineCount = (lines) => Object.values(lines).filter((v) => Number(v) > 0).length;

/** 'YYYY-MM' of a typed month input, or null when it is not one. */
export const parseMonthKey = (s) => { const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(s || '')); return m ? { y: +m[1], m: +m[2] } : null; };

/** All month summary documents (memoised by db.months until a write): the keys of every month from 2000 to next year. */
export const allMonthKeys = (today = M.today()) => M.calendarMonths('2000-01-01', `${+today.slice(0, 4) + 1}-12-31`);

// ---------- Cash & Accounts (HandCashController::index figures) ----------

export const MOBILE = ['MOBILE_BKASH', 'MOBILE_ROCKET', 'MOBILE_NAGAD'];
export const BANK = ['CITY_BANK', 'CITY_BANK_ISLAMIC', 'SONALI_BANK_GULSHAN', 'SONALI_BANK_TONGI', 'DBBL', 'PBL', 'FD', 'DPS', 'ISLAMIC_DPS', 'INVESTMENT'];

/** Balance tables of the Laravel page from { ACCOUNT: taka }. total = gross cash, hands = net cash (after loans). */
export function summarize(bal) {
    const b = (k) => Number(bal[k] || 0), sum = (ks) => ks.reduce((s, k) => s + b(k), 0);
    const mobile = sum(MOBILE), bank = sum(BANK), cash = b('CASH'), peti = b('PETI'), card = b('CREDITCARD');
    const total = mobile + bank + cash + card + peti;
    return { mobile, bank, cash, peti, card, loan: b('LOAN'), myLoan: b('MYLOAN'), dpsLoan: b('DPSLOAN'), total, hands: total + b('DPSLOAN') + b('MYLOAN') + b('LOAN') };
}

/** Cash rows, transfers (two rows each: money out, money in) and account-linked entries as one list of { id, kind, date, name, type, account, amount }. */
export function ledgerRows({ cash = [], transfers = [], entries = [] }) {
    const out = [];
    cash.forEach((r) => out.push({ id: r.id, kind: 'cash', date: r.date, name: r.name, type: r.type, account: r.account, amount: r.amount, src: r }));
    transfers.forEach((r) => {
        out.push({ id: `${r.id}:out`, kind: 'transfer', date: r.date, name: r.name, type: 'WIDROWS', account: r.from, amount: r.amount, src: r });
        out.push({ id: `${r.id}:in`, kind: 'transfer', date: r.date, name: r.name, type: 'SAVE', account: r.to, amount: r.amount, src: r });
    });
    entries.filter((r) => r.account).forEach((r) => out.push({ id: r.id, kind: 'entry', date: r.date, name: r.name, type: r.cashType, account: r.account, amount: r.amount, src: r }));
    return out.sort(newer);
}

/** Types / rules (accounts) / name filter of the transaction table; empty lists mean all. */
export function filterLedger(rows, { types = [], rules = [], name = '' } = {}) {
    const s = String(name).trim().toLowerCase();
    return rows.filter((r) => (!types.length || types.includes(r.type)) && (!rules.length || rules.includes(r.account)) && (!s || String(r.name).toLowerCase().includes(s)));
}
