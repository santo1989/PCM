// Port of app/Services/Buddy/Tools.php. Read-only. Pure: every lookup goes through `env` (built by env.js from db.js / data modules).
// Each tool returns { summary, facts, table, link, tool }. facts = the only part the AI sees: totals, never entry / client / person names.
//   env = { mode, today, cats:[{id,name,type,rule}], totals(from,to), balances(), budget(month)->{lines,source}, predictor()->BudgetPredictor,
//           portfolio(), recurring(), invoices(), entries({from,to,categoryId,search}), help(query) -> {pages,code}, tokens? }
import * as M from '../model.js';
import { addDays, addMonths } from '../engine/ventures.js';

const DEBT = ['LOAN', 'DPSLOAN', 'CREDITCARD', 'MYLOAN'];
export const ALL = {
    spending: 'Spending total and per category for a period.',
    income: 'Income total and per category for a period.',
    transactions: 'List or search single entries (shown to the owner on screen; you get count and total only). search = words in the entry name.',
    balances: 'Balance of every cash, bank, savings and loan account.',
    budget: 'Budget against actual for the month of "from".',
    suggest_budget: 'Suggested budget per category for the month of "from" (default next month).',
    compare: 'Spending and income of the period against the period before it, per category.',
    forecast: 'Forecast of spending and income for next month.',
    stocks: 'DSE stock portfolio: holdings, profit/loss, cash, dividends.',
    bills: 'Upcoming recurring payments and unpaid invoices in the next 30 days.',
    afford: 'Whether a purchase of "amount" is affordable now.',
    plan: 'Monthly plan: income, budget, cuts, and a savings goal of "amount" in "months".',
    habits: 'Spending behaviour over the last 90 days: weekday, part of month, growing categories.',
    app_help: 'Search this program: pages and the help map of the app. search = what to look for.',
};

export const tk = (v) => { const d = Math.abs(v) < 1000 && Math.round(v) !== v ? 2 : 0; return `Tk ${Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })}`; };
const r2 = (v) => Math.round(v * 100) / 100;
const sum = (a) => a.reduce((s, v) => s + v, 0);
const num = (v) => Math.round(Number(v)).toLocaleString('en-US');
const sortDesc = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]);

export async function run(tool, a, env) {
    if (!(tool in ALL)) throw new Error('Unknown tool');
    return { table: null, link: null, ...(await IMPL[tool](a, env)), tool };
}

function range(a, env) {
    if (a.from && a.to) return [a.from, a.to, a.label || `${a.from} to ${a.to}`];
    const [s, e] = M.currentMonth(env.mode, env.today);
    return [s, e, M.label(M.monthOf(env.today, env.mode))];
}
/** Label month {y,m} of a range, by its middle (holds for calendar and 26th-25th months). */
function labelMonth(a, env, dflt = 0) {
    const now = M.monthOf(env.today, env.mode);
    if (!a.from) return M.shiftMonth(now, dflt);
    const days = Math.round((M.parse(a.to || a.from) - M.parse(a.from)) / 864e5);
    return M.monthOf(addDays(a.from, Math.min(14, Math.floor(days / 2))), env.mode);
}
const ymOf = ({ y, m }) => `${y}-${String(m).padStart(2, '0')}`;
const catName = (env, id) => env.cats.find((c) => String(c.id) === String(id))?.name ?? 'Uncategorised';

async function byCategory(env, type, from, to, category = null) {
    const t = await env.totals(from, to < env.today ? to : env.today);
    const by = type === 'EXPENSE' ? t.expenseBy : t.incomeBy;
    return Object.fromEntries(sortDesc(Object.fromEntries(Object.entries(by).filter(([id]) => !category || id === String(category)).map(([id, v]) => [catName(env, id), r2(v)]))));
}

async function totals(type, verb, a, env) {
    const [from, to, label] = range(a, env), rows = await byCategory(env, type, from, to, a.category_id), total = r2(sum(Object.values(rows)));
    const top = Object.entries(rows).slice(0, 3), on = a.category_id ? ` on ${catName(env, a.category_id)}` : '';
    return {
        summary: `You ${verb} ${tk(total)}${on} in ${label} (${from} to ${to}).${Object.keys(rows).length > 1 ? ` Most: ${top.map(([n, v]) => `${n} ${tk(v)}`).join(', ')}.` : ''}`,
        facts: { period: [from, to], total, per_category: Object.fromEntries(Object.entries(rows).slice(0, 15)) },
        table: Object.keys(rows).length > 1 ? [['Category', 'Amount', 'Share'], Object.entries(rows).map(([n, v]) => [n, tk(v), total > 0 ? `${Math.round((v / total) * 100)}%` : ''])] : null,
        link: ['Income & Expenses', '#/entries'],
    };
}

const IMPL = {
    spending: (a, env) => totals('EXPENSE', 'spent', a, env),
    income: (a, env) => totals('INCOME', 'earned', a, env),

    async transactions(a, env) {
        const all = !a.from && a.search;
        const [from, to, label] = range(all ? { from: '2000-01-01', to: env.today, label: 'all time' } : a, env);
        const search = String(a.search || '').trim().slice(0, 60).toLowerCase();
        let rows = (await env.entries({ from, to: to < env.today ? to : env.today, categoryId: a.category_id })).filter((e) => !M.NOT_SPENDING.includes(String(e.categoryId)));
        if (search) rows = rows.filter((e) => String(e.name).toLowerCase().includes(search));
        const out = r2(sum(rows.filter((e) => e.type === 'EXPENSE').map((e) => e.amount))), inn = r2(sum(rows.filter((e) => e.type === 'INCOME').map((e) => e.amount)));
        return {
            summary: `${rows.length} entries in ${label}: ${tk(out)} spent, ${tk(inn)} received.${rows.length > 15 ? ' The newest 15 are shown.' : ''}`,
            facts: { period: [from, to], entries: rows.length, spent: out, received: inn },
            table: rows.length ? [['Date', 'Entry', 'Category', 'Amount'], rows.slice(0, 15).map((e) => [e.date, e.name, catName(env, e.categoryId), `${e.type === 'INCOME' ? '+' : '−'}${Number(e.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`])] : null,
            link: ['Open the list', search ? `#/entries?q=${encodeURIComponent(search)}` : '#/entries'],
        };
    },

    async balances(a, env) {
        const all = await env.balances(), liquid = r2(sum(M.LIQUID.map((k) => all[k] || 0)));
        const rows = Object.fromEntries(sortDesc(Object.fromEntries(Object.entries(all).filter(([, v]) => Math.abs(v) >= 0.01).map(([k, v]) => [M.ACCOUNTS[k] ?? k, v]))));
        return { summary: `You have ${tk(liquid)} in everyday cash and bank accounts.`, facts: { everyday_total: liquid, accounts: rows },
            table: [['Account', 'Balance'], Object.entries(rows).map(([n, v]) => [n, tk(v)])], link: ['Cash & Accounts', '#/accounts'] };
    },

    async budget(a, env) {
        const month = labelMonth(a, env), [from, to] = M.monthRange(month.y, month.m, env.mode);
        const [b, t] = await Promise.all([env.budget(month), env.totals(from, to < env.today ? to : env.today)]);
        const rows = env.cats.filter((c) => c.type === 'EXPENSE' && !M.NOT_SPENDING.includes(String(c.id))).map((c) => {
            const budget = b.lines[c.id] ?? null, actual = r2(t.expenseBy[c.id] || 0);
            return { name: c.name, budget, actual, used_percent: budget > 0 ? Math.round((actual / budget) * 100) : null };
        }).filter((r) => r.budget !== null || r.actual > 0);
        const tb = r2(sum(rows.map((r) => r.budget || 0))), ta = r2(sum(rows.map((r) => r.actual))), left = r2(tb - ta);
        const over = rows.filter((r) => r.budget !== null && r.actual > r.budget), label = M.label(month);
        const days = Math.round((M.parse(to) - M.parse(from)) / 864e5) + 1, elapsed = Math.max(0, Math.min(days, Math.round((M.parse(env.today) - M.parse(from)) / 864e5) + 1));
        return {
            summary: `${label}: ${tk(ta)} spent of a ${tk(tb)} budget, ${left >= 0 ? `${tk(left)} left` : `${tk(-left)} over`}.${over.length ? ` Over budget: ${over.slice(0, 5).map((r) => `${r.name} by ${tk(r.actual - r.budget)}`).join(', ')}.` : ' No category is over.'}`,
            facts: { month: label, source: b.source, budget: tb, spent: ta, left, days_elapsed: elapsed, days, categories: rows.map((r) => ({ ...r, spent: r.actual, over_by: Math.max(0, r2(r.actual - (r.budget ?? r.actual))) })) },
            table: [['Category', 'Budget', 'Spent', 'Used'], rows.map((r) => [r.name, r.budget === null ? '–' : tk(r.budget), tk(r.actual), r.used_percent === null ? '–' : `${r.used_percent}%`])],
            link: ['Budgets', '#/budgets'],
        };
    },

    async suggest_budget(a, env) {
        const month = labelMonth(a, env, 1), p = (await env.predictor()).predict(ymOf(month)), label = M.label(month);
        const rows = p.rows.filter((r) => r.budget > 0);
        return {
            summary: `Suggested budget for ${label}: ${tk(p.total_budget)}, with a spending limit of ${tk(p.spend_cap)} (70% of salary less installments).`,
            facts: { month: label, suggested_total: p.total_budget, limit: p.spend_cap, expected_income: p.income, categories: rows.map((r) => ({ name: r.name, suggested: r.budget, likely_range: [r.lo, r.hi], rule: r.rule })) },
            table: [['Category', 'Suggested', 'Likely range'], rows.map((r) => [r.name, tk(r.budget), `${num(r.lo)}–${num(r.hi)}`])], link: ['Edit budgets', '#/budgets'],
        };
    },

    async compare(a, env) {
        const [from, to] = range(a, env), end = to < env.today ? to : env.today;
        const days = Math.round((M.parse(end) - M.parse(from)) / 864e5);
        const months = Math.max(1, Math.round((Math.round((M.parse(to) - M.parse(from)) / 864e5) + 1) / 30.44));
        const start = M.currentMonth(env.mode, from)[0] === from;
        const prev = start ? addMonths(from, -months) : addDays(from, -(days + 1));
        const dayBefore = addDays(from, -1), pt = addDays(prev, days), prevTo = pt < dayBefore ? pt : dayBefore;
        const [now, before] = [await byCategory(env, 'EXPENSE', from, end), await byCategory(env, 'EXPENSE', prev, prevTo)];
        const [inNow, inBefore] = [sum(Object.values(await byCategory(env, 'INCOME', from, end))), sum(Object.values(await byCategory(env, 'INCOME', prev, prevTo)))];
        const diff = Object.fromEntries([...new Set([...Object.keys(now), ...Object.keys(before)])].map((n) => [n, r2((now[n] || 0) - (before[n] || 0))]).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])));
        const [sn, sb] = [sum(Object.values(now)), sum(Object.values(before))], total = r2(sn - sb), pct = sb > 0 ? Math.round((100 * total) / sb) : null;
        return {
            summary: `Spending ${from} to ${end}: ${tk(sn)}, ${tk(Math.abs(total))}${total >= 0 ? ' more' : ' less'}${pct !== null ? ` (${Math.abs(pct)}%)` : ''} than ${prev} to ${prevTo} (${tk(sb)}).`,
            facts: { period: [from, end], before: [prev, prevTo], spent: r2(sn), spent_before: r2(sb), change: total, change_percent: pct, income: r2(inNow), income_before: r2(inBefore), change_per_category: Object.fromEntries(Object.entries(diff).slice(0, 12)) },
            table: [['Category', 'Now', 'Before', 'Change'], Object.entries(diff).map(([n, d]) => [n, tk(now[n] || 0), tk(before[n] || 0), `${d > 0 ? '+' : d < 0 ? '−' : ''}${num(Math.abs(d))}`])], link: ['Monthly Report', '#/monthly-report'],
        };
    },

    async forecast(a, env) {
        const next = M.shiftMonth(M.monthOf(env.today, env.mode), 1), x = (await env.predictor()).analytics(ymOf(next));
        const keys = ['label', 'income', 'income_source', 'spend_forecast', 'spend_lo', 'spend_hi', 'spend_cap', 'overspend_risk', 'trend_per_month', 'savings_rate', 'runway_months', 'accuracy'];
        return { summary: `${x.label}: about ${tk(x.spend_forecast)} of spending (likely ${num(x.spend_lo)}–${num(x.spend_hi)}) against ${tk(x.income)} salary.${x.overspend_risk !== null ? ` Chance of passing the spending limit: ${x.overspend_risk}%.` : ''}`,
            facts: Object.fromEntries(keys.map((k) => [k, x[k]])), link: ['Predictive Budget', '#/predictive-budget'] };
    },

    async stocks(a, env) {
        const p = await env.portfolio(), t = p.totals;
        const keys = ['equity', 'capital', 'gain', 'value', 'cost', 'cash_balance', 'unrealized', 'realized', 'dividends_received', 'dividends_receivable'];
        return {
            summary: `Portfolio equity ${tk(t.equity)}: shares ${tk(t.value)}, cash ${tk(t.cash_balance)}. Unrealized ${tk(t.unrealized)}, realized ${tk(t.realized)}. Dividends receivable ${tk(t.dividends_receivable)}.`,
            facts: { totals: Object.fromEntries(keys.map((k) => [k, r2(t[k])])), holdings: p.holdings.map((h) => ({ symbol: h.symbol, qty: h.qty, avg_cost: r2(h.avg_cost), price: h.price, unrealized: h.unrealized == null ? null : Math.round(h.unrealized), unrealized_percent: h.unrealized_pct == null ? null : r2(h.unrealized_pct * 100) })), rule: 'Report only. Do not recommend buying or selling any share.' },
            table: [['Share', 'Qty', 'Avg cost', 'Price', 'P/L'], p.holdings.map((h) => [h.symbol, num(h.qty), r2(h.avg_cost).toFixed(2), h.price == null ? '–' : Number(h.price).toFixed(2), h.unrealized == null ? '–' : num(h.unrealized)])], link: ['Stock Portfolio', '#/stocks'],
        };
    },

    async bills(a, env) {
        const until = addDays(env.today, 30), rows = [];
        for (const r of await env.recurring()) if (r.isActive && r.nextRunOn && r.nextRunOn <= until) rows.push([r.nextRunOn, r.name, 'Recurring', r.amount, r.kind === 'income' ? 'income' : 'transfer']);
        rows.sort((x, y) => (x[0] < y[0] ? -1 : 1));
        const owed = (await env.invoices()).filter((i) => i.due > 0), owedSum = r2(sum(owed.map((i) => i.due)));
        const table = rows.map((r) => [r[0], r[1], r[2], tk(r[3])]);
        for (const i of owed) table.push([i.invoice.dueDate ?? '–', `${i.invoice.client} ${i.invoice.number}`, 'Owed to you', tk(i.due)]);
        return {
            summary: `${rows.length} scheduled items in the next 30 days. ${owed.length} unpaid invoices owe you ${tk(owedSum)}.`,
            facts: { until, scheduled_items: rows.length, unpaid_invoices: owed.length, owed_to_you: owedSum },
            table: table.length ? [['Date', 'What', 'Type', 'Amount'], table] : null, link: ['Recurring', '#/recurring'],
        };
    },

    async afford(a, env) { const x = await position(env), amount = Number(a.amount || 0);
        if (amount <= 0) return { summary: `Tell me the price and I will check, e.g. "can I afford 20,000". Free now: ${tk(x.free_now)}.`, facts: x };
        const after = r2(x.free_now - amount);
        const verdict = after < 0 ? `No: it is ${tk(-after)} more than you can spare now` : after < x.average_spend ? `Possible, but it leaves less than one month of usual spending (${tk(after)})` : `Yes: ${tk(after)} stays, more than one month of usual spending`;
        const wait = after < 0 && x.average_left_per_month > 0 ? Math.ceil(-after / x.average_left_per_month) : null;
        return { summary: `${verdict}. You have ${tk(x.liquid)}, with about ${tk(x.still_to_spend_this_month)} of usual spending still to come this month.${wait ? ` At your usual pace you could afford it in about ${wait} month${wait > 1 ? 's' : ''}.` : ''}`,
            facts: { ...x, price: amount, left_after: after, months_to_wait: wait, verdict }, link: ['Cash & Accounts', '#/accounts'] };
    },

    async plan(a, env) {
        const x = await position(env), pr = await env.predictor(), now = M.monthOf(env.today, env.mode), next = pr.predict(ymOf(M.shiftMonth(now, 1))), report = pr.compare(ymOf(now));
        const wants = next.rows.filter((r) => r.rule === 'WANTS' && r.budget > 0).sort((p, q) => q.budget - p.budget), cuts = report.cuts.map((c) => ({ name: c.name, amount: c.amount }));
        const nl = M.label(M.shiftMonth(now, 1)), steps = [`Keep ${nl} spending under ${tk(next.total_budget)}.`];
        let goal = null;
        if (a.amount) {
            const months = Math.max(1, Number(a.months || 12)), need = r2(a.amount / months), gap = r2(Math.max(0, need - Math.max(0, x.average_left_per_month)));
            goal = { target: a.amount, months, needed_per_month: need, usually_left_per_month: x.average_left_per_month, extra_cut_needed_per_month: gap };
            steps.push(`To save ${tk(a.amount)} in ${months} months put aside ${tk(need)} a month; usually ${tk(x.average_left_per_month)} is left${gap > 0 ? `, so find ${tk(gap)} more.` : ', so it is within reach.'}`);
        }
        if (cuts.length) steps.push(`Cut first: ${cuts.slice(0, 3).map((c) => `${c.name} ${tk(c.amount)}`).join(', ')}.`);
        else if (wants.length) steps.push(`Easiest to trim: ${wants.slice(0, 3).map((r) => `${r.name} (suggested ${tk(r.budget)})`).join(', ')}.`);
        return { summary: `Usual month: ${tk(x.average_income)} in, ${tk(x.average_spend)} out (last 3 finished months). ${steps.join(' ')}`,
            facts: { usual: x, next_month: { label: nl, suggested_budget: next.total_budget, limit: next.spend_cap, expected_income: next.income }, goal, cuts, wants: wants.slice(0, 6).map((r) => ({ name: r.name, suggested: r.budget })) },
            table: [['Step', ''], steps.map((s, i) => [i + 1, s])], link: ['Budgets', '#/budgets'] };
    },

    async habits(a, env) {
        const to = env.today, from = addDays(to, -89), t = await env.totals(from, to);
        const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], week = Object.fromEntries(['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((d) => [d, [0, 0]]));
        let first = 0;
        for (let d = from; d <= to; d = addDays(d, 1)) {
            const v = t.byDay[d]?.expense || 0, w = week[names[M.parse(d).getUTCDay()]];
            w[0] += v; w[1]++;
            if (Math.round((M.parse(d) - M.parse(M.currentMonth(env.mode, d)[0])) / 864e5) < 10) first += v;
        }
        const avg = Object.fromEntries(Object.entries(week).map(([k, w]) => [k, r2(w[0] / Math.max(1, w[1]))]).sort((x, y) => y[1] - x[1]));
        const total = sum(Object.values(t.byDay).map((d) => d.expense)), share = total > 0 ? Math.round((first / total) * 100) : 0, quiet = 90 - Object.values(t.byDay).filter((d) => d.expense > 0).length;
        const [nw, od] = [await byCategory(env, 'EXPENSE', addDays(to, -44), to), await byCategory(env, 'EXPENSE', from, addDays(to, -45))];
        const grow = Object.fromEntries(Object.entries(nw).map(([n, v]) => [n, r2(v - (od[n] || 0))]).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]));
        const keys = Object.keys(avg), gk = Object.keys(grow);
        return { summary: `Last 90 days: you spend most on ${keys[0]}s (${tk(avg[keys[0]])} on average) and least on ${keys.at(-1)}s. ${share}% goes in the first 10 days of the month. ${quiet} days had no spending.${gk.length ? ` Growing most: ${gk[0]} (+${tk(grow[gk[0]])} against the 45 days before).` : ''}`,
            facts: { days: 90, average_per_weekday: avg, first_10_days_percent: share, days_without_spending: quiet, growing_categories: Object.fromEntries(Object.entries(grow).slice(0, 5)) },
            table: [['Weekday', 'Average spend'], Object.entries(avg).map(([n, v]) => [n, tk(v)])], link: ['Cost Optimisation', '#/cost-optimisation'] };
    },

    async app_help(a, env) {
        const q = String(a.search || a.question || ''), { pages, code } = await env.help(q);
        return { summary: `${pages.length ? `Page: ${pages.slice(0, 3).map((p) => p.label).join(', ')}. ` : ''}${code.length ? `In the app: ${code.slice(0, 3).map((c) => c.title).join('; ')}.` : pages.length ? '' : 'I found nothing about that in the app.'}`,
            facts: { pages: pages.slice(0, 3).map((p) => p.label), help: code.map((c) => ({ name: c.title, text: c.text })) },
            table: code.length ? [['Where', 'What'], code.map((c) => [c.where, c.title])] : null, link: pages.length ? [pages[0].label, pages[0].href] : null };
    },
};

/** Figures shared by afford and plan. */
async function position(env) {
    const bal = await env.balances(), liquid = r2(sum(M.LIQUID.map((k) => bal[k] || 0))), debt = r2(sum(DEBT.map((k) => bal[k] || 0)));
    const now = M.monthOf(env.today, env.mode), [from] = M.monthRange(...Object.values(M.shiftMonth(now, -3)), env.mode), [, to] = M.monthRange(...Object.values(M.shiftMonth(now, -1)), env.mode);
    const [cur, past] = [M.monthRange(now.y, now.m, env.mode), await env.totals(from, to)];
    const spentNow = (await env.totals(cur[0], env.today)).expense, budget = Object.values((await env.budget(now)).lines).reduce((s, v) => s + v, 0);
    const spend = r2(past.expense / 3), income = r2(past.income / 3), toCome = r2(Math.max(0, spend - spentNow));
    return { liquid, debt, spent_this_month: r2(spentNow), budget_this_month: r2(budget), average_spend: spend, average_income: income, average_left_per_month: r2(income - spend), still_to_spend_this_month: toCome, free_now: r2(liquid - toCome) };
}
