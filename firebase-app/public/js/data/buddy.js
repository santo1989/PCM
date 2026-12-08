// Planner Buddy: users/{uid}/buddyMemories/{id} and buddyMessages/{id}.
//   buddyMemories { kind: fact|alias, term|null, value }       alias: term = the owner's word, value = category id; fact: value = the text
//   buddyMessages { role: user|buddy, content, meta|null, rating|null, at: ISO time }   meta may hold { private: true } = never sent to the AI
// Reads: memories() reads the small collection once per session; messages(n) reads only the newest n.
import { all, forget, ref, col, batch, newId, getDocs, query, orderBy, limit, rows } from './store.js';

const fail = (m) => { throw new Error(m); };
export const memories = () => all('buddyMemories');

/** { kind: 'fact'|'alias', term?, value }. Returns the id. */
export async function addMemory(m) {
    const kind = m.kind, value = String(m.value ?? '').trim(), term = m.term ? String(m.term).trim().toLowerCase().slice(0, 191) : null;
    if (!['fact', 'alias'].includes(kind)) fail('Unknown memory kind.');
    if (!value || value.length > 500) fail('Enter 1 to 500 characters.');
    if (kind === 'alias' && !term) fail('An alias needs the word it stands for.');
    const id = newId('buddyMemories'), b = batch();
    b.set(ref('buddyMemories', id), { kind, term: kind === 'alias' ? term : null, value });
    await b.commit(); forget('buddyMemories');
    return id;
}
export async function removeMemory(id) { const b = batch(); b.delete(ref('buddyMemories', id)); await b.commit(); forget('buddyMemories'); }

/** The newest n messages, oldest first. */
export async function messages(n = 50) {
    return rows(await getDocs(query(col('buddyMessages'), orderBy('at', 'desc'), limit(n)))).reverse();
}
export async function addMessage({ role, content, meta = null }) {
    if (!['user', 'buddy'].includes(role) || !String(content ?? '').trim()) fail('Empty message.');
    const id = newId('buddyMessages'), b = batch();
    b.set(ref('buddyMessages', id), { role, content: String(content).slice(0, 20000), meta, rating: null, at: new Date().toISOString() });
    await b.commit();
    return id;
}
export async function rate(id, rating) {
    if (![1, -1, null].includes(rating)) fail('Rating is 1, -1 or null.');
    const b = batch(); b.update(ref('buddyMessages', id), { rating }); await b.commit();
}
/** Deletes the whole conversation (in batches of 400). */
export async function clearMessages() {
    for (;;) {
        const snap = await getDocs(query(col('buddyMessages'), limit(400)));
        if (snap.empty) return;
        const b = batch(); snap.docs.forEach((d) => b.delete(d.ref)); await b.commit();
    }
}
