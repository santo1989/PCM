// Shared plumbing of the data/*.js modules: collection helpers on db.js's Firestore handle, a per-session read memo,
// and the one place that changes an entry together with its month summary inside a transaction.
import { doc, collection, getDocs, getDoc, query, where, orderBy, limit, startAfter, writeBatch, runTransaction as rawTx, increment, documentId, getCountFromServer, deleteField, serverTimestamp }
    from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { context, forgetMemo } from '../db.js';
import * as M from '../model.js';
import { logged } from './changelog.js';

export { query, where, orderBy, limit, startAfter, getDocs, getDoc, writeBatch, rawTx as runTransaction, increment, documentId, getCountFromServer, deleteField };
export const col = (name) => { const { db, uid } = context(); return collection(db, 'users', uid, name); };
export const ref = (name, id) => { const { db, uid } = context(); return doc(db, 'users', uid, name, String(id)); };
export const newId = (name) => doc(col(name)).id;
// batch()/tx() add a change note per synced write (changelog.js). writeBatch/runTransaction above are raw: use them for imports only.
const wrap = (t) => { const { db, uid } = context(); return logged(t, (id) => doc(db, 'users', uid, 'changes', id), serverTimestamp); };
export const batch = () => wrap(writeBatch(context().db));
export const tx = (fn) => rawTx(context().db, (t) => fn(wrap(t)));
export const rows = (snap) => snap.docs.map((d) => ({ id: d.id, ...d.data() }));

// Reads of small collections happen once per session; a write to the collection drops its memo.
const memo = new Map();
export async function all(name) {
    const { uid } = context();
    const k = `${uid}/${name}`;
    if (!memo.has(k)) memo.set(k, rows(await getDocs(col(name))));
    return memo.get(k);
}
export const forget = (...names) => { const { uid } = context(); names.forEach((n) => memo.delete(`${uid}/${n}`)); };
export const forgetAll = () => memo.clear();

/** Inside a transaction: replace/add/remove an entry (before -> after) and move its month summaries by the difference. */
export function writeEntry(t, id, before, after) {
    for (const [ym, paths] of Object.entries(M.change('entry', before, after))) t.set(ref('months', ym), M.nest(paths, increment), { merge: true });
    if (after) t.set(ref('entries', id), after); else t.delete(ref('entries', id));
}
export const entriesChanged = () => forgetMemo();
