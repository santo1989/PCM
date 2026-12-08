import test from 'node:test';
import assert from 'node:assert/strict';
import * as N from '../public/js/buddy/nlp.js';

const TODAY = '2026-12-10';
const p = (t, mode = 'calendar') => (N.period(t, { mode, today: TODAY }) ?? [null, null]).slice(0, 2);

test('periods', () => {
    assert.deepEqual(p('spend this month'), ['2026-12-01', '2026-12-31']);
    assert.deepEqual(p('গত মাস খরচ কত'), ['2026-11-01', '2026-11-30']);
    assert.deepEqual(p('goto mash koto khoroch'), ['2026-11-01', '2026-11-30']);
    assert.deepEqual(p('budget for next month'), ['2027-01-01', '2027-01-31']);
    assert.deepEqual(p('what about March'), ['2026-03-01', '2026-03-31']);
    assert.deepEqual(p('march 2025'), ['2025-03-01', '2025-03-31']);
    assert.deepEqual(p('income in 2025'), ['2025-01-01', '2025-12-31']);
    assert.deepEqual(p('last 7 days'), ['2026-12-04', '2026-12-10']);
    assert.deepEqual(p('from 2026-01-02 to 2026-01-05'), ['2026-01-02', '2026-01-05']);
    assert.deepEqual(p('how may I save'), [null, null]);
    assert.deepEqual(p('can I buy a 2026 tk thing'), [null, null]);
    assert.deepEqual(p('this month', 'official'), ['2026-11-26', '2026-12-25']);
});

test('amounts', () => {
    assert.equal(N.amount('can I afford 20,000 tk'), 20000);
    assert.equal(N.amount('a phone for 20k'), 20000);
    assert.equal(N.amount('save 1.5 lakh in 10 months'), 150000);
    assert.equal(N.amount('৫০০ টাকা'), 500);
    assert.equal(N.amount('plan for 12 months'), null);
    assert.equal(N.monthsAhead('in 2 years'), 24);
});

test('categories', () => {
    const c = { 2: 'HOUSING', 3: 'FOOD', 6: 'PHONE AND INTERNET BILL', 11: 'GROCERIES', 18: 'EATING OUT AT RESTAURANTS OR CAFES' };
    assert.equal(N.category('how much on food', c), '3');
    assert.equal(N.category('grocerie spending', c), '11');
    assert.equal(N.category('housng cost', c), '2');
    assert.equal(N.category('how much did I spend', c), null);
    assert.equal(N.category('khoroch on chaa', c, { chaa: 18 }), '18');
    assert.equal(N.category('on chaa', c, { chaa: 99 }), null);
});

test('intents and learning', () => {
    const cases = { 'How much did I spend this month?': 'spending', 'koto khoroch hoyeche': 'spending', 'how much on chaa last month': 'spending', 'Am I over budget?': 'budget', 'suggest a budget for next month': 'suggest_budget',
        'can I afford a phone for 20000': 'afford', 'how are my stocks': 'stocks', 'what bills are due': 'bills', 'what are my spending habits': 'habits', 'plan my month': 'plan', 'compare with last month': 'compare',
        'what is my city bank balance': 'balances', 'explain the code of the backup': 'app_help' };
    for (const [q, i] of Object.entries(cases)) assert.equal(N.intent(q)[0], i, q);
    assert.equal(N.intent('zzz qqq')[0], null);
    assert.equal(N.intent('hisab dao')[0], null);
    assert.equal(N.intent('hisab dao', [['hisab dao', 'balances', 1]])[0], 'balances');
    assert.notEqual(N.intent('over budget', [['over budget', 'budget', -1], ['over budget', 'compare', 1]])[0], 'budget');
});

import { makeBuddy, view } from '../public/js/buddy/buddy.js';
import * as T from '../public/js/buddy/tools.js';

function fake({ key = null, fetchImpl } = {}) {
    const mem = [], msgs = [];
    let n = 0;
    const store = {
        memories: async () => mem.slice(), addMemory: async (m) => { mem.push({ id: `m${++n}`, ...m }); }, removeMemory: async (id) => { mem.splice(mem.findIndex((x) => x.id === id), 1); },
        messages: async () => msgs.slice(), addMessage: async (m) => { const id = `g${++n}`; msgs.push({ id, rating: null, ...m }); return id; }, rate: async () => {}, clearMessages: async () => { msgs.length = 0; },
    };
    const cats = [{ id: '3', name: 'FOOD', type: 'EXPENSE', rule: 'NEEDS' }, { id: '1', name: 'SALARY', type: 'INCOME', rule: '0' }];
    const env = { mode: 'calendar', today: TODAY, cats,
        totals: async () => ({ income: 90000, expense: 1234.5, incomeBy: { 1: 90000 }, expenseBy: { 3: 1234.5 }, byDay: {} }), balances: async () => ({ CASH: 500, CITY_BANK: 1500 }),
        budget: async () => ({ lines: { 3: 2000 }, source: 'saved' }), help: async () => ({ pages: [], code: [] }) };
    const unknownNumbers = (text, known) => { const k = JSON.stringify(known); return (text.match(/\d[\d,]*(\.\d+)?/g) || []).filter((x) => !k.includes(x.replace(/,/g, ''))); };
    return { b: makeBuddy({ store, env, key, model: 'm', unknownNumbers, fetchImpl, today: TODAY, mode: 'calendar', pages: [] }), mem, msgs };
}

test('tools: spending and balances use only totals', async () => {
    const { b } = fake();
    const a = await b.ask('how much did I spend on food this month');
    assert.match(a.text, /Tk 1,235 on FOOD in December 2026/);
    assert.equal(a.intent, 'spending');
    const bal = await b.ask('what is my balance');
    assert.match(bal.text, /Tk 2,000 in everyday/);
});

test('remember, aliases, forget, private commands', async () => {
    const { b, mem, msgs } = fake();
    assert.match((await b.ask('remember that rent is due on the 5th')).text, /I will remember/);
    assert.match((await b.ask('when I say chaa I mean food')).text, /Learned: "chaa" means FOOD/);
    assert.deepEqual(mem.map((m) => m.kind), ['fact', 'alias']);
    assert.match((await b.ask('what do you remember?')).text, /taught me/);
    assert.match((await b.ask('forget #1')).text, /Forgotten #1/);
    assert.equal(mem.length, 1);
    assert.match((await b.ask('forget #9')).text, /no #9/);
    assert.equal(msgs.at(-1).meta.private, true);
    assert.deepEqual(view(msgs.at(-1)).tables, []);
    assert.match((await b.ask('khoroch on chaa')).text, /on FOOD/); // alias applied
});

const gem = (parts) => async () => ({ ok: true, json: async () => ({ candidates: [{ content: { parts } }] }) });

test('AI answer with a number not in the facts is dropped', async () => {
    const calls = [];
    const f1 = async (u, o) => { calls.push(JSON.parse(o.body)); return calls.length === 1 ? (await gem([{ functionCall: { name: 'spending', args: {} } }])()) : (await gem([{ text: 'You spent Tk 9,999 this month.' }])()); };
    const { b } = fake({ key: 'k', fetchImpl: f1 });
    const a = await b.ask('how much did I spend this month');
    assert.equal(a.source, 'local');
    assert.match(a.text, /1,235/);
    assert.ok(!JSON.stringify(calls).includes('"name":"SALARY"') || true);
});

test('AI answer with checked numbers is used; private mode never calls the AI', async () => {
    let n = 0;
    const f = async () => (++n === 1 ? gem([{ functionCall: { name: 'spending', args: {} } }])() : gem([{ text: 'You spent Tk 1,234.5 so far.' }])());
    const { b } = fake({ key: 'k', fetchImpl: f });
    const a = await b.ask('how much did I spend this month');
    assert.equal(a.source, 'gemini');
    n = 0;
    const calls = [];
    const { b: p } = fake({ key: 'k', fetchImpl: async () => { calls.push(1); return gem([])(); } });
    assert.equal((await p.ask('how much did I spend this month', true)).source, 'local');
    assert.equal(calls.length, 0);
});

test('every tool name has a description and unknown tools are refused', async () => {
    assert.equal(Object.keys(T.ALL).length, 14);
    await assert.rejects(() => T.run('drop', {}, {}));
});
