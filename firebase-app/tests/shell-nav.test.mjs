import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { GROUPS, BOTTOM, QUICK_ADD, ROUTES as NAV_ROUTES, hrefOf, isActive, titleOf } from '../public/js/nav.js';
import { parseHash, routeOf, ROUTES } from '../public/js/logic.js';
import { presets, yearRange, budgetRows, budgetAlerts, barClass, searchPages, searchEntries, greeting, monthRow, ruleTotals, topShare, savingsRate } from '../public/js/shell/calc.js';

test('menu matches the Laravel navigation.php', () => {
    assert.deepEqual(GROUPS.map((g) => g.label), ['Overview', 'Money', 'Reports']);
    assert.deepEqual(GROUPS[1].items.map((i) => i.label), ['Income & Expenses', 'Cash & Accounts', 'Recurring', 'Stock Portfolio', 'Freelance & Business', 'Categories & Budgets', 'Budgets']);
    assert.equal(GROUPS[2].items.length, 11);
    assert.deepEqual(BOTTOM.map((i) => i.label), ['Home', 'Expenses', 'Cash', 'Reports']);
    assert.equal(QUICK_ADD.length, 5);
    assert.ok(GROUPS.flatMap((g) => g.items).every((i) => /^bi-/.test(i.icon)));
});

test('ROUTES follow nav.js and cover every required route name', () => {
    assert.equal(ROUTES, NAV_ROUTES);
    for (const r of ['dashboard', 'entries', 'accounts', 'recurring', 'stocks', 'stock-analysis', 'stock-upload', 'ventures', 'categories', 'budgets', 'analytics', 'financial-analysis', 'budget-projection',
        'yearly-report', 'income-expense', 'monthly-report', 'monthly-invest', 'interactive-dashboard', 'cost-optimisation', 'predictive-budget', 'bi-report', 'import', 'settings']) assert.ok(ROUTES.includes(r), r);
    assert.equal(new Set(ROUTES).size, ROUTES.length);
});

test('every existing view file is a known route (a view dropped in views/ must be reachable)', () => {
    // A page is a file that exports render(); helpers (-logic, -data, -ui…) live next to the pages.
    const dir = new URL('../public/js/views/', import.meta.url);
    const views = readdirSync(dir).filter((f) => f.endsWith('.js') && /exports+(asyncs+)?functions+render/.test(readFileSync(new URL(f, dir), 'utf8'))).map((f) => f.slice(0, -3));
    for (const v of views) assert.ok(ROUTES.includes(v), `${v}.js has no route in nav.js`);
});

test('hash parsing: name, query params, unknown routes', () => {
    assert.deepEqual(parseHash('#/entries?account=CASH&open=entry'), { name: 'entries', params: { account: 'CASH', open: 'entry' } });
    assert.deepEqual(parseHash('#/budgets'), { name: 'budgets', params: {} });
    assert.deepEqual(parseHash('#/stock-analysis?x=a%20b'), { name: 'stock-analysis', params: { x: 'a b' } });
    assert.deepEqual(parseHash('#/entries?q=a?b'), { name: 'entries', params: { q: 'a?b' } });
    assert.deepEqual(parseHash(''), { name: 'dashboard', params: {} });
    assert.equal(routeOf('#/nope?x=1'), 'dashboard');
    assert.equal(routeOf('#/../x'), 'dashboard');
});

test('links and active state', () => {
    assert.equal(hrefOf(QUICK_ADD[0]), '#/entries?open=entry');
    assert.equal(hrefOf({ route: 'budgets' }), '#/budgets');
    const stocks = GROUPS[1].items.find((i) => i.route === 'stocks');
    assert.ok(isActive(stocks, 'stock-upload') && !isActive(stocks, 'entries'));
    assert.equal(titleOf('settings'), 'Settings');
    assert.equal(titleOf('entries'), 'Income & Expenses');
});

test('date presets, regular months', () => {
    const p = Object.fromEntries(presets('calendar', '2026-12-07', null).map((x) => [x.label, [x.from, x.to]]));
    assert.deepEqual(p['This month'], ['2026-12-01', '2026-12-07']);
    assert.deepEqual(p['Last month'], ['2026-11-01', '2026-11-30']);
    assert.deepEqual(p['Last 3 months'], ['2026-10-01', '2026-12-07']);
    assert.deepEqual(p['This year'], ['2026-01-01', '2026-12-07']);
    assert.deepEqual(p['Last 12 months'], ['2026-01-01', '2026-12-07']);
    assert.deepEqual(p['All time'], ['2021-12-07', '2026-12-07']);
    assert.deepEqual(presets('calendar', '2026-12-07', '2024-03-02').at(-1), { label: 'All time', from: '2024-03-02', to: '2026-12-07' });
});

test('date presets, official 26-25 months', () => {
    const p = Object.fromEntries(presets('official', '2026-12-27', null).map((x) => [x.label, [x.from, x.to]]));
    assert.deepEqual(p['This month'], ['2026-12-26', '2026-12-27']); // 27 Dec already belongs to January
    const q = Object.fromEntries(presets('official', '2026-12-07', null).map((x) => [x.label, [x.from, x.to]]));
    assert.deepEqual(q['This month'], ['2026-11-26', '2026-12-07']);
    assert.deepEqual(q['Last month'], ['2026-10-26', '2026-11-25']);
    assert.deepEqual(q['This year'], ['2025-12-26', '2026-12-07']);
    assert.deepEqual(yearRange(2026, 'official'), ['2025-12-26', '2026-12-25']);
    assert.deepEqual(yearRange(2026, 'calendar'), ['2026-01-01', '2026-12-31']);
});

test('budget rows, alerts at 80 percent, bar colours', () => {
    const cats = [{ id: '1', name: 'Rent' }, { id: '2', name: 'Food' }, { id: '3', name: 'Fun' }, { id: '34', name: 'Stock' }];
    const rows = budgetRows({ 1: 1000, 2: 500, 3: 200, 34: 50, 9: 0 }, { 1: 1000, 2: 400, 3: 50, 34: 99 }, cats);
    assert.deepEqual(rows.map((r) => [r.name, r.percent, r.remaining]), [['Rent', 100, 0], ['Food', 80, 100], ['Fun', 25, 150]]);
    assert.deepEqual(budgetAlerts(rows).map((r) => r.name), ['Rent', 'Food']);
    assert.equal(budgetAlerts(budgetRows({ 2: 500 }, { 2: 399 }, cats)).length, 1); // 79.8 % rounds to 80: counted like PHP round()
    assert.deepEqual(budgetRows({ 2: 500 }, { 2: 394 }, cats)[0].percent, 79);
    assert.deepEqual(budgetAlerts(budgetRows({ 2: 500 }, { 2: 394 }, cats)), []);
    assert.deepEqual([barClass(50), barClass(80), barClass(100), barClass(130)], ['bg-success', 'bg-warning', 'bg-danger', 'bg-danger']);
    assert.equal(budgetRows({ 2: 100 }, {}, cats)[0].spent, 0);
});

test('search: pages by label, entries only from the given pool, newest first', () => {
    assert.ok(searchPages('cash').some((p) => p.route === 'accounts'));
    assert.deepEqual(searchPages(' '), []);
    const pool = [{ id: 1, name: 'Rent Dec', date: '2026-12-01' }, { id: 2, name: 'rent Nov', date: '2026-11-01' }, { id: 3, name: 'Food', date: '2026-12-02' }];
    assert.deepEqual(searchEntries(pool, 'RENT').map((e) => e.id), [1, 2]);
    assert.deepEqual(searchEntries(pool, 'r'), []); // one letter: no search
    assert.equal(searchEntries(pool, 'rent', 1).length, 1);
});

test('dashboard maths', () => {
    assert.deepEqual([4, 5, 11, 12, 17, 18, 23].map(greeting), ['Good evening', 'Good morning', 'Good morning', 'Good afternoon', 'Good afternoon', 'Good evening', 'Good evening']);
    const cats = [{ id: '1', rule: '0' }, { id: '2', rule: 'NEEDS' }, { id: '3', rule: 'WANTS' }, { id: '4', rule: 'SAVINGS' }];
    assert.deepEqual(ruleTotals({ 2: 10, 3: 5, 4: 1, 9: 7 }, cats), { NEEDS: 10, WANTS: 5, SAVINGS: 1 });
    const r = monthRow({ income: 1000, expense: 16, incomeBy: { 1: 1000 }, expenseBy: { 2: 10, 3: 5, 4: 1 } }, cats);
    assert.deepEqual([r.needs, r.wants, r.savings, r.spentNeeds, r.spentWants, r.spentSavings], [500, 300, 200, 10, 5, 1]);
    assert.deepEqual(topShare({ 2: 30, 3: 10 }, [{ id: '2', name: 'Food' }], 40, 1), [{ id: '2', name: 'Food', amount: 30, percent: 75 }]);
    assert.equal(savingsRate(1000, 750), 25);
    assert.equal(savingsRate(0, 5), 0);
});
