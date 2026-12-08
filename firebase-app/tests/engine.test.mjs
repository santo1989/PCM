// node --test firebase-app/tests  (made-up data only; expected numbers come from running the PHP originals on the same made-up inputs)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../public/js/engine/timeseries.js';
import * as S from '../public/js/engine/stocks.js';
import * as B from '../public/js/engine/budget.js';
import * as R from '../public/js/engine/reports.js';
import * as M from '../public/js/model.js';

const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} vs ${b}`);

test('TimeSeries ensemble matches the PHP forecast', () => {
    const y = Array.from({ length: 30 }, (_, i) => 1000 + 40 * i + ((i * 37) % 11) * 25 + (i % 12 === 11 ? 800 : 0));
    const e = T.ensemble(y);
    near(e.forecast, 2285.3155352072317); near(e.lo, 2141.091187366666); near(e.hi, 2372.770641957516); near(e.bias, 26.034359402594383); near(e.mae, 85.90460466448151);
    assert.equal(e.method, 'holtDamped');
    assert.deepEqual(Object.keys(e.weights), ['holtDamped', 'wma', 'seasonalNaive', 'ses', 'holtWinters', 'croston']);
    near(e.weights.holtDamped, 0.3595972551503655);
    near(T.theilSen(y), 41.785714285714285); near(T.normalCdf(0.7), 0.758036416712803, 1e-9); near(T.croston([0, 5, 0, 0, 7, 0, 6, 0]), 2.3);
    assert.equal(T.hampel([...y, 9000])[30], 2307.5);
    assert.equal(T.ensemble([]).method, 'none');
    assert.equal(T.ensemble([0, 0, 0]).forecast, 0);
    assert.equal(T.round(-2.5), -3); assert.equal(T.round(2.5), 3);
});

const trades = [
    { id: 't1', date: '2026-01-05', side: 'Buy', symbol: 'AAA', lotId: null, market: 'Public', qty: 100, rate: 50.5, commission: 20.2 },
    { id: 't2', date: '2026-01-12', side: 'Buy', symbol: 'AAA', lotId: null, market: 'Public', qty: 50, rate: 60, commission: 12 },
    { id: 't3', date: '2026-02-02', side: 'Sell', symbol: 'AAA', lotId: 't2', market: 'Public', qty: 30, rate: 70, commission: 8.4 },
    { id: 't4', date: '2026-02-10', side: 'Buy', symbol: 'BBB', lotId: null, market: 'Spot', qty: 200, rate: 10, commission: 8 },
    { id: 't5', date: '2026-02-11', side: 'Sell', symbol: 'BBB', lotId: null, market: 'Public', qty: 250, rate: 11, commission: 11 },
];
const syms = { AAA: { company: 'Alpha', category: 'A', price: 75, prevClose: 74 }, BBB: { company: 'Beta', category: 'Z', price: null, prevClose: null } };
const cash = [{ type: 'Deposit', cashIn: 20000, cashOut: 0 }, { type: 'Fee', cashIn: 0, cashOut: 100 }, { type: 'Dividend', cashIn: 300, cashOut: 0 }];
const divs = [{ status: 'Receivable', gross: 500 }, { status: 'Received', gross: 300 }];

test('stock portfolio matches StockPortfolio::compute / advice', () => {
    const p = S.compute(trades, syms, cash, divs, '2026-02-20'), t = p.totals;
    near(t.equity, 23940.4); near(t.realized, 1206.1600000000003); near(t.cash_balance, 14940.4); near(t.cost, 6465.76); near(t.unrealized, 2498.24); near(t.buy, 10090.2); near(t.sell, 4830.6);
    assert.equal(t.shares, 120); assert.equal(t.dividends_receivable, 500); assert.equal(t.dividends_received, 300);
    assert.deepEqual(p.oversold, [{ date: '2026-02-11', symbol: 'BBB', qty: 250, held: 200 }]);
    assert.deepEqual(p.lots.map((l) => [l.id, l.qty, l.mature, l.decision]), [['t2', 20, '2026-01-14', 'SELL this lot – target hit'], ['t1', 100, '2026-01-07', 'SELL this lot – target hit']]);
    assert.deepEqual(S.advice(p).template, {
        insights: ['Total equity is 23,940 against 20,000 invested, a gain of 3,940 (19.7%).', 'Closed trades made 1,206; the open positions are at 2,498 (38.6%) after sell commission.',
            'AAA is the largest holding at 100% of market value.', 'Cash in the BO account is 14,940 (62.4% of equity).'],
        actions: ['AAA is 100% of the portfolio: avoid adding more to it until the other holdings catch up.', '62.4% of the account is idle cash: invest it gradually or move part to a deposit.', 'Follow up the 500 of dividends still receivable.'] });
    assert.equal(S.addWorkingDays('2026-02-11', 3), '2026-02-16'); // Fri/Sat skipped
    assert.equal(S.addWorkingDays('2026-02-05', 2), '2026-02-09');
});

test('trade rules: oversold, lots, commission', () => {
    const ok = S.cleanTrade({ date: '2026-03-01', side: 'Buy', symbol: ' aaa ', market: 'Public', qty: 10, rate: 100 });
    assert.equal(ok.trade.symbol, 'AAA'); assert.equal(ok.trade.commission, 4);
    assert.ok(S.cleanTrade({ date: '2026-03-01', side: 'Buy', symbol: 'A', market: 'Public', qty: 1.5, rate: 1 }).error);
    assert.ok(S.cleanTrade({ date: '2026-03-01', side: 'Hold', symbol: 'A', market: 'Public', qty: 1, rate: 1 }).error);
    const good = trades.slice(0, 4);
    assert.match(S.checkTrade(good, { ...ok.trade, side: 'Sell', symbol: 'AAA', qty: 500, id: 'n1' }), /held only 120 AAA shares/);
    assert.equal(S.checkTrade(good, { ...ok.trade, side: 'Sell', symbol: 'AAA', qty: 120, id: 'n1' }), null);
    assert.match(S.checkTrade(good, { ...ok.trade, side: 'Sell', symbol: 'AAA', qty: 1, id: 'n1', lotId: 't4' }), /buy lot of AAA/);
    assert.match(S.checkTrade(good, { ...ok.trade, side: 'Buy', symbol: 'AAA', qty: 1, id: 'n1', lotId: 't1' }), /only on a sell/);
    // a sell dated before its buy is caught once the trade is in date order
    assert.match(S.checkTrade(good, { ...ok.trade, date: '2026-01-01', side: 'Sell', symbol: 'AAA', qty: 10, id: 'n2' }), /held only 0/);
    assert.equal(S.checkRemove(good, 't1'), null); // t3 sells 30, 50 remain
    const pair = [{ id: 'b', date: '2026-01-01', side: 'Buy', symbol: 'Z', market: 'Public', qty: 10, rate: 1, commission: 0 }, { id: 's', date: '2026-01-02', side: 'Sell', symbol: 'Z', market: 'Public', qty: 10, rate: 1, commission: 0 }];
    assert.match(S.checkRemove(pair, 'b'), /held only 0/);
});

test('dividend and cash cleaning', () => {
    const d = S.cleanDividend({ symbol: 'aaa', recordDate: '2026-03-01', gross: 1000, tax: 100, receivedDate: '2026-03-10' }).dividend;
    assert.deepEqual([d.symbol, d.net, d.status], ['AAA', 900, 'Received']);
    assert.equal(S.cleanDividend({ symbol: 'A', recordDate: '2026-03-01', gross: 5 }).dividend.status, 'Receivable');
    assert.ok(S.cleanDividend({ symbol: 'A', recordDate: '2026-03-01', gross: 0 }).error);
    assert.deepEqual(S.cleanCash({ date: '2026-03-01', type: 'Fee', amount: 7 }).cash, { date: '2026-03-01', type: 'Fee', particulars: null, cashIn: 0, cashOut: 7 });
    assert.ok(S.cleanCash({ date: '2026-03-01', type: 'Gift', amount: 7 }).error);
});

test('unrealized ledger entry flips between category 34 (loss) and 26 (gain)', () => {
    const loss = S.unrealizedEntry({ today: '2026-03-05', totals: { unrealized: -1234.567 } });
    assert.deepEqual([loss.categoryId, loss.type, loss.rule, loss.amount, loss.cashType], ['34', 'EXPENSE', 'SAVINGS', 1234.57, 'WIDROWS']);
    assert.equal(loss.name, 'UNREALIZED LOSS UP TO 05-MAR-2026 (LBSL, AFTER SELL COMMISSION)');
    assert.equal(S.unrealizedEntry({ today: '2026-03-05', totals: { unrealized: 10 } }).categoryId, '26');
});

// ---- budget predictor on made-up month summaries ----
const cats = [{ id: '1', name: 'Salary', type: 'INCOME', rule: '0' }, { id: '2', name: 'Rent', type: 'EXPENSE', rule: 'NEEDS' }, { id: '3', name: 'Fun', type: 'EXPENSE', rule: 'WANTS' }, { id: '34', name: 'Unrealized', type: 'EXPENSE', rule: 'SAVINGS' }];
function fakeMonths(n, start = [2024, 1]) {
    const rows = { entries: [], transfers: [], cash: [] };
    for (let i = 0; i < n; i++) {
        const { y, m } = M.shiftMonth({ y: start[0], m: start[1] }, i), ym = `${y}-${String(m).padStart(2, '0')}`;
        const e = (d, c, type, amount) => rows.entries.push({ date: `${ym}-${d}`, name: 'x', categoryId: c, type, rule: '0', amount, account: null, cashType: null });
        e('01', '1', 'INCOME', 50000); e('02', '2', 'EXPENSE', 12000 + (i % 3) * 100); e('10', '3', 'EXPENSE', 3000 + (i * 17) % 900); e('11', '34', 'EXPENSE', 999);
    }
    return M.build(rows);
}
test('budget predictor: plan, cap, and a running month counts spend so far plus the rest of its forecast', () => {
    const months = fakeMonths(24); // 2024-01 .. 2025-12
    const now = Date.UTC(2025, 11, 15, 12, 0, 0);
    const inp = B.inputsFromMonths(months, cats, { now });
    assert.equal(inp.first, '2024-01'); assert.ok(!('34' in inp.totals), 'category 34 is not spending');
    const P = new B.BudgetPredictor(inp);
    const plan = P.predict('2026-01');
    assert.equal(plan.income_source, 'forecast'); assert.equal(plan.income, 50000); assert.equal(plan.limit, 35000);
    assert.ok(plan.rows.every((r) => r.budget <= r.forecast) && plan.rows[0].name === 'Rent');
    assert.equal(plan.fits, plan.total_budget <= plan.spend_cap + 1);
    // December 2025 is running: its value in the series is below its full spend only by the share still to come
    const s = P.series(inp.spend, '2026-01'), dec = inp.spend['2025-12'];
    const start = Date.parse('2025-12-01T00:00:00Z'), end = Date.parse('2025-12-31T23:59:59Z');
    const left = (end - now) / (end - start), before = T.ensemble(s.slice(0, -1)).forecast;
    near(s.at(-1), dec + left * Math.max(0, before - dec), 1e-6);
    const cmp = P.compare('2025-11');
    assert.equal(cmp.total_actual, inp.spend['2025-11']); assert.equal(cmp.budget_source, 'model');
    const an = P.analytics('2026-01');
    assert.equal(an.spend_forecast, T.round(P.model('spend', inp.spend, '2026-01').forecast));
    // standing and saved budgets win over the model
    const P2 = new B.BudgetPredictor(B.inputsFromMonths(months, [{ ...cats[1], monthlyBudget: 13000 }, ...cats.filter((c) => c.id !== '2')], { now, budgets: { '2025-11': { lines: { 3: 4000 } } } }));
    assert.equal(P2.compare('2025-10').budget_source, 'standing'); assert.equal(P2.compare('2025-11').budget_source, 'saved');
});

test('report helpers: flags, one-offs, outlook, severity', () => {
    assert.deepEqual(R.monthFlags('2026-03'), { ramadan_days: 19, eid_fitr: true, eid_adha: false });
    assert.equal(R.monthFlags('2026-05').eid_adha, true);
    const rows = [...Array(6)].map((_, i) => ({ id: `a${i}`, cat: '2', ym: `2026-0${i + 1}`, amount: 100 })).concat([{ id: 'big', cat: '2', ym: '2026-07', amount: 5000 }, { id: 'fill', cat: '3', ym: '2026-07', amount: 9000 }]);
    assert.deepEqual(R.detectOneOffs(rows), ['big']);
    const months = fakeMonths(14, [2025, 1]), cs = R.cells(months, 'calendar', '2026-12-31');
    const m = R.monthly(cs, cats, 'calendar', { to: '2026-02-28' });
    assert.equal(Object.keys(m).length, 14); assert.equal(m['2025-01'].income, 50000); assert.equal(m['2025-01'].expense, 12000 + 3000 + 999);
    assert.equal(m['2025-01'].needs, 12000);
    const o = R.rangeOutlook(cs, cats, 'calendar', '2025-07-01', '2026-02-28', 3);
    assert.equal(o.window.months, 8); assert.equal(o.history.income.length, 8); assert.equal(o.forecast.labels.join(), 'Mar 2026,Apr 2026,May 2026');
    assert.equal(R.severity(80), 'critical'); assert.equal(R.severity(15), 'medium'); assert.equal(R.severity(3), 'low');
    const f = R.inflationFactors({ '2025-01': 12, '2025-02': 12 }, '2025-03');
    near(f['2025-03'], 1); assert.ok(f['2025-01'] > f['2025-02']);
    assert.equal(R.dayOfWeekSpending(cs, '2026-01-01', '2026-01-07').length, 7);
});
