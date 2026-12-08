// Firestore data layer: the only file that talks to Firebase. Screens call these functions.
// Reads are kept low for the free plan (50,000 a day): reports read month summaries, lists are paged.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut as fbSignOut, sendPasswordResetEmail } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
    initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, getDoc, getDocs, query, where, orderBy, limit as fsLimit,
    startAfter, writeBatch as rawBatch, increment, runTransaction as rawTx, documentId, getCountFromServer, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import * as M from './model.js';
import { logged } from './data/changelog.js';

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Offline cache: pages already seen open without the network, and writes made offline are sent later.
const db = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

let uid = null;
const col = (name) => collection(db, 'users', uid, name);
const ref = (name, id) => doc(db, 'users', uid, name, String(id));
const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));
// Every write goes through these two: synced documents also get a change note for the PC (data/changelog.js).
const wrap = (t) => logged(t, (id) => doc(db, 'users', uid, 'changes', id), serverTimestamp);
const writeBatch = (d) => wrap(rawBatch(d));
const runTransaction = (d, fn) => rawTx(d, (t) => fn(wrap(t)));
const need = () => { if (!uid) throw new Error('Please sign in.'); };

// For the data/*.js modules: the Firestore instance and the signed-in user's id (nothing else is shared).
export const context = () => { need(); return { db, uid }; };
/** Drop the cached month summaries and categories after a data module wrote entries or categories directly. */
export const forgetMemo = () => { monthsMemo.clear(); categoriesMemo = null; };

// ---------- sign-in ----------

export function onUser(cb) {
    return onAuthStateChanged(auth, (u) => { uid = u ? u.uid : null; cb(u); });
}
export const signIn = (email, password) => signInWithEmailAndPassword(auth, email, password);
export const signOut = () => fbSignOut(auth);
export const resetPassword = (email) => sendPasswordResetEmail(auth, email);

// ---------- settings ----------

let settingsMemo = null;
export async function settings() {
    need();
    if (!settingsMemo) settingsMemo = { periodMode: 'calendar', ...((await getDoc(ref('settings', 'main'))).data() || {}) };
    return settingsMemo;
}
export async function saveSettings(patch) {
    need();
    const b = writeBatch(db);
    b.set(ref('settings', 'main'), patch, { merge: true });
    await b.commit();
    settingsMemo = { ...(settingsMemo || {}), ...patch };
}

// ---------- categories ----------

let categoriesMemo = null;
export async function categories() {
    need();
    categoriesMemo ??= rows(await getDocs(query(col('categories'), orderBy('name'))));
    return categoriesMemo;
}
export async function saveCategory(c) {
    need();
    if (!M.isDate('2000-01-01') || typeof c.name !== 'string' || !c.name.trim() || !['INCOME', 'EXPENSE'].includes(c.type)) throw new Error('Enter a name and type.');
    const id = c.id ?? `c${Date.now()}`;
    const data = { name: c.name.trim().slice(0, 191), type: c.type, rule: c.rule ?? '0', monthlyBudget: c.monthlyBudget > 0 ? Number(c.monthlyBudget) : null };
    const b = writeBatch(db);
    b.set(ref('categories', id), data);
    await b.commit();
    categoriesMemo = null;
    return id;
}
/** Refused while entries use it, so no entry is left without a category. */
export async function removeCategory(id) {
    need();
    const used = await getCountFromServer(query(col('entries'), where('categoryId', '==', String(id))));
    if (used.data().count) throw new Error(`${used.data().count} entries use this category.`);
    const b = writeBatch(db);
    b.delete(ref('categories', id));
    await b.commit();
    categoriesMemo = null;
}

// ---------- entries, transfers, cash ----------

const COLLECTION = { entry: 'entries', transfer: 'transfers', cash: 'cash' };
const FIELDS = {
    entry: ['date', 'name', 'categoryId', 'type', 'rule', 'amount', 'account', 'cashType', 'client'],
    transfer: ['date', 'name', 'from', 'to', 'amount'],
    cash: ['date', 'name', 'account', 'type', 'amount'],
};
const clean = (kind, r) => Object.fromEntries(FIELDS[kind].map((f) => [f, r[f] ?? null]).map(([f, v]) => [f, f === 'amount' ? Number(v) : f === 'categoryId' && v != null ? String(v) : typeof v === 'string' ? v.trim() : v]));
const monthsMemo = new Map();

/** Add or change a row with its month summaries, all or nothing. Returns the id. */
export async function save(kind, r) {
    need();
    const data = clean(kind, r);
    const bad = M.invalid(kind, data);
    if (bad) throw new Error(bad);
    const id = r.id ?? doc(col(COLLECTION[kind])).id;
    await runTransaction(db, async (t) => {
        const before = r.id ? (await t.get(ref(COLLECTION[kind], id))).data() : null;
        if (r.id && !before) throw new Error('This row was deleted meanwhile.');
        for (const [ym, paths] of Object.entries(M.change(kind, before, data))) t.set(ref('months', ym), M.nest(paths, increment), { merge: true });
        t.set(ref(COLLECTION[kind], id), data);
    });
    monthsMemo.clear();
    return id;
}

export async function remove(kind, id) {
    need();
    await runTransaction(db, async (t) => {
        const before = (await t.get(ref(COLLECTION[kind], id))).data();
        if (!before) return;
        for (const [ym, paths] of Object.entries(M.change(kind, before, null))) t.set(ref('months', ym), M.nest(paths, increment), { merge: true });
        t.delete(ref(COLLECTION[kind], id));
    });
    monthsMemo.clear();
}

/**
 * Newest first, one page at a time. f: { from, to, categoryId, account, limit (default 50), after (last row of the previous page) }.
 * shortcut: name search filters the loaded page in the browser (Firestore has no "contains"); load a wider date range to search further back.
 */
export async function list(kind, f = {}) {
    need();
    const c = [];
    if (f.from) c.push(where('date', '>=', f.from));
    if (f.to) c.push(where('date', '<=', f.to));
    if (f.categoryId) c.push(where('categoryId', '==', String(f.categoryId)));
    if (f.account) c.push(where('account', '==', f.account));
    const q = query(col(COLLECTION[kind]), ...c, orderBy('date', 'desc'), orderBy(documentId(), 'desc'), ...(f.after ? [startAfter(f.after.date, f.after.id)] : []), fsLimit(f.limit ?? 50));
    return rows(await getDocs(q));
}

// ---------- summaries ----------

/** Month summary documents for calendar months 'YYYY-MM' (missing months are empty). */
export async function months(keys) {
    need();
    const missing = keys.filter((k) => !monthsMemo.has(k));
    for (let i = 0; i < missing.length; i += 30) {
        const snap = await getDocs(query(col('months'), where(documentId(), 'in', missing.slice(i, i + 30))));
        missing.slice(i, i + 30).forEach((k) => monthsMemo.set(k, {}));
        snap.docs.forEach((d) => monthsMemo.set(d.id, d.data()));
    }
    return Object.fromEntries(keys.map((k) => [k, monthsMemo.get(k)]));
}

export async function totals(from, to) {
    const keys = M.calendarMonths(from, to);
    // A long range (all time, a few years) reads the whole summary collection once instead of many month lookups.
    if (keys.length > 36) return M.totals(await allMonths(), from, to);
    return M.totals(await months(keys), from, to);
}

async function allMonths() {
    need();
    const all = rows(await getDocs(col('months')));
    all.forEach((d) => monthsMemo.set(d.id, d));
    return Object.fromEntries(all.map((d) => [d.id, d]));
}

export async function balances() {
    return M.balances(await allMonths());
}

// ---------- budgets ----------

/** The budget of label month {y, m}: { lines, source: saved|standing|none, date }. */
export async function budget(month) {
    need();
    const mode = (await settings()).periodMode;
    const [from, to] = M.monthRange(month.y, month.m, mode);
    const saved = rows(await getDocs(query(col('budgets'), where('date', '>=', from), where('date', '<=', to), fsLimit(1))))[0];
    return { ...M.budgetFor(saved, await categories()), date: from };
}

export async function saveBudget(month, lines) {
    need();
    const mode = (await settings()).periodMode;
    const [from, to] = M.monthRange(month.y, month.m, mode);
    const valid = new Set((await categories()).filter((c) => c.type === 'EXPENSE').map((c) => c.id));
    const clean = {};
    for (const [id, v] of Object.entries(lines)) {
        if (!valid.has(id) || M.NOT_SPENDING.includes(id)) throw new Error('Unknown expense category.');
        if (v === '' || v == null) continue;
        const n = Number(v);
        if (!Number.isFinite(n) || n < 0) throw new Error('Budgets must be 0 or more.');
        if (n > 0) clean[id] = n;
    }
    const old = rows(await getDocs(query(col('budgets'), where('date', '>=', from), where('date', '<=', to))));
    const b = writeBatch(db);
    old.forEach((o) => b.delete(ref('budgets', o.id)));
    // Stored on the 1st of the label month: inside it in both month methods, as in the PHP app.
    const date = `${month.y}-${String(month.m).padStart(2, '0')}-01`;
    if (Object.keys(clean).length) b.set(ref('budgets', date), { date, lines: clean });
    await b.commit();
}

// ---------- import (from `php artisan firestore:export`) ----------

/** True when this account already holds entries: the importer only fills an empty account. */
export async function hasData() {
    need();
    return (await getCountFromServer(col('entries'))).data().count > 0;
}

/** The exported_at of an import that stopped part-way, or null. Running that same file again completes it. */
export async function importInProgress() {
    need();
    return (await getDoc(ref('settings', 'main'))).data()?.importing ?? null;
}

/**
 * Writes a whole export in batches of 400. Document ids come from the export, so running it again after a
 * break rewrites the same documents rather than adding copies. Month summaries are built here from the full
 * export and written last, so they always match the rows. onProgress(done, total).
 */
export async function importAll(data, onProgress = () => {}) {
    need();
    const writes = [];
    for (const c of data.categories) writes.push(['categories', c.id, { name: c.name, type: c.type, rule: c.rule, monthlyBudget: c.monthlyBudget }]);
    for (const [kind, name] of [['entry', 'entries'], ['transfer', 'transfers'], ['cash', 'cash']]) {
        for (const r of data[name]) {
            const row = clean(kind, r);
            const bad = M.invalid(kind, row);
            if (bad) throw new Error(`${name} ${r.id}: ${bad}`);
            writes.push([name, r.id, row]);
        }
    }
    for (const b of data.budgets) writes.push(['budgets', b.date, { date: b.date, lines: b.lines }]);
    for (const [ym, summary] of Object.entries(M.build(data))) writes.push(['months', ym, summary]);
    writes.push(['settings', 'main', { periodMode: data.settings?.periodMode === 'official' ? 'official' : 'calendar', importing: null }]);

    // Marks an unfinished import, so the same file may be run again after a break (see importInProgress).
    await saveSettings({ importing: String(data.exported_at || 'unknown') });
    for (let i = 0; i < writes.length; i += 400) {
        const b = rawBatch(db); // imports are not logged: the PC already has this data
        writes.slice(i, i + 400).forEach(([c, id, d]) => b.set(ref(c, id), d));
        await b.commit();
        onProgress(Math.min(i + 400, writes.length), writes.length);
    }
    categoriesMemo = settingsMemo = null;
    monthsMemo.clear();
    return writes.length;
}

/** Every month summary document { 'YYYY-MM': doc } (one read per month, memoised); the data/*.js analytics inputs use it. */
export { allMonths as monthDocs };
