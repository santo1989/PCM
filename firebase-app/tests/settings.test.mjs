// Dashboard widgets and the Buddy help map (the settings / dashboard / import views are DOM + Firebase and are checked by node --check and in the browser).
import test from 'node:test';
import assert from 'node:assert/strict';
import { insightsFor, previousPeriod, upcoming } from '../public/js/views/dashboard-logic.js';
import { search, HELP } from '../public/js/buddy/help.js';

test('insights follow InsightEngine::forPeriod', () => {
    assert.equal(insightsFor({ income: 0, expense: 0, days: 30 })[0].message, 'No transactions recorded for this period yet.');
    const i = insightsFor({ income: 1000, expense: 700, prevExpense: 500, days: 30, expenseBy: { 3: 400, 4: 300 }, names: { 3: 'FOOD' } });
    assert.deepEqual(i.map((x) => x.type), ['success', 'warning', 'info']);
    assert.equal(i[0].message, 'Savings rate is 30.0% — comfortably above the healthy 20% target.');
    assert.equal(i[1].message, 'Expenses are up 40.0% compared to the previous 30-day period.');
    assert.equal(i[2].message, 'FOOD is the biggest expense category, making up 57% of spending this period.');
    assert.equal(insightsFor({ income: 100, expense: 150, days: 30 })[0].type, 'danger');
    assert.equal(insightsFor({ income: 100, expense: 95, days: 30 })[0].type, 'warning');
});

test('previous period and upcoming rules', () => {
    assert.deepEqual(previousPeriod('2026-12-01', '2026-12-31'), { days: 31, from: '2026-10-31', to: '2026-11-30' });
    const r = [{ id: 1, isActive: true, nextRunOn: '2026-07-05' }, { id: 2, isActive: false, nextRunOn: '2026-07-01' }, { id: 3, isActive: true, nextRunOn: '2026-07-02' }, { id: 4, isActive: true, nextRunOn: null }];
    assert.deepEqual(upcoming(r).map((x) => x.id), [3, 1]);
});

test('help map is searchable and says what it is', () => {
    assert.ok(HELP.length >= 10);
    assert.ok(search('how do I print an invoice').code.some((c) => c.title === 'Invoice, bill and cash memo'));
    assert.ok(search('recurring rules run due').pages.some((p) => p.label === 'Recurring'));
    assert.deepEqual(search('zzzqqq').code, []);
});
