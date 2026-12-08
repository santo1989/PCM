import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../public/js/engine/recurring.js';
import { runDaily, LAST_RUN_KEY, targetLabel } from '../public/js/views/recurring-logic.js';

const rule = (o) => ({ id: 'r1', kind: 'income', name: 'SALARY', categoryId: '1', fromAccount: null, toAccount: null, amount: 100, dayOfMonth: 31, startDate: '2026-01-31', endDate: null, nextRunOn: '2026-01-31', lastRunOn: null, isActive: true, ...o });

test('schedule labels', () => {
    assert.equal(R.scheduleLabel({ dayOfMonth: 1 }), 'Monthly on the 1st');
    assert.equal(R.scheduleLabel({ dayOfMonth: 2 }), 'Monthly on the 2nd');
    assert.equal(R.scheduleLabel({ dayOfMonth: 13 }), 'Monthly on the 13th');
    assert.equal(R.scheduleLabel({ dayOfMonth: 31 }), 'Monthly on the 31st (or last day)');
});

test('occurrences clamp to short months', () => {
    assert.equal(R.occurrenceOnOrAfter('2026-02-01', 31), '2026-02-28');
    assert.equal(R.occurrenceAfter('2026-01-31', 31), '2026-02-28');
    assert.equal(R.occurrenceAfter('2026-12-15', 15), '2027-01-15');
    assert.equal(R.rescheduleNextRun(rule({ lastRunOn: '2026-02-28' })), '2026-03-31');
});

test('runDue catches up missed months with fixed ids and stops at the end date', () => {
    const cats = { 1: { type: 'income', rule: '0' } };
    const a = R.runDue(rule({}), cats, '2026-04-10');
    assert.deepEqual(a.entries.map((e) => e.id), ['rr1-2026-01-31', 'rr1-2026-02-28', 'rr1-2026-03-31']);
    assert.equal(a.rule.nextRunOn, '2026-04-30');
    assert.equal(a.entries[0].type, 'INCOME');
    const again = R.runDue({ ...a.rule, id: 'r1' }, cats, '2026-04-10');
    assert.equal(again.created, 0);
    const ended = R.runDue(rule({ endDate: '2026-02-28' }), cats, '2026-06-01');
    assert.equal(ended.created, 2); assert.equal(ended.rule.isActive, false);
    const t = R.runDue(rule({ kind: 'transfer', fromAccount: 'CASH', toAccount: 'DPS', categoryId: null, nextRunOn: '2026-03-31' }), cats, '2026-03-31');
    assert.deepEqual([t.transfers.length, t.entries.length, t.transfers[0].from], [1, 0, 'CASH']);
    assert.equal(R.runDue(rule({ isActive: false }), cats, '2026-06-01').created, 0);
});

test('validation', () => {
    assert.match(R.clean(rule({ kind: 'transfer', fromAccount: 'CASH', toAccount: 'CASH' })).error, /two different/);
    assert.match(R.clean(rule({ amount: 0 })).error, /at least 0.01/);
    assert.match(R.clean(rule({ endDate: '2025-01-01' })).error, /end date/);
    assert.equal(R.clean(rule({ name: ' dps ' })).rule.name, 'DPS');
});

test('daily automatic run happens once per day, and only remembers success', async () => {
    const mem = {}, storage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
    let calls = 0;
    const runDue = async (d) => { calls++; return 2; };
    assert.equal(await runDaily({ today: '2026-06-10', runDue, storage }), 2);
    assert.equal(mem[LAST_RUN_KEY], '2026-06-10');
    assert.equal(await runDaily({ today: '2026-06-10', runDue, storage }), 0);
    assert.equal(calls, 1);
    assert.equal(await runDaily({ today: '2026-06-11', runDue, storage }), 2);
    await assert.rejects(() => runDaily({ today: '2026-06-12', runDue: async () => { throw new Error('offline'); }, storage }));
    assert.equal(mem[LAST_RUN_KEY], '2026-06-11');
});

test('target labels', () => {
    assert.equal(targetLabel({ kind: 'income', categoryId: '1' }, { 1: 'SALARY' }, {}), 'SALARY');
    assert.equal(targetLabel({ kind: 'transfer', fromAccount: 'CASH', toAccount: 'DPS' }, {}, { CASH: 'Cash', DPS: 'DPS' }), 'Cash → DPS');
});
