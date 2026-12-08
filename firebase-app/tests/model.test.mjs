// node --test firebase-app/tests  (made-up data)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public/js/model.js';

test('month method matches the PHP app', () => {
    assert.deepEqual(M.monthRange(2026, 11, 'official'), ['2026-10-26', '2026-11-25']);
    assert.deepEqual(M.monthRange(2026, 1, 'official'), ['2025-12-26', '2026-01-25']);
    assert.deepEqual(M.monthRange(2026, 2, 'calendar'), ['2026-02-01', '2026-02-28']);
    assert.equal(M.monthKey('2026-12-26', 'official'), '2027-01');
    assert.equal(M.monthKey('2026-12-26', 'calendar'), '2026-12');
    assert.deepEqual(M.calendarMonths('2026-10-26', '2026-12-25'), ['2026-10', '2026-11', '2026-12']);
    assert.equal(M.isDate('2026-02-30'), false);
});

const entry = { date: '2026-11-05', name: 'Rent', categoryId: '2', type: 'EXPENSE', rule: 'NEEDS', amount: 9000.1, account: 'CITY_BANK', cashType: 'WIDROWS' };

test('a row and its summary change together, and undo exactly', () => {
    assert.deepEqual(M.delta('entry', entry), { '2026-11': { 'e.05.2': 900010, 'a.CITY_BANK': -900010 } });
    assert.deepEqual(M.change('entry', entry, entry), {});
    const moved = { ...entry, date: '2026-12-01', amount: 10 };
    assert.deepEqual(M.change('entry', entry, moved), { '2026-11': { 'e.05.2': -900010, 'a.CITY_BANK': 900010 }, '2026-12': { 'e.01.2': 1000, 'a.CITY_BANK': -1000 } });
    assert.deepEqual(M.delta('transfer', { date: '2026-11-05', name: 't', from: 'CITY_BANK', to: 'DPS', amount: 5 }), { '2026-11': { 'a.CITY_BANK': -500, 'a.DPS': 500 } });
    assert.deepEqual(M.nest({ 'e.05.2': 3, 'a.X': 1 }), { e: { '05': { 2: 3 } }, a: { X: 1 } });
});

test('totals and balances from summaries', () => {
    const rows = {
        entries: [entry, { ...entry, categoryId: '34', amount: 500, account: null, cashType: null }, { date: '2026-11-01', name: 'Salary', categoryId: '1', type: 'INCOME', rule: '0', amount: 40000, account: 'CITY_BANK', cashType: 'SAVE' }],
        transfers: [{ date: '2026-11-02', name: 'to dps', from: 'CITY_BANK', to: 'DPS', amount: 1000 }],
        cash: [{ date: '2026-10-31', name: 'open', account: 'PETI', type: 'SAVE', amount: 100.55 }],
    };
    const months = M.build(rows);
    const t = M.totals(months, '2026-11-01', '2026-11-30');
    assert.equal(t.income, 40000);
    assert.equal(t.expense, 9000.1, 'unrealized loss is not spending');
    assert.deepEqual(t.expenseBy, { 2: 9000.1 });
    assert.equal(M.totals(months, '2026-11-02', '2026-11-30').income, 0);
    assert.deepEqual(M.balances(months), { CITY_BANK: 29999.9, DPS: 1000, PETI: 100.55 });
});

test('validation', () => {
    assert.equal(M.invalid('entry', entry), null);
    assert.match(M.invalid('entry', { ...entry, amount: -1 }), /amount/);
    assert.match(M.invalid('entry', { ...entry, account: 'NOPE' }), /account/);
    assert.match(M.invalid('entry', { ...entry, cashType: null }), /together/);
    assert.match(M.invalid('transfer', { date: '2026-11-02', name: 'x', from: 'DPS', to: 'DPS', amount: 1 }), /different/);
    assert.equal(M.invalid('cash', { date: '2026-11-02', name: 'x', account: 'PETI', type: 'SAVE', amount: 0 }), null);
});

test('budget: saved month first, else standing budgets', () => {
    const cats = [{ id: '2', type: 'EXPENSE', monthlyBudget: 9000 }, { id: '34', type: 'EXPENSE', monthlyBudget: 5 }, { id: '1', type: 'INCOME', monthlyBudget: 3 }];
    assert.deepEqual(M.budgetFor(null, cats), { lines: { 2: 9000 }, source: 'standing' });
    assert.deepEqual(M.budgetFor({ lines: { 2: 1 } }, cats), { lines: { 2: 1 }, source: 'saved' });
    assert.equal(M.budgetFor(null, []).source, 'none');
});
