import test from 'node:test';
import assert from 'node:assert/strict';
import * as V from '../public/js/engine/ventures.js';
import * as L from '../public/js/views/ventures-logic.js';

const inv = (o) => ({ id: 'a', venture: 'freelance', type: 'Bill', number: '2026-05-001', client: 'ACME', date: '2026-05-01', dueDate: '2026-05-16', items: [{ description: 'x', period: '', qty: 2, rate: 500 }], total: 1000, payments: [], ...o });

test('numbers, totals and status', () => {
    assert.equal(V.nextNumber('2026-06-10', ['2026-05-003', '2025-01-009', 'x']), '2026-06-004');
    assert.equal(V.nextNumber('2027-01-02', ['2026-05-003']), '2027-01-001');
    assert.equal(V.itemsTotal([{ qty: 2, rate: 500 }, { qty: 1, rate: -100 }]), 900);
    assert.equal(V.status(1000, 1000, null, '2026-06-01'), 'Paid');
    assert.equal(V.status(1000, 0, '2026-05-16', '2026-06-01'), 'Overdue');
    assert.equal(V.status(1000, 400, '2026-07-01', '2026-06-01'), 'Partly paid');
    assert.equal(V.status(1000, 0, null, '2026-06-01'), 'Due');
});

test('invoices with status and due by client', () => {
    const list = V.withStatus([inv({}), inv({ id: 'b', number: '2026-05-002', client: 'ZED', date: '2026-05-02', total: 300, items: [{ qty: 1, rate: 300 }], payments: [{ amount: 300 }] }),
        inv({ id: 'c', number: '2026-05-003', total: 500, items: [{ qty: 1, rate: 500 }], payments: [{ amount: 200 }], dueDate: '2026-08-01', date: '2026-05-03' })], '2026-06-01');
    assert.deepEqual(list.map((i) => [i.invoice.id, i.status, i.due]), [['c', 'Partly paid', 300], ['b', 'Paid', 0], ['a', 'Overdue', 1000]]);
    assert.deepEqual(V.dueByClient(list), [{ client: 'ACME', due: 1300, overdue: 1000, invoices: 2 }]);
    assert.equal(V.withStatus([inv({}), inv({ id: 'z', venture: 'augusta' })], '2026-06-01', 'augusta').length, 1);
});

test('reminders and months', () => {
    assert.equal(V.addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(V.addMonths('2026-05-10', 12), '2027-05-10');
    const s = [{ id: 1, isActive: true, nextDue: '2026-06-20', remindDays: 15 }, { id: 2, isActive: true, nextDue: '2026-08-01', remindDays: 15 }, { id: 3, isActive: false, nextDue: '2026-06-02', remindDays: 15 }];
    assert.deepEqual(V.dueSchedules(s, '2026-06-10').map((x) => x.id), [1]);
});

test('validation', () => {
    assert.match(V.cleanInvoice(inv({ number: '' }), []).error, /number/);
    assert.match(V.cleanInvoice(inv({}), ['2026-05-001']).error, /already used/);
    assert.match(V.cleanInvoice(inv({ dueDate: '2026-04-01' }), []).error, /due date/);
    assert.match(V.cleanInvoice(inv({ items: [] }), []).error, /at least one line/);
    const ok = V.cleanInvoice(inv({ client: ' acme ' }), []);
    assert.equal(ok.invoice.client, 'ACME');
    assert.equal(ok.invoice.total, 1000);
    assert.match(V.cleanSchedule({ venture: 'freelance', client: 'a', title: 't', amount: 0, everyMonths: 12, nextDue: '2026-01-01', remindDays: 5 }).error, /Amount/);
    assert.match(V.cleanPayment({ date: '2026-01-01', amount: 0 }).error, /more than 0/);
});

const rows = [{ date: '2026-01-05', kind: 'income', amount: 1000, client: 'ACME' }, { date: '2025-12-01', kind: 'income', amount: 500, client: 'ZED' }, { date: '2026-02-01', kind: 'cost', amount: 300, client: null }, { date: '2026-02-03', kind: 'cost', amount: 100, client: 'ACME' }];
test('ledger summary and advice', () => {
    const s = V.summarize(rows);
    assert.equal(s.total.income, 1500); assert.equal(s.total.profit, 1100);
    assert.deepEqual(s.clients.map((c) => c.client), ['ACME', 'ZED', 'Not tagged']);
    assert.deepEqual(s.years.map((y) => y.year), ['2026', '2025']);
    const a = V.advice('Freelance', s, [{ client: 'ACME', due: 1000, overdue: 1000 }], [['ACME', '2026-07-01', 800]], '2026');
    assert.equal(a.metrics.overdue, 1000);
    assert.ok(!JSON.stringify(a.metrics).includes('ACME'), 'AI metrics hold aliases, not client names');
    assert.ok(a.template.actions.includes('Chase the 1,000 overdue before sending new bills.'));
    assert.equal(a.aliases['Client 1'], 'ACME');
});

test('page helpers', () => {
    assert.equal(L.rel('2026-06-13', '2026-06-10'), 'in 3 days');
    assert.equal(L.rel('2026-06-08', '2026-06-10'), '2 days ago');
    assert.equal(L.everyLabel(12), 'year'); assert.equal(L.everyLabel(36), '3 years'); assert.equal(L.everyLabel(3), '3 months');
    assert.equal(L.lineMoney(-500), '− 500.00 TK');
    assert.equal(L.printDate('2026-05-07'), 'MAY 07, 2026');
    const d = L.draft({ schedule: { id: 's1', venture: 'augusta', client: 'ACME', billTo: 'x', nextDue: '2026-07-01', items: [{ description: 'Hosting', period: '', qty: 1, rate: 800 }] }, today: '2026-06-10', number: '2026-06-001' });
    assert.deepEqual([d.venture, d.dueDate, d.scheduleId, d.type, d.notes], ['augusta', '2026-07-01', 's1', 'Bill', 'Tax is not applicable']);
    assert.equal(L.draft({ today: '2026-06-10', number: 'n' }).dueDate, '2026-06-25');
});
