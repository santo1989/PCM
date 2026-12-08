import test from 'node:test';
import assert from 'node:assert/strict';
import { friendlyError, routeOf, lastDays, topCategories, budgetUsed, liquid, validateExport, compareChecks } from '../public/js/logic.js';

test('auth errors are friendly', () => {
    assert.match(friendlyError({ code: 'auth/invalid-credential' }), /Wrong email or password/);
    assert.match(friendlyError({ code: 'auth/too-many-requests' }), /Too many/);
    assert.match(friendlyError({ code: 'auth/network-request-failed' }), /No connection/);
    assert.equal(friendlyError({ code: 'auth/weird', message: 'Firebase: Error (auth/weird).' }), 'Something went wrong. Please try again.');
    assert.equal(friendlyError(new Error('Enter a name.')), 'Enter a name.');
});

test('router', () => {
    assert.equal(routeOf('#/entries?x=1'), 'entries');
    assert.equal(routeOf('#/nope'), 'dashboard');
    assert.equal(routeOf(''), 'dashboard');
    assert.equal(routeOf('#/../../x'), 'dashboard');
});

test('dashboard helpers', () => {
    assert.deepEqual(lastDays({ '2026-12-06': { expense: 5 } }, '2026-12-07', 3), [{ date: '2026-12-05', expense: 0 }, { date: '2026-12-06', expense: 5 }, { date: '2026-12-07', expense: 0 }]);
    assert.deepEqual(topCategories({ 1: 5, 2: 9, 3: 1 }, [{ id: '2', name: 'Food' }], 2), [{ id: '2', name: 'Food', amount: 9 }, { id: '1', name: 'Category 1', amount: 5 }]);
    assert.deepEqual(budgetUsed({ 1: 100, 34: 50 }, { 1: 40, 34: 999 }), { budget: 100, spent: 40, pct: 40 });
    assert.equal(budgetUsed({}, { 1: 4 }).pct, null);
    const l = liquid({ CASH: 10.1, CITY_BANK: 20.2, DPS: 999 });
    assert.equal(l.total, 30.3);
    assert.deepEqual(l.list.map((a) => a.key), ['CITY_BANK', 'CASH']);
});

test('export validation and checks', () => {
    const ok = { categories: [{ id: '1' }], entries: [{ id: 'a', date: '2026-11-01', amount: 5, type: 'INCOME', categoryId: '1' }], transfers: [], cash: [], budgets: [] };
    const v = validateExport(ok);
    assert.equal(v.counts.entries, 1);
    assert.equal(v.writes, 1 + 1 + 1 + 1); // category, entry, one month summary, settings
    assert.ok(validateExport({ ...ok, cash: undefined }).error);
    assert.ok(validateExport({ ...ok, entries: [{}] }).error);
    assert.ok(validateExport([]).error);
    const rows = compareChecks({ income: 10, expense: 5, balances: { CASH: 3 } }, { income: 10, expense: 6, balances: { CASH: 3 } });
    assert.deepEqual(rows.map((r) => r.match), [true, false, true]);
});
