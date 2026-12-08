import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/js/model.js';
import { fmtDate, serial, rankedAccounts, mergeStreams, budgetMonth, budgetInsights, summarize, ledgerRows, filterLedger, parseMonthKey, n0 } from '../public/js/views/money-logic.js';
import { createRows, breakdown, filterEntries, editRow } from '../public/js/views/entries-logic.js';
import { filterCategories, categoryError, applyLines } from '../public/js/views/categories-logic.js';
import { suggestedLines, barClass } from '../public/js/views/budgets-logic.js';

const cats = [{ id: '1', name: 'Salary', type: 'INCOME', rule: '0' }, { id: '2', name: 'Rent', type: 'EXPENSE', rule: 'NEEDS', monthlyBudget: 500 }, { id: '3', name: 'Food', type: 'EXPENSE', rule: 'WANTS' }];

test('formats', () => {
    assert.equal(fmtDate('2026-01-05'), '05-Jan-2026'); assert.equal(serial('e12', 0), '12'); assert.equal(serial('abc', 3), '4'); assert.equal(n0(1234.6), '1,235');
    assert.equal(rankedAccounts(['DBBL', 'DBBL', 'CASH'])[0], 'DBBL'); assert.equal(parseMonthKey('2026-13'), null); assert.deepEqual(parseMonthKey('2026-02'), { y: 2026, m: 2 });
});
test('createRows skips empty amounts, reports row errors, uppercases names', () => {
    const base = { date: '2026-01-05', categoryId: '2', name: 'rent', amountText: '100', amount: 100, cashType: 'WIDROWS', account: 'CASH' };
    const r = createRows([base, { ...base, amountText: '', amount: null }, { ...base, categoryId: '' }], cats);
    assert.equal(r.rows.length, 1); assert.equal(r.rows[0].row.name, 'RENT'); assert.equal(r.rows[0].row.rule, 'NEEDS'); assert.equal(r.rows[0].row.type, 'EXPENSE');
    assert.deepEqual(r.errors, ['Row 3: Choose a category.']);
    assert.equal(createRows([{ ...base, amountText: '' }], cats).errors.length, 1);
    assert.equal(createRows([{ ...base, account: '' }], cats).rows[0].row.cashType, null);
});
test('editRow keeps client, follows category type', () => {
    const r = editRow({ id: 'x', type: 'EXPENSE', client: 'C' }, { date: '2026-01-05', categoryId: '1', name: 'pay', amount: 5, account: '', cashType: '' }, cats);
    assert.equal(r.type, 'INCOME'); assert.equal(r.client, 'C'); assert.equal(r.id, 'x');
});
test('breakdown and filters', () => {
    assert.deepEqual(breakdown({ 2: 50, 3: 70, 1: 0 }, cats), [{ name: 'Food', amount: 70 }, { name: 'Rent', amount: 50 }]);
    assert.equal(filterEntries([{ type: 'INCOME', name: 'A' }, { type: 'EXPENSE', name: 'ab' }], { types: ['EXPENSE'], name: 'A' }).length, 1);
});
test('mergeStreams never leaves a gap', () => {
    const a = { rows: [{ id: 'a1', date: '2026-03-10' }, { id: 'a2', date: '2026-03-01' }], more: true };
    const b = { rows: [{ id: 'b1', date: '2026-03-05' }], more: false };
    const m = mergeStreams([a, b]);
    assert.deepEqual(m.rows.map((r) => r.id), ['a1', 'b1', 'a2']); assert.equal(m.more, true); assert.deepEqual(m.advance, [a]);
    const c = { rows: [{ id: 'c', date: '2026-03-20' }, { id: 'c2', date: '2026-02-01' }], more: true, last: { date: '2026-02-01' } };
    const m2 = mergeStreams([a, c]);
    assert.deepEqual(m2.rows.map((r) => r.id), ['c', 'a1', 'a2']); assert.deepEqual(m2.advance, [a]);
    assert.equal(mergeStreams([b]).more, false);
});
test('account summary and ledger rows', () => {
    const s = summarize({ CASH: 100, PETI: 10, MOBILE_BKASH: 5, DBBL: 50, CREDITCARD: -20, LOAN: 30, MYLOAN: -40 });
    assert.equal(s.total, 145); assert.equal(s.hands, 135);
    const rows = ledgerRows({ cash: [{ id: 'c', date: '2026-01-02', name: 'x', account: 'CASH', type: 'SAVE', amount: 5 }], transfers: [{ id: 't', date: '2026-01-03', name: 'y', from: 'CASH', to: 'DBBL', amount: 7 }], entries: [{ id: 'e', date: '2026-01-01', name: 'z', account: null }, { id: 'e2', date: '2026-01-01', name: 'w', account: 'CASH', cashType: 'WIDROWS', amount: 1 }] });
    assert.equal(rows.length, 4); assert.equal(rows.filter((r) => r.kind === 'transfer').map((r) => r.type).sort().join(), 'SAVE,WIDROWS');
    assert.equal(filterLedger(rows, { types: ['SAVE'], rules: ['DBBL'] }).length, 1); assert.equal(filterLedger(rows, { name: 'W' }).length, 1);
});
test('categories: filter, validation, apply budgets', () => {
    assert.equal(filterCategories(cats, { search: 'ren' }).length, 1); assert.equal(filterCategories(cats, { types: ['INCOME'] }).length, 1);
    assert.ok(categoryError({ name: 'ab', type: 'EXPENSE' })); assert.equal(categoryError({ name: 'abc', type: 'EXPENSE' }), null);
    assert.deepEqual(applyLines(cats, { 2: 900, 1: 5, 3: 0 }).map((c) => [c.id, c.monthlyBudget]), [['2', 900]]);
});
test('budgetMonth rows, totals, pace', () => {
    const plan = { rows: [{ category_id: '3', budget: 200, forecast: 210, lo: 150, hi: 260 }], income: 1000, income_source: 'actual', spend_cap: 700, gap: 0 };
    const d = budgetMonth({ month: { y: 2026, m: 1 }, mode: 'calendar', today: '2026-01-11', cats, lines: { 2: 500 }, source: 'saved', plan, expenseBy: { 2: 250 } });
    assert.equal(d.days, 31); assert.equal(d.days_elapsed, 11); assert.equal(d.is_current, true);
    assert.deepEqual(d.rows.map((r) => r.name), ['Rent', 'Food']); assert.equal(d.rows[0].used_percent, 50); assert.equal(d.total_budget, 500); assert.equal(d.total_suggested, 200);
    assert.equal(d.rows[0].projected, Math.round(250 / 11 * 31 * 100) / 100);
    assert.deepEqual(suggestedLines(d.rows), { 3: 200 }); assert.equal(barClass(null), 'bg-secondary'); assert.equal(barClass(85), 'bg-warning');
    const f = budgetMonth({ month: { y: 2026, m: 3 }, mode: 'calendar', today: '2026-01-11', cats, lines: {}, source: 'none', plan, expenseBy: {} });
    assert.equal(f.is_future, true); assert.equal(f.days_elapsed, 0);
});
test('budgetInsights wording', () => {
    const r = budgetInsights({ limit: 700, over_limit: 50, rows: [{ budget: 100, gap: -30, unusual: true }], cuts: [{ name: 'Food', amount: 30 }] });
    assert.match(r.insights[0], /50 over the 70% of salary limit \(700\)/); assert.equal(r.actions[0], 'Cut Food by about 30.');
    assert.equal(budgetInsights({ limit: 0, over_limit: 0, rows: [], cuts: [] }).insights[0], 'Not enough budget or spending data for this month yet.');
});
