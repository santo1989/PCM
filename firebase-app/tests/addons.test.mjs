// Ventures, recurring, legacy mapping/validation and the rules/shape guard. Made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as V from '../public/js/engine/ventures.js';
import * as R from '../public/js/engine/recurring.js';
import * as L from '../public/js/engine/legacy.js';

test('invoice maths and numbering as VentureBilling', () => {
    assert.equal(V.itemsTotal([{ qty: 2, rate: 10.005 }, { qty: 1, rate: -5 }]), 15.01);
    assert.equal(V.status(100, 100, null, '2026-05-01'), 'Paid');
    assert.equal(V.status(100, 99.996, null, '2026-05-01'), 'Paid');
    assert.equal(V.status(100, 0, '2026-04-30', '2026-05-01'), 'Overdue');
    assert.equal(V.status(100, 40, '2026-06-01', '2026-05-01'), 'Partly paid');
    assert.equal(V.status(100, 0, null, '2026-05-01'), 'Due');
    assert.equal(V.nextNumber('2026-05-09', ['2026-01-001', '2026-03-004', '2025-12-009', 'junk']), '2026-05-005');
    assert.equal(V.nextNumber('2027-01-01', ['2026-03-004']), '2027-01-001');
    assert.equal(V.addMonths('2026-01-31', 1), '2026-02-28');
    assert.deepEqual(V.dueSchedules([{ isActive: true, nextDue: '2026-06-10', remindDays: 15 }, { isActive: true, nextDue: '2026-08-01', remindDays: 15 }, { isActive: false, nextDue: '2026-01-01', remindDays: 0 }], '2026-05-26').length, 1);
});

test('invoice validation, due by client, summary', () => {
    const base = { venture: 'freelance', type: 'Invoice', number: '2026-05-001', client: ' acme ', date: '2026-05-01', dueDate: '2026-05-16', items: [{ description: 'Work', qty: 2, rate: 500 }, { description: '', rate: 0 }] };
    const c = V.cleanInvoice(base, []);
    assert.equal(c.invoice.client, 'ACME'); assert.equal(c.invoice.total, 1000); assert.equal(c.invoice.items.length, 1);
    assert.match(V.cleanInvoice(base, ['2026-05-001']).error, /already used/);
    assert.match(V.cleanInvoice({ ...base, dueDate: '2026-04-01' }, []).error, /due date/);
    assert.match(V.cleanInvoice({ ...base, items: [{ description: 'x', qty: 1, rate: -5 }] }, []).error, /negative/);
    const invs = [{ id: 'a', ...c.invoice, payments: [{ amount: 400 }] }, { id: 'b', ...c.invoice, number: 'n2', dueDate: '2026-05-02', payments: [] }];
    const list = V.withStatus(invs, '2026-05-20');
    assert.deepEqual(list.map((i) => [i.invoice.id, i.status, i.due]), [['b', 'Overdue', 1000], ['a', 'Overdue', 600]].sort((x, y) => (x[0] < y[0] ? 1 : -1)));
    assert.deepEqual(V.dueByClient(list), [{ client: 'ACME', due: 1600, overdue: 1600, invoices: 2 }]);
    const s = V.summarize([{ date: '2026-01-02', kind: 'income', amount: 900, client: 'A' }, { date: '2026-02-02', kind: 'cost', amount: 300, client: 'A' }, { date: '2025-02-02', kind: 'income', amount: 100, client: null }]);
    assert.equal(s.total.profit, 700); assert.deepEqual(s.years.map((y) => y.year), ['2026', '2025']); assert.deepEqual(s.clients.map((c) => c.client), ['A', 'Not tagged']);
    const a = V.advice('Freelance', s, [{ due: 50, overdue: 20 }], [], '2026');
    assert.ok(a.template.insights[0].startsWith('Freelance earned 1,000 with 300 of costs: profit 700 (70% margin).') && a.template.actions[1] === 'Chase the 20 overdue before sending new bills.');
});

test('recurring: occurrence dates, catch-up, idempotent ids', () => {
    assert.equal(R.occurrenceOnOrAfter('2026-02-10', 31), '2026-02-28');
    assert.equal(R.occurrenceOnOrAfter('2026-02-10', 5), '2026-03-05');
    assert.equal(R.occurrenceAfter('2026-01-31', 31), '2026-02-28');
    assert.equal(R.occurrenceAfter('2026-12-15', 15), '2027-01-15');
    const rule = { id: 'x1', kind: 'income', name: 'SALARY', categoryId: '1', amount: 100, dayOfMonth: 31, startDate: '2026-01-01', endDate: '2026-04-30', nextRunOn: '2026-01-31', lastRunOn: null, isActive: true };
    const out = R.runDue(rule, { 1: { type: 'income', rule: '0' } }, '2026-03-15');
    assert.deepEqual(out.entries.map((e) => e.date), ['2026-01-31', '2026-02-28']);
    assert.deepEqual(out.entries.map((e) => e.id), ['rx1-2026-01-31', 'rx1-2026-02-28']); assert.equal(out.entries[0].type, 'INCOME');
    assert.deepEqual([out.rule.nextRunOn, out.rule.lastRunOn, out.rule.isActive], ['2026-03-31', '2026-02-28', true]);
    const done = R.runDue(out.rule, {}, '2026-06-01');
    assert.equal(done.created, 2); assert.equal(done.rule.isActive, false); // 31 Mar and 30 Apr (end date is inclusive), then past it
    const tr = R.runDue({ ...rule, kind: 'transfer', fromAccount: 'CASH', toAccount: 'DPS', categoryId: null }, {}, '2026-01-31');
    assert.deepEqual(tr.transfers.map((t) => [t.from, t.to, t.amount]), [['CASH', 'DPS', 100]]);
    assert.equal(R.runDue({ ...rule, isActive: false }, {}, '2026-12-01').created, 0);
    assert.match(R.clean({ ...rule, kind: 'transfer', fromAccount: 'CASH', toAccount: 'CASH' }).error, /different accounts/);
    assert.equal(R.scheduleLabel({ dayOfMonth: 31 }), 'Monthly on the 31st (or last day)');
    assert.equal(R.rescheduleNextRun({ startDate: '2026-01-10', lastRunOn: '2026-03-10', dayOfMonth: 10 }), '2026-04-10');
});

// ---- legacy import ----
const legacy = {
    stock_symbols: [{ id: 1, symbol: 'aaa', company: 'Alpha', category: 'A', price: '75.0000', prev_close: null, price_date: null }],
    stock_trades: [
        { id: 1, date: '2026-01-05', side: 'Buy', symbol: 'AAA', lot_id: null, market: 'Public', qty: 100, rate: '50.5000000000', commission: '20.200000', note: null },
        { id: 2, date: '2026-02-02', side: 'Sell', symbol: 'AAA', lot_id: 1, market: 'Public', qty: 30, rate: '70', commission: '8.4' }],
    stock_cash: [{ id: 1, date: '2026-01-01', type: 'Deposit', particulars: 'seed', cash_in: '20000', cash_out: '0' }],
    stock_dividends: [{ id: 1, symbol: 'AAA', bo_account: null, record_date: '2026-03-01', percent: '10.00', qty: 100, gross: '500', tax: '50', net: '450', received_date: null, status: 'Receivable' }],
    recurring_transactions: [{ id: 1, name: 'SALARY', kind: 'income', category_id: 1, from_account: null, to_account: null, amount: '100.00', day_of_month: 5, start_date: '2026-01-01', end_date: null, next_run_on: '2026-04-05', last_run_on: '2026-03-05', is_active: 1 }],
    venture_invoices: [{ id: 3, venture: 'freelance', type: 'Invoice', number: '2026-05-001', client: 'ACME', bill_to: null, date: '2026-05-01', due_date: '2026-05-16', items: JSON.stringify([{ description: 'Work', qty: 2, rate: 500 }]), total: '1000.00', notes: null, schedule_id: 2 }],
    venture_schedules: [{ id: 2, venture: 'freelance', client: 'ACME', bill_to: null, title: 'Hosting', items: JSON.stringify([{ description: 'Hosting', qty: 1, rate: 1000 }]), every_months: 12, next_due: '2027-05-01', remind_days: 15, is_active: 1 }],
    venture_payments: [{ invoice_id: 3, entry_id: 'e9', date: '2026-05-10', amount: 400, account: 'CITY_BANK' }],
    buddy_memories: [{ id: 1, kind: 'alias', term: 'Coffee', value: '7' }],
    buddy_messages: [{ id: 1, role: 'user', content: 'hi', meta: null, rating: null, created_at: '2026-12-01 10:00:00' }, { id: 2, role: 'buddy', content: 'hello', meta: '{"intent":"x"}', rating: 1, created_at: '2026-12-01 10:00:05' }],
    venture_profiles: { freelance: { name: 'Me' } },
};
const exp = { exported_at: '2026-12-07T00:00:00+00:00', legacy };

test('legacy tables map to stable ids and rule-shaped documents', () => {
    const a = L.mapLegacy(legacy), b = L.mapLegacy(JSON.parse(JSON.stringify(legacy)));
    assert.deepEqual(a, b, 'running twice gives the same ids and data');
    assert.deepEqual(a.stockTrades.map((r) => r.id), ['t000001', 't000002']); assert.equal(a.stockTrades[1].data.lotId, 't000001');
    assert.equal(a.stockSymbols[0].id, 'AAA'); assert.equal(a.stockTrades[0].data.rate, 50.5);
    assert.equal(a.ventureInvoices[0].data.scheduleId, 's000002'); assert.deepEqual(a.ventureInvoices[0].data.payments, [{ date: '2026-05-10', amount: 400, account: 'CITY_BANK', entryId: 'e9' }]);
    assert.deepEqual(a.buddyMessages[1].data.meta, { intent: 'x' }); assert.equal(a.buddyMessages[0].data.at, '2026-12-01T10:00:00.000Z');
    assert.equal(a.recurring[0].data.categoryId, '1'); assert.equal(a.recurring[0].data.isActive, true);
    for (const [name, rows] of Object.entries(a)) for (const r of rows) assert.deepEqual(Object.keys(r.data).sort(), [...L.SHAPES[name]].sort(), `${name} fields`);
    assert.deepEqual(L.validateExtra(exp), []);
});

test('validation refuses what the app would refuse', () => {
    const bad = (mut) => { const d = JSON.parse(JSON.stringify(exp)); mut(d.legacy); return L.validateExtra(d); };
    assert.match(L.validateExtra({})[0], /no "legacy"/);
    assert.match(bad((l) => { delete l.venture_payments; })[0], /venture_payments/);
    assert.match(bad((l) => { l.stock_trades[1].qty = 500; }).join(), /exceed the shares/);
    assert.match(bad((l) => { l.stock_trades[1].lot_id = 99; }).join(), /lot is not a trade/);
    assert.match(bad((l) => { l.venture_invoices.push({ ...l.venture_invoices[0], id: 4 }); }).join(), /duplicate number/);
    assert.match(bad((l) => { l.venture_payments[0].invoice_id = 77; }).join(), /not exported/);
    assert.match(bad((l) => { l.stock_cash[0].type = 'Gift'; }).join(), /cash rules/);
    assert.match(bad((l) => { l.venture_invoices[0].total = '999'; }).join(), /add up/);
});

test('checks.extra comparison: computed figures equal themselves, a changed total is caught', () => {
    const m = L.mapLegacy(legacy), got = L.computeExtra(m, '2026-06-01');
    assert.equal(got.ventures.invoices, 1); assert.equal(got.ventures.due, 600); assert.equal(got.ventures.overdue, 600); assert.deepEqual(got.ventures.by_status, { Overdue: 1 });
    assert.equal(got.stocks.capital, 20000); assert.equal(got.stocks.dividends_receivable, 500);
    assert.ok(L.compareExtra(got, got).every((c) => c.ok));
    const off = L.compareExtra({ ...got, stocks: { ...got.stocks, equity: got.stocks.equity + 5 } }, got);
    assert.deepEqual(off.filter((c) => !c.ok).map((c) => c.name), ['stocks.equity']);
    assert.deepEqual(L.countsOf(m).buddyMessages, 2);
});

test('firestore.rules whitelists exactly the fields the data modules write', () => {
    const rules = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    for (const [name, fields] of Object.entries(L.SHAPES)) {
        const block = rules.split(`match /${name}/{id}`)[1];
        assert.ok(block, `${name} has a rule`);
        const list = /only\(\[([^\]]*)\]\)/.exec(block)[1].split(',').map((x) => x.trim().replace(/'/g, ''));
        assert.deepEqual([...list].sort(), [...fields].sort(), name);
    }
    for (const old of ['entries', 'transfers', 'cash', 'categories', 'budgets', 'months']) assert.ok(rules.includes(`match /${old}/`), `${old} rule kept`);
    assert.ok(rules.includes("match /settings/secrets") && rules.includes('id == \'main\''));
});
