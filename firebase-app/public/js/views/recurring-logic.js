// Pure helpers of the Recurring page and of the once-a-day automatic run.
export const LAST_RUN_KEY = 'pcm-recurring-last-run';

/**
 * Browser replacement of the Laravel scheduler: run the due rules once per calendar day, when the app is opened.
 * `runDue(today)` is idempotent (fixed row ids), so a second tab or a retry never duplicates. The day is remembered only after success.
 * storage: { getItem, setItem } (localStorage). Returns how many rows were created (0 when already run today).
 */
export async function runDaily({ today, runDue, storage }) {
    let last = null;
    try { last = storage.getItem(LAST_RUN_KEY); } catch { /* private mode: run every time */ }
    if (last === today) return 0;
    const n = await runDue(today);
    try { storage.setItem(LAST_RUN_KEY, today); } catch { /* ignore */ }
    return n;
}

export const isTransfer = (r) => r.kind === 'transfer';
/** "Category" of an income rule, "From -> To" of a transfer. */
export const targetLabel = (r, catName, accounts) => (isTransfer(r) ? `${accounts[r.fromAccount] ?? r.fromAccount} → ${accounts[r.toAccount] ?? r.toAccount}` : catName[r.categoryId] ?? 'Unknown category');
