// Change log for the PC sync (see SYNC.md): every set/delete of a synced document also writes users/{uid}/changes/{id}
// in the same batch/transaction. Pure (no Firebase import): db.js and store.js pass in how to make a note ref and the timestamp.
export const SYNCED = ['entries', 'transfers', 'cash', 'categories', 'budgets', 'stockSymbols', 'stockTrades', 'stockCash', 'stockDividends',
    'ventureInvoices', 'ventureSchedules', 'recurring', 'buddyMemories'];
export const MAX_WRITES = 500; // Firestore limit per batch and per transaction, change notes included.

/**
 * Wraps a WriteBatch or Transaction: set/update/delete of a synced doc add a change note; everything else passes through.
 * note(id) -> DocumentReference of changes/{id}; stamp() -> serverTimestamp(). Throws before the 501st write.
 */
export function logged(t, note, stamp) {
    let n = 0;
    const count = (k) => { n += k; if (n > MAX_WRITES) throw new Error(`Too many writes at once (${MAX_WRITES} at most, each change counts twice).`); };
    const log = (ref, op) => {
        const c = ref.parent?.id;
        if (!SYNCED.includes(c)) return count(1);
        count(2);
        t.set(note(`${Date.now()}-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`), { c, d: ref.id, op, at: stamp(), by: 'web' });
    };
    const self = new Proxy(t, {
        get(target, k) {
            if (k === 'set' || k === 'update') return (ref, ...a) => { log(ref, 'set'); target[k](ref, ...a); return self; };
            if (k === 'delete') return (ref) => { log(ref, 'delete'); target.delete(ref); return self; };
            const v = target[k];
            return typeof v === 'function' ? v.bind(target) : v;
        },
    });
    return self;
}
