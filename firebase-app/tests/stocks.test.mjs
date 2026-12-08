// Ports of tests/Unit/StockPortfolioTest.php, StockAnalysisTest.php, StockDocumentImportTest.php (made-up data only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, addWorkingDays, COMMISSION } from '../public/js/engine/stocks.js';
import { analyze, patterns, candleCalls, parseBars, parsePrices } from '../public/js/engine/stock-analysis.js';
import { normalize, priceDate, plan, answerError, tradesFrom } from '../public/js/engine/stock-docs.js';
import { watchlist, tkf, pctf, rowFor } from '../public/js/views/stocks-logic.js';

const near = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} vs ${b}`);
const tr = (date, side, symbol, qty, rate, market = 'Public', extra = {}) => ({ date, side, symbol, market, qty, rate, commission: qty * rate * COMMISSION, ...extra });

test('portfolio: average cost, realized, unrealized, cash', () => {
    const p = compute([tr('2026-01-04', 'Buy', 'GP', 100, 200, 'Public', { id: 'a' }), tr('2026-01-05', 'Buy', 'GP', 100, 220, 'Public', { id: 'b' }), tr('2026-01-11', 'Sell', 'GP', 50, 250, 'Public', { id: 'c' })],
        { GP: { company: 'Grameenphone', category: 'A', price: 230, prevClose: 225 } }, [{ type: 'Deposit', cashIn: 50000, cashOut: 0 }], [], '2026-02-01');
    near(p.totals.realized, 1908, 0.001); const h = p.holdings[0];
    assert.equal(h.qty, 150); near(h.cost, 31626, 0.001); near(h.net_if_sold, 34362, 0.001); near(h.unrealized, 2736, 0.001);
    near(p.totals.cash_balance, 20282, 0.001); near(p.totals.equity, 20282 + 34500, 0.001);
});
test('portfolio: maturity skips Fri/Sat, Z is T+3, Spot T+1', () => {
    assert.equal(addWorkingDays('2025-12-04', 2), '2025-12-08');
    const p = compute([tr('2026-11-04', 'Buy', 'BIFC', 1000, 4, 'Public', { id: 'a' }), tr('2026-11-04', 'Buy', 'GP', 10, 230, 'Spot', { id: 'b' })], { BIFC: { category: 'Z' }, GP: { category: 'A' } }, [], [], '2026-11-05');
    const [bifc, gp] = p.holdings;
    assert.deepEqual([bifc.sellable, bifc.immature, bifc.next_mature], [0, 1000, '2026-11-09']); assert.equal(gp.sellable, 10);
});
test('portfolio: sell before buy is flagged; oldest lot first; lot-tagged sells', () => {
    const sy = { GP: { category: 'A' } };
    assert.deepEqual(compute([tr('2026-10-01', 'Buy', 'GP', 100, 230, 'Public', { id: 1 }), tr('2026-10-05', 'Sell', 'GP', 100, 240, 'Public', { id: 2 })], sy, [], [], '2026-11-01').oversold, []);
    assert.deepEqual(compute([tr('2026-09-05', 'Sell', 'GP', 100, 240, 'Public', { id: 1 }), tr('2026-10-01', 'Buy', 'GP', 100, 230, 'Public', { id: 2 })], sy, [], [], '2026-11-01').oversold, [{ date: '2026-09-05', symbol: 'GP', qty: 100, held: 0 }]);
    const h = compute([tr('2026-10-01', 'Buy', 'GP', 100, 230, 'Public', { id: 1 }), tr('2026-11-04', 'Buy', 'GP', 100, 230, 'Public', { id: 2 }), tr('2026-11-04', 'Sell', 'GP', 120, 231, 'Public', { id: 3 })], sy, [], [], '2026-11-05').holdings[0];
    assert.deepEqual([h.qty, h.sellable, h.immature], [80, 0, 80]);
    const p = compute([tr('2026-07-19', 'Buy', 'GP', 10, 250, 'Public', { id: 1 }), tr('2026-11-10', 'Buy', 'GP', 100, 200, 'Public', { id: 2 }), tr('2026-11-10', 'Buy', 'GP', 50, 200, 'Public', { id: 3 }), tr('2026-11-15', 'Sell', 'GP', 50, 210, 'Public', { id: 4, lotId: 3 })],
        { GP: { category: 'A', price: 205 } }, [], [], '2026-11-18');
    const lots = Object.fromEntries(p.lots.map((l) => [l.id, l]));
    assert.deepEqual(Object.keys(lots), ['1', '2']); near(lots[1].pl, -468.2); near(lots[2].pl, 338); near(lots[2].target_price, 207.66);
    assert.equal(lots[2].decision, 'In profit – can sell this lot'); assert.equal(lots[1].decision, 'HOLD – needs 26.6% more');
    assert.deepEqual([p.lot_summary.in_profit, p.lot_summary.count], [1, 2]);
});

const bar = (d, o, h, l, c, v = 1000) => ({ date: d, open: o, high: h, low: l, close: c, volume: v });
test('analysis: hammer after a fall, spinning top', () => {
    const bars = [bar('d1', 12, 12, 11, 11.5), bar('d2', 11.5, 11.5, 10.5, 11), bar('d3', 11, 11, 10, 10.5), bar('d4', 10.2, 10.3, 9.0, 10.1), bar('d5', 10, 10.6, 9.4, 10.25)];
    assert.ok(patterns(bars, 3).includes('Hammer (bullish)')); assert.ok(patterns(bars, 4).includes('Spinning top'));
});
test('analysis: rising series gives buy signals and the zero-loss price', () => {
    const bars = Array.from({ length: 40 }, (_, i) => { const p = 100 + i * 0.5; return bar(`2026-10-${String(i + 1).padStart(2, '0')}`, p - 0.3, p + 0.4, p - 0.5, p, 1000 + i * 50); });
    const a = analyze(bars, { category: 'A', pe: 8, nav: 60, sponsor: 50 }, { qty: 100, avg_cost: 120 });
    assert.ok(a.ok && a.signals['MA14 buy'] && a.signals.Escalating);
    near(a.zero.zero_loss_sell, 120 / 0.996 * 1.01, 0.001); assert.ok(a.zero.rise_needed > 0); assert.ok(a.plan.stop < a.plan.buy_low); assert.ok(a.plan.target > a.plan.buy_high);
    assert.equal(analyze(bars.slice(0, 10)).ok, false);
});
test('analysis: candle calls use only that day, weak companies never Buy, Z is AVOID', () => {
    const bars = Array.from({ length: 40 }, (_, i) => { const p = 100 + i * 0.2 + (i % 3 ? 0.3 : -0.3); return bar(`2026-10-${String(i + 1).padStart(2, '0')}`, p - 0.3, p + 0.4, p - 0.5, p, 1000 + i * 50); });
    const calls = candleCalls(bars); assert.equal(Object.keys(calls).length, 15);
    assert.ok(Object.values(calls).every((c) => ['Buy', 'Sell', 'Hold'].includes(c.call) && typeof c.meaning === 'string'));
    const crash = [...bars]; crash[39] = bar('2026-10-40', 90, 91, 70, 71, 9000);
    assert.deepEqual(candleCalls(crash)['2026-10-39'], calls['2026-10-39']);
    assert.ok(!Object.values(candleCalls(bars, { category: 'Z' })).some((c) => c.call === 'Buy'));
    const flat = Array.from({ length: 30 }, (_, i) => bar(`d${i}`, 3.4, 3.5, 3.3, 3.4));
    assert.equal(analyze(flat, { category: 'Z', nav: -136.84 }).verdict, 'AVOID');
});
test('analysis: pasted history and prices parse; held share without history still has a row', () => {
    const r = parseBars('date,open,high,low,close,volume\n2026-01-02,1,2,1,2,100\n2026-01-01;1;2;1;1;100\nbad line\n2026-01-03,1,2,1,2,0');
    assert.deepEqual(r.bars.map((b) => b.date), ['2026-01-01', '2026-01-02']); assert.equal(r.bad.length, 1);
    assert.deepEqual(parsePrices('GP 245.5\nbracbank, 1,038.2x\nCITY=12\nxx').prices, { GP: 245.5, CITY: 12 });
    assert.equal(rowFor('GP', [], { category: 'A' }, { qty: 1, avg_cost: 10 }).a.ok, false);
    assert.deepEqual(watchlist('gp, bad one,GP,x'), ['GP']);
    assert.equal(tkf(1234.5), '1,234.50'); assert.equal(tkf(null), '–'); assert.equal(pctf(0.05), '5.00%');
});

const TODAY = '2026-12-01';
const note = (trade = {}, doc = {}) => { const t = { side: 'Buy', market: 'PUBLIC', symbol: 'AAA', qty: 100, rate: 10, amount: 1000, commission: 4, net: 1004, ...trade };
    return { type: 'trade_confirmation', from: '2026-01-05', to: '2026-01-05', confirmation_no: '1-2', trades: [t], total_buy: t.side === 'Buy' ? t.amount : null, total_sell: t.side === 'Buy' ? null : t.amount, ...doc }; };
const statement = (doc = {}) => ({ type: 'portfolio', as_on: '2026-01-06', printed_at: '2026-01-05 18:30', holdings: [{ symbol: 'AAA', category: 'A', qty: 100, cost: '1,004.00', price: 11, value: '1,100.00' }],
    total_cost: 1004, total_value: 1100, cash_balance: 3996, deposit: 5000, withdraw: 0, cash_dividend: 0, dividends: [{ company: '<b>SAMPLE</b> LIMITED', qty: 100, rate: 0.2, amount: 20, record_date: '2026-01-04', deposit_to: 'Bank' }], ...doc });
test('docs: figures that add up are accepted', () => {
    assert.equal(normalize(note(), TODAY).trades[0].net, 1004);
    assert.equal(normalize(note({ side: 'Sale', net: 996 }), TODAY).trades[0].side, 'Sell');
    const d = normalize(statement(), TODAY); assert.deepEqual([d.total_cost, d.holdings.AAA.qty], [1004, 100]); assert.ok(!d.dividends[0].company.includes('<'));
});
test('docs: figures that do not add up are refused', () => {
    const bad = [null, { type: 'other' }, note({ rate: 11 }), note({ net: 1040 }), note({ qty: 1.5 }), note({ symbol: '<x>' }), note({}, { total_buy: 2000 }), note({}, { total_buy: null }), note({}, { from: '2026-02-31' }),
        note({}, { from: '2099-01-01', to: '2099-01-01' }), statement({ total_cost: 999 }), statement({ cash_balance: null }), statement({ printed_at: 'yesterday' }),
        statement({ dividends: [{ company: 'X', qty: 100, rate: 0.2, amount: 200, record_date: '2026-01-04' }] })];
    bad.forEach((j, i) => assert.throws(() => normalize(j, TODAY), /Nothing was taken/, `case ${i}`));
});
test('docs: price date is the last trading day', () => {
    assert.equal(priceDate('2026-11-26 18:30'), '2026-11-26'); assert.equal(priceDate('2026-11-28 12:00'), '2026-11-26'); assert.equal(priceDate('2026-11-29 09:00'), '2026-11-26');
});
test('docs: plan lists trades, prices, dividends, cash; checks tie out; answers are validated', () => {
    const docs = [normalize(note(), TODAY), normalize(statement({ dividends: [{ company: 'Sample Limited', qty: 100, rate: 0.2, amount: 20, record_date: '2026-01-04', deposit_to: 'Bank' }] }), TODAY)];
    const st = { symbols: { AAA: { symbol: 'AAA', company: 'Sample Ltd', category: 'A', price: 9, priceDate: '2026-01-01' } }, trades: [], dividends: [], cash: [], today: TODAY };
    const p = plan(docs, st), items = Object.values(p.items);
    assert.deepEqual(items.map((i) => i.kind).sort(), ['cash', 'dividend', 'prices', 'trade']);
    const trade = items.find((i) => i.kind === 'trade'); assert.ok(trade.checked && !trade.done); assert.equal(trade.title, 'Buy 100 AAA @ 10');
        assert.equal(items.find((i) => i.kind === 'dividend').checked, true); // company matched by name
    assert.equal(tradesFrom(p.items).length, 1);
    assert.equal(p.checks.find((c) => c.label === 'AAA shares').ok, true);
    assert.equal(answerError(items.find((i) => i.kind === 'cash'), { date: '', particulars: '' }, TODAY).includes('required'), true);
    assert.equal(answerError(trade, { date: '2026-01-05', market: 'Public' }, TODAY), null);
    assert.ok(answerError(trade, { date: '2026-02-05', market: 'Public' }, TODAY));
    // saved already: trade is done, prices up to date
    const st2 = { ...st, trades: [{ id: 't1', date: '2026-01-05', side: 'Buy', symbol: 'AAA', market: 'Public', qty: 100, rate: 10, commission: 4 }], symbols: { AAA: { ...st.symbols.AAA, price: 11, priceDate: '2026-01-05' } } };
    const p2 = Object.values(plan(docs, st2).items); assert.ok(p2.find((i) => i.kind === 'trade').done && p2.find((i) => i.kind === 'prices').done);
});
