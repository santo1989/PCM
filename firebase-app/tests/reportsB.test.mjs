import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/js/model.js';
import { cells } from '../public/js/engine/reports.js';
import * as A from '../public/js/engine/analysis.js';
import * as R from '../public/js/engine/analysis-run.js';
import { goalChance, chartData, stamp } from '../public/js/views/analytics-logic.js';
import { dashboardData, transactionRows } from '../public/js/views/financial-analysis-logic.js';
import { summary, monthlyTrend, runningBalance, savingsLoans, insightCards, whatIf, handRows } from '../public/js/views/interactive-dashboard-logic.js';

const cats = [{ id: '1', name: 'Salary', type: 'INCOME', rule: '0' }, { id: '2', name: 'Rent', type: 'EXPENSE', rule: 'NEEDS' }, { id: '3', name: 'Fun', type: 'EXPENSE', rule: 'WANTS' }];
// 14 months of simple data ending 2026-11, one entry per day-category
function bag(extra = []) {
    const rows = { entries: [], transfers: [], cash: [] };
    for (let i = 0; i < 14; i++) {
        const { y, m } = M.shiftMonth({ y: 2025, m: 10 }, i), p = (n) => String(n).padStart(2, '0');
        rows.entries.push({ id: `s${i}`, date: `${y}-${p(m)}-01`, name: 'SALARY', categoryId: '1', type: 'INCOME', rule: '0', amount: 1000, account: null, cashType: null });
        rows.entries.push({ id: `r${i}`, date: `${y}-${p(m)}-05`, name: 'RENT', categoryId: '2', type: 'EXPENSE', rule: 'NEEDS', amount: 300, account: null, cashType: null });
        rows.entries.push({ id: `f${i}`, date: `${y}-${p(m)}-12`, name: 'FUN', categoryId: '3', type: 'EXPENSE', rule: 'WANTS', amount: 100 + (i % 3) * 10, account: null, cashType: null });
    }
    rows.entries.push(...extra);
    const months = M.build(rows), balances = M.balances(months);
    return { rows, d: { cs: cells(months, 'calendar', '9999-12-31'), cats, mode: 'calendar', today: '2026-11-20', balances, balance: 0, inv: [], budgets: { '2026-11': { 2: 400, 3: 50 } } } };
}

test('mt_rand matches PHP (seed 42)', () => {
    const r = new R.Mt(42);
    assert.deepEqual([r.rand(), r.rand(), r.range(0, 99), r.range(0, 4999), r.range(5, 300)], [804318771, 1710563033, 76, 1414, 31]);
});
test('nameKey drops ordinals, months and short numbers but keeps account numbers', () => {
    assert.equal(R.nameKey('1783010022664 DPS 7TH MONTH'), '1783010022664 DPS MONTH');
    assert.equal(R.nameKey('INTERNET BILL PAYMENT JULY'), 'INTERNET BILL PAYMENT');
});
test('quantileHigher never interpolates; maseScale falls back to lag 1', () => {
    assert.equal(R.quantileHigher([1, 2, 3, 4, 10], 0.8), 10);
    assert.equal(R.maseScale([5, 5, 5, 6]), 1 / 3);
});
test('runSeries: needs history; forecasts are non-negative with ordered bands', () => {
    const short = R.runSeries('x', Array(20).fill(10), Array(20).fill([0, 0, 0]), [[0, 0, 0], [0, 0, 0], [0, 0, 0]], false);
    assert.match(short.note, /not enough history/);
    const y = Array.from({ length: 40 }, (_, i) => 100 + 10 * Math.sin(i / 2) + i), X = Array(40).fill([0, 0, 0]);
    const r = R.runSeries('x', y, X, [[0, 0, 0], [0, 0, 0], [0, 0, 0]], true);
    assert.ok(r.chosen && r.forecast.length === 3);
    for (const f of r.forecast) assert.ok(f.lo95 <= f.lo80 && f.lo80 <= f.mean && f.mean <= f.hi80 && f.hi80 <= f.hi95 && f.lo95 >= 0);
});
test('recurring finds a monthly payment, ignores a one-off', () => {
    const rows = [...Array(6).keys()].map((i) => ({ src: 'ledger', group: '2', name: 'RENT JULY', date: `2026-0${i + 5 > 9 ? 9 : i + 5}-05`, amount: 300 }));
    const found = R.recurring([...rows.slice(0, 5).map((r, i) => ({ ...r, date: `2026-0${i + 1}-05` })), { src: 'ledger', group: '3', name: 'TV', date: '2026-04-01', amount: 900 }], '2026-06-10');
    assert.equal(found.length, 1); assert.equal(found[0].cadence, 'monthly'); assert.equal(found[0].next_date, '2026-07-06');
});
test('events: next month and saving', () => {
    const flags = Array.from({ length: 24 }, (_, i) => [i === 5 ? 20 : 0, 0, 0]), spend = Array(24).fill(100); spend[5] = 400;
    const ev = R.events(Array.from({ length: 24 }, (_, i) => `m${i}`), spend, flags, [['2027-01', [0, 0, 0]], ['2027-02', [30, 0, 0]]]);
    assert.equal(ev[0].median_extra, 300); assert.equal(ev[0].next_month, '2027-02'); assert.equal(ev[0].monthly_saving, 150);
});
test('savings / hand cash simulations are deterministic', () => {
    const a = R.savings(Array(24).fill(50), Array(24).fill(100), 1000), b = R.savings(Array(24).fill(50), Array(24).fill(100), 1000);
    assert.deepEqual(a, b); assert.equal(a.emergency_months.p50, 10);
    const h = R.handCash(Array(200).fill(10), 100, [['2026-01-01', 500], ['2026-01-11', 500]]);
    assert.equal(h.days_until_empty.p50, 10); assert.equal(h.history.median_days_between, 10);
});
test('accounts: opening, in/out/transfer split, closing', () => {
    const rows = [{ date: '2026-01-10', account: 'CASH', sign: 1, amount: 100, transfer: false }, { date: '2026-02-03', account: 'CASH', sign: -1, amount: 30, transfer: true }, { date: '2026-02-04', account: 'CASH', sign: -1, amount: 10, transfer: false }];
    const a = R.accounts(rows, '2026-02-01', '2026-02-28', 'calendar');
    assert.equal(a.CASH.opening, 100); assert.equal(a.CASH.months['2026-02'].transfer_out, 30); assert.equal(a.CASH.closing, 60);
});
test('resolveDateRange: periods and custom label', () => {
    assert.deepEqual(A.resolveDateRange({ period: 'last_month' }, 'calendar', '2026-11-20'), { start: '2026-10-01', end: '2026-10-31', label: 'Last Month', year: 2026, month: 10 });
    const t = A.resolveDateRange({ period: 'last_3_months' }, 'calendar', '2026-11-20');
    assert.equal(t.start, '2026-09-01'); assert.equal(t.end, '2026-11-30');
    assert.equal(A.resolveDateRange({ period: 'custom', start_date: '2026-01-05', end_date: '2026-02-01' }, 'calendar', '2026-11-20').label, 'Jan 5, 2026 - Feb 1, 2026');
    assert.equal(A.resolveDateRange({ period: 'this_year' }, 'official', '2026-12-27').start, '2026-12-26'); // official: label year 2027 starts 26 Dec 2026
});
test('financial analytics on a small ledger', () => {
    const { d } = bag();
    assert.equal(A.burnRate(d, '2026-11-01', '2026-11-30'), (300 + 110) / 30);
    assert.equal(A.savingsRateTrend(d, 1).months[0].rate, (1000 - 410) / 1000 * 100);
    assert.deepEqual(A.budgetUtilization(d, '2026-11').map((r) => [r.category_name, r.projected, r.actual]), [['Fun', 50, 110], ['Rent', 400, 300]]);
    assert.equal(A.cashRunway({ ...d, balance: 0 }), 0);
    assert.equal(A.cashRunway({ ...d, cs: [] }), Infinity);
    assert.equal(A.healthLabel(80), 'Excellent'); assert.equal(A.healthLabel(19), 'Critical');
});
test('anomalies need 4 months of history and p90', () => {
    const { d } = bag([{ id: 'big', date: '2026-11-15', name: 'X', categoryId: '3', type: 'EXPENSE', rule: 'WANTS', amount: 900, account: null, cashType: null }]);
    const rows = A.anomalies(d, '2026-11');
    assert.equal(rows.length, 1); assert.equal(rows[0].category_name, 'Fun'); assert.ok(rows[0].over_percent > 100);
    assert.equal(A.detectAnomalies(d, 2026, 11)[0].severity, 'critical');
});
test('InsightEngine texts', () => {
    const { d } = bag();
    const i = A.forPeriod(d, '2026-11-01', '2026-11-30');
    assert.equal(i[0].message, 'Savings rate is 59.0% — comfortably above the healthy 20% target.');
    assert.deepEqual(A.forPeriod({ ...d, cs: [] }, '2026-11-01', '2026-11-30'), [{ type: 'info', message: 'No transactions recorded for this period yet.' }]);
    assert.ok(typeof A.tipOfTheDay(d) === 'string');
});
test('recommendations: severity filter, priority order, cap', () => {
    const out = A.recommendations([{ severity: 'low', category: 'A', current: 2, typical: 1 }, { severity: 'critical', category: 'B', current: 10, typical: 4 }], [{ utilization_percent: 140, actual: 14, projected: 10, category_name: 'C' }], { savings_rate: { score: 10, raw_value: 3 } });
    assert.deepEqual(out.map((r) => r.priority), ['critical', 'high', 'medium']); assert.equal(out[0].message, 'Reduce B spending toward its typical level to save about 6.00/month.');
});
test('dashboardData has every widget; transactionRows filters and sorts', () => {
    const { d, rows } = bag();
    const data = dashboardData(d, { period: 'this_month' }, []);
    for (const k of ['kpis', 'trend', 'category_breakdown', 'spending_by_rule', 'budget', 'investment', 'day_of_week', 'monthly_comparison', 'health_score', 'ai_insights']) assert.ok(data[k], k);
    assert.equal(data.kpis.period_income, 1000); assert.equal(data.trend.forecast.labels.length, 3); assert.equal(data.budget.over_budget_count, 1);
    const tx = transactionRows(rows.entries, cats, { start: '2026-11-01', end: '2026-11-30' }, '3');
    assert.deepEqual(tx.map((t) => t.name), ['FUN']);
});
test('period context: whole month compares with the previous month', () => {
    const { d } = bag(), c = A.periodContext(d, '2026-10-01', '2026-10-31', { first: '2025-10-01' });
    assert.equal(c.whole, 1); assert.equal(c.compare.previous_period.from, '2026-09-01'); assert.equal(c.current.income, 1000);
    assert.equal(A.contextMetrics({ ...c, unusual: null, transactions: [] }).template.insights[0], 'Between 2026-10-01 and 2026-10-31 you earned 1,000 and the ledger shows 400 of expenses.');
});
test('analytics run on a small ledger ends in pageSeries / backtest', () => {
    const { d } = bag(), mon = Object.fromEntries(Array.from({ length: 26 }, (_, i) => { const k = `${2024 + Math.floor((8 + i) / 12)}-${String(((8 + i) % 12) + 1).padStart(2, '0')}`; return [k, { income: 1000, expense: 400 + i, needs: 300, wants: 100 + i, savings: 0, other: 0, core: 400 + i, one_off: 0, ramadan_days: 0, eid_fitr: false, eid_adha: false }]; }));
    const catM = { categories: { 2: { name: 'Rent', type: 'EXPENSE', rule: 'NEEDS', months: Object.fromEntries(Object.keys(mon).map((k) => [k, 300])) } }, true_zero: {} };
    const res = R.run({ monthly: mon, catMonthly: catM, cats, mode: 'calendar', today: '2026-11-20', detail: null, closings: { CASH: 5000 } });
    const s = R.pageSeries(res);
    assert.ok(s.income && s.expense && s.core && res.reports.executive.metrics.month === '2026-10'.replace('2026-10', Object.keys(mon).at(-1)));
    assert.ok(R.backtest(res).length >= 3); assert.equal(res.hand_cash, null); assert.ok(d);
});
test('analytics-logic: goal chance and chart data', () => {
    const q = [5, 10, 15], cum = [[100, 200, 300]];
    assert.match(goalChance(cum, q, 50, 1), /95% or more/); assert.match(goalChance(cum, q, 1000, 1), /under 5%/);
    assert.match(goalChance(cum, q, 150, 1), /: 92%|: 93%/); assert.equal(goalChance(cum, q, 1, 5), '');
    const raw = { months: ['2026-01', '2026-02', '2026-03'], actual: [1, 2, 3], with_one_offs: [2, 3, 4], forecast: [{ month: '2026-04', mean: 4, lo80: 3, hi80: 5, lo95: 2, hi95: 6 }], anomalies: [{ month: '2026-02', reason: 'r' }], changepoints: [] };
    const c = chartData(raw, { recent: 2, oneOffs: true });
    assert.deepEqual(c.labels, ['2026-02', '2026-03', '2026-04']); assert.deepEqual(c.datasets[4].data, [3, 4]); assert.deepEqual(c.datasets[5].data, [null, 4, 4]); assert.deepEqual(c.datasets[6].data, [3, null, null]);
    assert.match(stamp(new Date(2026, 0, 5, 9, 7)), /^05 Jan 2026, 09:07$/);
});
test('interactive dashboard logic', () => {
    const { d, rows } = bag();
    assert.equal(summary(d, '2026-11-01', '2026-11-30').net, 590);
    const t = monthlyTrend(d); assert.equal(t.months.length, 12); assert.equal(t.months.at(-1), '2026-11'); assert.equal(t.expense.at(-1), 410);
    const hr = handRows({ entries: [{ date: '2026-01-02', name: 'a', account: 'CASH', cashType: 'SAVE', amount: 100 }], transfers: [{ date: '2026-01-03', name: 't', from: 'CASH', to: 'DBBL', amount: 40 }], cash: [{ date: '2026-01-01', name: 'c', account: 'CASH', type: 'SAVE', amount: 5 }] });
    assert.deepEqual(runningBalance(hr).map((r) => r.balance), [5, 105, 65, 105]); assert.deepEqual(savingsLoans(hr), { savings_total: 145, withdrawals_total: 40, loan_in: 0, loan_out: 0 });
    assert.deepEqual(insightCards({ totalIncome: 1000, totalExpense: 400, net: 600 }, { income: [100, 150], expense: [100, 50] }).map((c) => c[1]), ['60.0%', '40.0%', '+50.0%', '-50.0%']);
    assert.equal(whatIf('1000', 20), 200); assert.ok(rows);
});
