import test from 'node:test';
import assert from 'node:assert/strict';
import { unknownNumbers, parse, explain, prompt, metricsKey } from '../public/js/ai/explain.js';
import * as M from '../public/js/model.js';
import * as L from '../public/js/views/reports-a-logic.js';

// ---------- ai/explain.js ----------
test('unknownNumbers: known, rounded, percent-of-ratio, thousands separators, units', () => {
    const m = { income: 12345, ratio: 0.25, within_7_days: 3, date: '2026-01-05' };
    assert.deepEqual(unknownNumbers('Income was 12,345 (about 12,346) and 25% kept; 3 items on 2026-01-05.', m), []);
    assert.deepEqual(unknownNumbers('You spent 99,999 and 2k more', m), ['99,999', '2k']);
    assert.deepEqual(unknownNumbers('Roughly 12 lakh', { x: 1200000 }), []);
});
test('parse: strips code fences, needs 3 insights and 1 action', () => {
    const ok = '```json\n{"insights":["a","b","c","d","e","f"],"actions":["x","y","z","w"]}\n```';
    const r = parse(ok);
    assert.equal(r.insights.length, 5); assert.equal(r.actions.length, 3);
    assert.throws(() => parse('{"insights":["a"],"actions":["x"]}'));
    assert.throws(() => parse('not json'));
});
const tpl = { insights: ['t1', 't2', 't3'], actions: ['t-act'] };
const reply = (obj) => async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }) });
test('explain: no key -> template; checked AI answer used; invented number rejected; HTTP error falls back', async () => {
    assert.equal((await explain('p', { a: 5 }, tpl, {})).source, 'template');
    const good = await explain('p', { total: 1500 }, tpl, { key: 'k', fetchImpl: reply({ insights: ['Total is 1,500.', 'b', 'c'], actions: ['d'] }) });
    assert.equal(good.source, 'gemini'); assert.equal(good.model, 'gemini-2.5-flash-lite');
    const bad = await explain('p', { total: 1500 }, tpl, { key: 'k', fetchImpl: reply({ insights: ['Total is 9,876.', 'b', 'c'], actions: ['d'] }) });
    assert.equal(bad.source, 'template'); assert.match(bad.rejected, /numbers not in the data: 9,876/);
    let calls = 0; const down = async () => { calls++; return { ok: false, status: 429 }; };
    const e = await explain('p', {}, tpl, { key: 'k', fetchImpl: down, timeout: 50 });
    assert.equal(e.source, 'template'); assert.equal(e.rejected, 'provider error'); assert.equal(calls, 3);
});
test('explain sends the key in a header, never in the URL, and only the metrics', async () => {
    let seen;
    await explain('rep', { only: 7 }, tpl, { key: 'SECRET', fetchImpl: async (url, o) => { seen = { url, o }; return { ok: false, status: 500 }; }, timeout: 50 });
    assert.ok(!seen.url.includes('SECRET')); assert.equal(seen.o.headers['x-goog-api-key'], 'SECRET'); assert.match(seen.o.body, /only[^0-9]+7/);
    assert.ok(prompt('rep', { only: 7 }).includes('Report: rep'));
    assert.equal(metricsKey('abc', { a: 1 }), metricsKey('abc', { a: 1 })); assert.notEqual(metricsKey('abc', { a: 1 }), metricsKey('abc', { a: 2 }));
});

// ---------- reports-a-logic.js ----------
const cats = [{ id: '1', name: 'Salary', type: 'INCOME', rule: '0' }, { id: '2', name: 'Rent', type: 'EXPENSE', rule: 'NEEDS' }, { id: '3', name: 'Fun', type: 'EXPENSE', rule: 'WANTS' }, { id: '34', name: 'Loss', type: 'EXPENSE', rule: '0' }];
const rows = { entries: [
    { id: 'a', date: '2026-01-05', type: 'INCOME', categoryId: '1', amount: 1000, rule: '0' }, { id: 'b', date: '2026-01-10', type: 'EXPENSE', categoryId: '2', amount: 300, rule: 'NEEDS' },
    { id: 'c', date: '2026-02-03', type: 'INCOME', categoryId: '1', amount: 1000, rule: '0' }, { id: 'd', date: '2026-02-12', type: 'EXPENSE', categoryId: '3', amount: 200, rule: 'WANTS' },
    { id: 'e', date: '2026-02-20', type: 'EXPENSE', categoryId: '34', amount: 50, rule: '0' }], transfers: [], cash: [] };
const months = M.build(rows), cs = L.ledger(months, 'calendar');

test('yearlyData: one row per month, category 34 included like the PHP, rule buckets, per-year split', () => {
    const d = L.yearlyData(cs, cats, 'calendar', '2026-01-01', '2026-02-28');
    assert.deepEqual(d.map((x) => x.label), ['January', 'February']);
    assert.equal(d[1].expense, 250); assert.equal(d[0].thisMonthneeds, 300); assert.equal(d[1].thisMonthwants, 200);
    assert.deepEqual(Object.keys(d[1].expenseByCategory), ['Fun', 'Loss']); assert.equal(d[0].needs, 500);
    assert.equal(d[0].years[2026].rangeStart, '2026-01-01');
    const a = L.yearlyAnalysis(d, cs, '2026-01-01', '2026-02-28');
    assert.equal(a.netTotal, 1450); assert.equal(a.bestIncomeMonth, 'January'); assert.equal(a.highestExpenseMonth, 'January'); assert.equal(a.lowestExpenseMonth, 'February');
    assert.equal(a.prevRangeEnd, '2025-12-31'); assert.equal(a.incomeYoyChange, null);
});
test('yearlyData official month method: 26th belongs to the next month, range clipped', () => {
    const o = [{ id: 'x', date: '2026-01-27', type: 'EXPENSE', categoryId: '2', amount: 10 }, { id: 'y', date: '2026-02-20', type: 'EXPENSE', categoryId: '2', amount: 5 }];
    const c = L.ledger(M.build({ entries: o, transfers: [], cash: [] }), 'official');
    const d = L.yearlyData(c, cats, 'official', '2026-01-26', '2026-02-25');
    assert.deepEqual(d.map((x) => x.label), ['February']); assert.equal(d[0].expense, 15);
});
test('date helpers and number_format', () => {
    assert.equal(L.nf(1234.5), '1,234.50'); assert.equal(L.nf(-0.001), '0.00'); assert.equal(L.nf(2.5, 0), '3');
    assert.equal(L.subYear('2024-02-29'), '2023-03-01'); assert.equal(L.subYear('2024-02-29', true), '2023-02-28');
    assert.equal(L.diffMonths('2025-01-31', '2025-03-30'), 1); assert.equal(L.addDays('2026-03-01', -1), '2026-02-28');
});
test('monthlyReport: totals, rule split, top saving category vs previous period', () => {
    const r = L.monthlyReport(cs, cats, 'calendar', '2026-02-01', '2026-02-28');
    assert.equal(r.periodExpense, 250); assert.equal(r.wants, 200); assert.equal(r.needs, 0); assert.equal(r.analysis.prevExpense, 300);
    assert.equal(r.analysis.topSavingCategory, null); assert.equal(r.analysis.topExpenseCategory[0], '3');
    assert.equal(r.analysis.dayOfWeekData.length, 7);
});
test('incomeAllocation: 70/20/10 targets and net INVESTMENT flow per month', () => {
    const a = L.incomeAllocation(cs, cats, 'calendar', '2026-01-01', '2026-02-28', [{ date: '2026-01-15', amount: 80 }, { date: '2026-01-20', amount: -30 }]);
    assert.equal(a.months['2026-01'].actual.invest, 50); assert.equal(a.months['2026-01'].target.invest, 100); assert.equal(a.months['2026-01'].actual.needs, 300);
    assert.equal(a.total.salary, 2000); assert.equal(Math.round(a.total.target.needs), 700);
});
test('sheetData / sheetAdvice: pairs, difference, hand-cash net and the advice sentences', () => {
    const c = [...cats, { id: '5', name: 'BANK INTEREST', type: 'INCOME', rule: '0' }, { id: '6', name: 'ZAKAT 2.5%', type: 'EXPENSE', rule: '0' }];
    const hc = [{ date: '2026-01-05', account: 'CASH', sign: 1, amount: 700 }, { date: '2026-01-06', account: 'CASH', sign: -1, amount: 100 }];
    const s = L.sheetData(cs, c, hc, 'calendar', 'all');
    assert.equal(s.year, 'all'); assert.deepEqual(Object.keys(s.periods), ['2026']);
    assert.equal(s.groups[0].label, 'Main income / living costs'); assert.equal(s.groups[0].months[2026], 2000 - 550);
    assert.equal(s.rules[0].months[2026], 600);
    assert.equal(s.advice.metrics.added_to_hand_cash_accounts, 600);
    assert.match(s.advice.template.insights[0], /^For all years: income 2,000, expenses 550, difference 1,450 \(72\.5% of income kept\)\.$/);
    assert.equal(L.sheetData(cs, c, hc, 'calendar', 2026).year, 2026); assert.equal(L.sheetData(cs, c, hc, 'calendar', 1999).year, 'all');
});
test('livePace / anomalies / costOptimisation', () => {
    const e = []; for (let m = 1; m <= 6; m++) e.push({ id: `r${m}`, date: `2026-0${m}-10`, type: 'EXPENSE', categoryId: '3', amount: 310 });
    e.push({ id: 'z', date: '2026-07-04', type: 'EXPENSE', categoryId: '3', amount: 900 }, { id: 'z2', date: '2026-07-20', type: 'EXPENSE', categoryId: '3', amount: 1000 });
    const c = L.ledger(M.build({ entries: e, transfers: [], cash: [] }), 'calendar');
    const co = L.costOptimisation(c, cats, 'calendar', '2026-07-10', '2026-07-10');
    assert.equal(co.paceRows.length, 1); assert.equal(co.paceRows[0].days_elapsed, 10); assert.equal(co.paceRows[0].category_name, 'Fun');
    assert.ok(co.paceRows[0].variance_percent > 1000); assert.equal(Math.round(co.paceRows[0].month_to_date), 1900);
    assert.equal(co.suggestions.length, 1); assert.match(co.suggestions[0].suggestion, /^Fun is running \d+% above its typical month/);
});
test('historyColumns: all-time average and the date-range average', () => {
    const c1 = L.historyColumns(cs, 'calendar', '2026-03-15', null, null, null);
    assert.equal(c1.months, 2); assert.match(c1.label, /^All Time: Jan 2026 – Feb 2026$/); assert.equal(c1.avg['2'], 150); assert.equal(c1.last['3'], 200);
    const c2 = L.historyColumns(cs, 'calendar', '2026-03-15', '2026-01-01', '2026-02-28', { 2: 100 });
    assert.equal(c2.label, '2026-01-01 to 2026-02-28'); assert.equal(c2.saved['2'], 100);
});
test('multiYearAverages: per month number, average per entry, years counted', () => {
    const r = L.multiYearAverages([{ type: 'EXPENSE', categoryId: '2', date: '2025-01-05', amount: 100 }, { type: 'EXPENSE', categoryId: '2', date: '2026-01-06', amount: 201 }, { type: 'INCOME', categoryId: '1', date: '2026-01-06', amount: 9 }], ['2'], 'calendar');
    assert.deepEqual(r.overall[1], { month: 1, month_name: 'January', avg_amount: 151, total_amount: 301, years_count: 2, transaction_count: 2 });
});
test('mlAdvice and detectAnomalies produce the PHP sentences; health score stays null', () => {
    const ai = { anomalies: [{ category: 'Fun', current: 500, typical: 100 }], outlook: { forecast: { labels: ['Jan 2027'], income: [1000], expense: [800], net: [200] }, savings: [{ category: 'Fun', recent: 500, usual: 100, potential: 400 }] } };
    const a = L.mlAdvice(ai);
    assert.equal(a.metrics.health_score, null);
    assert.equal(a.template.insights[0], 'Jan 2027 is forecast at 1,000 income and 800 expense, leaving 200.');
    assert.equal(a.template.actions[0], 'Bring Fun back from 500 to about 100 a month to save 400.');
    assert.equal(L.classifySeverity(80), 'critical'); assert.equal(L.classifySeverity(20), 'medium');
});
test('predictiveBudget: history window, target month, linear figure kept next to the model figure', () => {
    const e = []; for (let m = 1; m <= 12; m++) e.push({ id: `p${m}`, date: `2026-${String(m).padStart(2, '0')}-10`, type: 'EXPENSE', categoryId: '2', amount: 100 + m * 10 });
    const c = L.ledger(M.build({ entries: e, transfers: [], cash: [] }), 'calendar');
    const p = L.predictiveBudget(c, cats, 'calendar', '2026-05-01', '2026-10-31', '2026-12-08');
    assert.equal(p.targetLabel, 'November 2026'); assert.equal(p.rows.length, 1); assert.deepEqual(p.rows[0].last_6_months, [150, 160, 170, 180, 190, 200]);
    assert.ok(Math.abs(p.rows[0].linear_prediction - 210) < 1e-6); assert.ok(p.rows[0].predicted_next_month > 0);
});
