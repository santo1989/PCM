import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/js/model.js';
import { entryRow, matchName, categoriesFor } from '../public/js/views/entries-logic.js';
import { groupBalances, transferRow, cashRow, transfersOf } from '../public/js/views/accounts-logic.js';
import { categoryRow, categoryError } from '../public/js/views/categories-logic.js';
import { budgetRows, level, standingLines, linesFromInputs } from '../public/js/views/budgets-logic.js';

const cats = [{ id: '1', name: 'Rent', type: 'EXPENSE', rule: 'NEEDS', monthlyBudget: 500 }, { id: '2', name: 'Pay', type: 'INCOME', rule: '0' }, { id: '34', name: 'Stock', type: 'EXPENSE', rule: '0', monthlyBudget: 9 }];

test('entryRow: rule from category, default direction, validates', () => {
    const r = entryRow({ date: '2026-01-05', name: 'x', type: 'EXPENSE', categoryId: '1', amount: 10, account: 'CASH' }, cats);
    assert.equal(r.rule, 'NEEDS'); assert.equal(r.cashType, 'WIDROWS'); assert.equal(M.invalid('entry', r), null);
    const i = entryRow({ date: '2026-01-05', name: 'x', type: 'INCOME', categoryId: '2', amount: 10, account: 'CASH', cashType: '' }, cats);
    assert.equal(i.cashType, 'SAVE');
    const n = entryRow({ date: '2026-01-05', name: 'x', type: 'INCOME', categoryId: '2', amount: 10, account: '', cashType: 'SAVE' }, cats);
    assert.equal(n.account, null); assert.equal(n.cashType, null);
    assert.ok(M.invalid('entry', entryRow({ date: '2026-01-05', name: 'x', type: 'EXPENSE', categoryId: '1', amount: null }, cats)));
});
test('name search and category filter', () => {
    assert.equal(matchName([{ name: 'Big Rent' }, { name: 'Food' }], ' rent ').length, 1);
    assert.equal(matchName([{ name: 'a' }], '').length, 1);
    assert.deepEqual(categoriesFor(cats, 'INCOME').map((c) => c.id), ['2']);
});
test('balances grouping', () => {
    const g = groupBalances({ CASH: 100, PETI: 50, FD: 1000, LOAN: 200, DPS: 0 }, M.LIQUID, Object.keys(M.ACCOUNTS));
    assert.equal(g.liquidTotal, 150); assert.deepEqual(g.other.map((r) => r.key), ['FD']); assert.deepEqual(g.debts.map((r) => r.key), ['LOAN']);
});
test('transfer / cash rows validate; account filter', () => {
    assert.equal(M.invalid('transfer', transferRow({ date: '2026-01-01', name: 't', from: 'CASH', to: 'DBBL', amount: 5 })), null);
    assert.ok(M.invalid('transfer', transferRow({ date: '2026-01-01', name: 't', from: 'CASH', to: 'CASH', amount: 5 })));
    assert.equal(M.invalid('cash', cashRow({ date: '2026-01-01', name: 'c', account: 'CASH', type: 'SAVE', amount: 5 })), null);
    assert.equal(transfersOf([{ from: 'CASH', to: 'DBBL' }, { from: 'FD', to: 'DPS' }], 'DBBL').length, 1);
});
test('categoryRow: income drops rule and budget', () => {
    assert.deepEqual(categoryRow({ name: ' A ', type: 'INCOME', rule: 'NEEDS', monthlyBudget: 5 }), { name: 'A', type: 'INCOME', rule: '0', monthlyBudget: null });
    assert.equal(categoryRow({ name: 'A', type: 'EXPENSE', rule: 'WANTS', monthlyBudget: '' }).monthlyBudget, null);
    assert.ok(categoryError(categoryRow({ name: ' ', type: 'EXPENSE' })));
});
test('budget rows, thresholds, standing', () => {
    assert.deepEqual([79, 80, 99, 100].map(level), ['success', 'warning', 'warning', 'danger']);
    const rows = budgetRows(cats, { 1: 500 }, { 1: 450 }, M.NOT_SPENDING);
    assert.equal(rows.length, 1); assert.equal(rows[0].pct, 90); assert.equal(rows[0].level, 'warning');
    assert.equal(budgetRows(cats, {}, { 1: 5 }, M.NOT_SPENDING)[0].level, 'danger');
    assert.deepEqual(standingLines(cats, M.NOT_SPENDING), { 1: 500 });
    assert.deepEqual(linesFromInputs({ 1: '', 2: 7 }), { 1: '', 2: 7 });
});
