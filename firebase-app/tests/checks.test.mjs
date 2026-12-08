import test from 'node:test';
import assert from 'node:assert/strict';
import { compareChecks, validateExport } from '../public/js/logic.js';

test('import check covers accounts on either side, missing = 0', () => {
    const rows = compareChecks({ income: 10, expense: 5, balances: { CITY_BANK: 3 } }, { income: 10, expense: 5, balances: { CITY_BANK: 3, DBBL: 0, PBL: 7 } });
    assert.deepEqual(rows.map((r) => [r.label, r.match]), [['Total income', true], ['Total spending', true], ['City Bank', true], ['Dutch Bangla Bank', true], ['Prime Bank Ltd', false]]);
    assert.deepEqual(compareChecks(undefined, { income: 1, expense: 1, balances: {} }), []);
});

test('export shape', () => {
    assert.match(validateExport([]).error, /JSON object/);
    assert.equal(validateExport({ categories: [], entries: [{ id: 'e1', date: '2026-01-01' }], transfers: [], cash: [], budgets: [] }).rows, 1);
});
