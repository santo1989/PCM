// Change-log wrapper (data/changelog.js) with a fake batch; made-up data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { logged, SYNCED, MAX_WRITES } from '../public/js/data/changelog.js';

const R = (c, id) => ({ id, parent: { id: c } });
function fake() {
    const ops = [];
    const t = { set: (r, d) => ops.push(['set', r, d]), update: (r, d) => ops.push(['update', r, d]), delete: (r) => ops.push(['delete', r]), get: () => 'got', commit: () => 'ok' };
    const w = logged(t, (id) => R('changes', id), () => 'TS');
    const notes = () => ops.filter((o) => o[1].parent.id === 'changes').map((o) => o[2]);
    return { w, ops, notes };
}

test('one note per synced write, right op, shape and id', () => {
    const { w, ops, notes } = fake();
    w.set(R('entries', 'e1'), { a: 1 }); w.update(R('budgets', '2026-05-01'), { x: 1 }); w.delete(R('stockTrades', 't000009'));
    assert.equal(ops.length, 6);
    assert.deepEqual(notes().map((n) => [n.c, n.d, n.op]), [['entries', 'e1', 'set'], ['budgets', '2026-05-01', 'set'], ['stockTrades', 't000009', 'delete']]);
    assert.ok(notes().every((n) => n.at === 'TS' && n.by === 'web'));
    assert.match(ops.find((o) => o[1].parent.id === 'changes')[1].id, /^\d+-[a-z0-9]{6}$/);
});

test('months, settings, secrets, buddyMessages and changes are never logged', () => {
    const { w, ops } = fake();
    for (const c of ['months', 'settings', 'buddyMessages', 'changes']) { w.set(R(c, 'x'), {}); w.delete(R(c, 'x')); }
    assert.equal(ops.length, 8);
    assert.equal(SYNCED.length, 13);
});

test('chaining and pass-through work', () => {
    const { w } = fake();
    assert.equal(w.set(R('cash', 'h1'), {}), w);
    assert.equal(w.get(), 'got'); assert.equal(w.commit(), 'ok');
});

test('a logged batch cannot pass 500 writes', () => {
    const { w } = fake();
    for (let i = 0; i < MAX_WRITES / 2; i++) w.set(R('entries', `e${i}`), {});
    assert.throws(() => w.set(R('entries', 'one-more'), {}), /Too many/);
    const m = fake();
    for (let i = 0; i < MAX_WRITES; i++) m.w.set(R('months', `m${i}`), {});
    assert.throws(() => m.w.set(R('months', 'x'), {}), /Too many/);
});

test('imports use the raw batch, never the wrapper', () => {
    const imp = fs.readFileSync(new URL('../public/js/db.js', import.meta.url), 'utf8');
    assert.match(imp, /const b = rawBatch\(db\);/);
    assert.match(fs.readFileSync(new URL('../public/js/data/import-extra.js', import.meta.url), 'utf8'), /writeBatch\(context\(\)\.db\)/);
    assert.match(fs.readFileSync(new URL('../public/js/data/store.js', import.meta.url), 'utf8'), /writeBatch, rawTx as runTransaction/);
});

test('rules accept only the documented change note', () => {
    const r = fs.readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
    const m = r.match(/match \/changes\/\{id\} \{[\s\S]*?\n      \}/)[0];
    for (const c of SYNCED) assert.ok(m.includes(`'${c}'`), c);
    assert.ok(!m.includes("'months'") && m.includes("only(['c', 'd', 'op', 'at', 'by'])") && m.includes('request.time'));
});
