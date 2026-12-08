// Settings: month method, signed-in account, sign out, link to import, free plan note.
import { context } from '../db.js';
import { doc, collection, getDoc, getCountFromServer } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { h, field, confirmModal } from '../ui.js';
import { geminiKey, saveGeminiKey } from '../data/prefs.js';
import { DEFAULT_MODEL } from '../ai/explain.js';

export async function render(el, { db, M, toast, settings }) {
    const sel = h('select', { class: 'form-select' },
        h('option', { value: 'calendar', selected: settings.periodMode !== 'official' }, 'Calendar month (1st to last day)'),
        h('option', { value: 'official', selected: settings.periodMode === 'official' }, 'Official month (26th to 25th, named after the month it ends in)'));
    const save = h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
        save.disabled = true;
        try { await db.saveSettings({ periodMode: sel.value }); toast('Month method saved.', 'success'); } finally { save.disabled = false; }
    } }, 'Save');
    const has = !!(await geminiKey().catch(() => null));
    const key = h('input', { type: 'password', class: 'form-control', id: 'geminiKey', autocomplete: 'off', spellcheck: 'false', maxlength: 200, placeholder: has ? 'A key is saved. Paste a new one to replace it.' : 'Paste your Gemini API key' });
    const model = h('input', { class: 'form-control', id: 'aiModel', list: 'aiModels', maxlength: 80, value: settings.aiModel || DEFAULT_MODEL });
    const status = h('div', { class: 'small mt-2 ' + (has ? 'text-success' : 'text-muted') }, has ? 'A key is saved in your account.' : 'No key saved: AI boxes and Planner Buddy answer with built-in rules.');
    const saveKey = h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
        const v = key.value.trim();
        if (!v) return toast('Paste a key first.', 'warning');
        if (!await confirmModal('Save this key in your account? It is used from this browser and sent only to Google.', { title: 'Gemini key', ok: 'Save' })) return;
        try { await saveGeminiKey(v); key.value = ''; status.className = 'small mt-2 text-success'; status.textContent = 'A key is saved in your account.'; toast('Key saved.', 'success'); } catch (e) { toast(e.message, 'danger'); }
    } }, 'Save key');
    const removeKey = h('button', { type: 'button', class: 'btn btn-outline-danger', onclick: async () => {
        if (!await confirmModal('Remove the saved key? The AI features go back to built-in rules.', { title: 'Remove key', ok: 'Remove', danger: true })) return;
        try { await saveGeminiKey(''); status.className = 'small mt-2 text-muted'; status.textContent = 'No key saved: AI boxes and Planner Buddy answer with built-in rules.'; toast('Key removed.', 'success'); } catch (e) { toast(e.message, 'danger'); }
    } }, 'Remove key');
    const saveModel = h('button', { type: 'button', class: 'btn btn-primary', onclick: async () => {
        const v = model.value.trim();
        if (!/^[A-Za-z0-9._-]{3,80}$/.test(v)) return toast('That does not look like a model name.', 'warning');
        try { await db.saveSettings({ aiModel: v === DEFAULT_MODEL ? null : v }); toast('AI model saved.', 'success'); } catch (e) { toast(e.message, 'danger'); }
    } }, 'Save model');
    const sync = h('p', { class: 'mb-1' }, 'Loading...');
    const syncAt = h('p', { class: 'mb-2' });
    (async () => {
        try {
            const { db: fs, uid } = context();
            const n = (await getCountFromServer(collection(fs, 'users', uid, 'changes'))).data().count;
            sync.textContent = n ? `${n} change${n === 1 ? '' : 's'} waiting for the PC.` : 'No changes waiting for the PC.';
            const t = (await getDoc(doc(fs, 'users', uid, 'settings', 'main'))).data()?.pcSyncedAt;
            const d = t?.toDate ? t.toDate() : t ? new Date(t) : null;
            syncAt.textContent = d && !isNaN(d) ? `The PC last synced on ${d.toLocaleString()}.` : 'The PC has not synced yet.';
        } catch { sync.textContent = 'Could not read the sync state (offline?).'; }
    })();
    el.append(
        h('h1', { class: 'h4 mb-3' }, 'Settings'),
        h('div', { class: 'card card-body mb-3' }, h('h2', { class: 'h6' }, 'Sync with this PC'), sync, syncAt,
            h('p', { class: 'mb-0 small text-body-secondary' }, 'The PC sends its own changes, and takes the ones waiting here, when the old app is open or when `php artisan firestore:sync` runs.')),
        h('div', { class: 'card card-body mb-3' }, h('h2', { class: 'h6' }, 'Month method'), field('Months are counted as', sel, `The official month starts on day ${M.START_DAY}.`), h('div', null, save)),
        h('div', { class: 'card card-body mb-3' }, h('h2', { class: 'h6' }, 'AI (Google Gemini, free)'),
            h('p', { class: 'small text-body-secondary' }, 'Optional. The key is stored in your own account (only you can read it), is used from this browser, and is sent only to Google. The AI gets totals only, never entry or client names, and its answers are dropped if they hold a number that is not in your data.'),
            field('Gemini API key', key, 'Get a free key at aistudio.google.com.'), status, h('div', { class: 'd-flex gap-2 mt-2 mb-3' }, saveKey, has ? removeKey : null),
            field('AI model', model, `Default: ${DEFAULT_MODEL}.`), h('datalist', { id: 'aiModels' }, ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.0-flash'].map((m) => h('option', { value: m }))), h('div', null, saveModel)),
        h('div', { class: 'card card-body mb-3' }, h('h2', { class: 'h6' }, 'Account'),
            h('p', null, 'Signed in as ', h('strong', null, db.auth.currentUser?.email || 'unknown')),
            h('div', { class: 'd-flex gap-2' }, h('button', { type: 'button', class: 'btn btn-outline-secondary', onclick: () => db.signOut() }, 'Sign out'), h('a', { class: 'btn btn-outline-primary', href: '#/import' }, 'Import data from the old app'))),
        h('div', { class: 'card card-body' }, h('h2', { class: 'h6' }, 'Free plan limits'),
            h('p', { class: 'mb-0 small text-body-secondary' }, 'Firebase Spark plan: 50,000 reads, 20,000 writes and 20,000 deletes a day, and 1 GiB of stored data. Reports read small monthly summaries, and lists load 50 rows at a time, to stay far below this.')));
}
