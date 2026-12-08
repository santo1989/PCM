// Import: load the JSON from `php artisan firestore:export`, write it with db.importAll, then verify against the export's checks.
import { h, table, confirmModal } from '../ui.js';
import { validateExport, compareChecks } from '../logic.js';
import { planExtra, importExtra } from '../data/import-extra.js';

export async function render(el, { db, M, toast }) {
    const out = h('div');
    const file = h('input', { type: 'file', accept: '.json,application/json', class: 'form-control' });
    el.append(h('h1', { class: 'h4 mb-3' }, 'Import from the old app'),
        h('p', { class: 'text-body-secondary' }, 'Choose the JSON file made by php artisan firestore:export. It is read in this browser and sent only to your own Firebase database. Import only works on an empty account.'),
        file, out);
    addon(el, { db, M, toast });

    file.addEventListener('change', async () => {
        out.replaceChildren();
        const f = file.files[0];
        if (!f) return;
        const say = (t, kind = 'danger') => out.replaceChildren(h('div', { class: `alert alert-${kind} mt-3` }, t));
        let data;
        try { data = JSON.parse(await f.text()); } catch { return say('This file is not valid JSON.'); }
        const v = validateExport(data);
        if (v.error) return say(v.error);
        // The same file after a break rewrites the same documents and rebuilds the totals, so it may finish.
        const resuming = (await db.importInProgress()) === String(data.exported_at || 'unknown');
        if (!resuming && await db.hasData()) return say('This account already has entries, so the import is refused to avoid duplicates and wrong totals. Use a new, empty account (or delete the existing data in the Firebase console first).');
        if (resuming) toast('An earlier import of this file stopped part-way. Importing it again completes it.', 'info');

        const bar = h('div', { class: 'progress-bar', style: 'width:0%' });
        const go = h('button', { type: 'button', class: 'btn btn-primary' }, 'Import now');
        const result = h('div', { class: 'mt-3' });
        out.replaceChildren(h('div', { class: 'mt-3' },
            table([{ label: 'Item', key: 'k' }, { label: 'Count', key: 'n', right: true }], Object.entries(v.counts).map(([k, n]) => ({ k, n }))),
            h('p', { class: 'small text-body-secondary' }, `This will use about ${v.writes.toLocaleString()} of your 20,000 free daily writes.`),
            data.checks ? h('p', { class: 'small' }, `The export says: income ${M.tk(data.checks.income)}, spending ${M.tk(data.checks.expense)}.`) : h('p', { class: 'small text-warning' }, 'The file has no "checks" totals, so the result cannot be verified afterwards.'),
            go, h('div', { class: 'progress mt-3', role: 'progressbar' }, bar), result));

        go.addEventListener('click', async () => {
            if (!await confirmModal(`Write ${v.writes.toLocaleString()} documents to your database?`, { title: 'Import', ok: 'Import' })) return;
            go.disabled = file.disabled = true;
            try {
                await db.importAll(data, (done, total) => { bar.style.width = `${Math.round((done / total) * 100)}%`; });
                bar.classList.add('bg-success');
                const [t, balances] = await Promise.all([db.totals('1900-01-01', '2999-12-31'), db.balances()]);
                // expense already leaves out category 34 (M.NOT_SPENDING), like the reports
                const rows = compareChecks(data.checks, { income: t.income, expense: t.expense, balances });
                const ok = rows.length && rows.every((r) => r.match);
                result.replaceChildren(h('div', { class: `alert alert-${ok ? 'success' : 'warning'}` }, rows.length ? (ok ? 'Import finished and every total matches.' : 'Import finished, but some totals differ. Check the rows marked Different.') : 'Import finished. No checks to compare.'),
                    table([{ label: 'Check', key: 'label' }, { label: 'Export', right: true, class: 'num', get: (r) => M.tk(r.expected) }, { label: 'App', right: true, class: 'num', get: (r) => M.tk(r.actual) },
                        { label: '', get: (r) => h('span', { class: `badge text-bg-${r.match ? 'success' : 'danger'}` }, r.match ? 'Match' : 'Different') }], rows));
            } catch (e) {
                console.error(e);
                go.disabled = file.disabled = false;
                toast(`Import stopped: ${e.message}. Rows already written make a second run refuse (the account is no longer empty): clear the data in the Firebase console, then import again.`, 'danger');
            }
        });
    });
}

/** Add-on import: stocks, ventures, recurring and Planner Buddy data of the newest export file, for an account that already holds the phase-1 data. */
function addon(el, { M, toast }) {
    const out = h('div'), file = h('input', { type: 'file', accept: '.json,application/json', class: 'form-control' });
    el.append(h('hr', { class: 'my-4' }), h('h2', { class: 'h5' }, 'Add-on import: stocks, freelance & business, recurring, Planner Buddy'),
        h('p', { class: 'text-body-secondary' }, 'After the main import, choose the newest JSON file made by php artisan firestore:export. It adds the stock portfolio, invoices and bill reminders, recurring rules and Planner Buddy memories. Your entries are not touched, and running it twice is safe.'), file, out);
    file.addEventListener('change', async () => {
        out.replaceChildren();
        const f = file.files[0];
        if (!f) return;
        const say = (t, kind = 'danger') => out.replaceChildren(h('div', { class: `alert alert-${kind} mt-3` }, t));
        let data;
        try { data = JSON.parse(await f.text()); } catch { return say('This file is not valid JSON.'); }
        let plan;
        try { plan = await planExtra(data); } catch (e) { return say(e.message); }
        if (!plan.ok) return out.replaceChildren(h('div', { class: 'alert alert-danger mt-3' }, h('ul', { class: 'mb-0' }, plan.problems.map((p) => h('li', null, p)))));
        const rows = Object.entries(plan.mapped).map(([k, r]) => ({ k, n: r.length })), total = rows.reduce((s, r) => s + r.n, 0);
        const bar = h('div', { class: 'progress-bar', style: 'width:0%' }), go = h('button', { type: 'button', class: 'btn btn-primary' }, plan.alreadyDone ? 'Check again' : 'Import add-on'), result = h('div', { class: 'mt-3' });
        out.replaceChildren(h('div', { class: 'mt-3' }, table([{ label: 'Collection', key: 'k' }, { label: 'Documents', key: 'n', right: true }], rows),
            h('p', { class: 'small text-body-secondary' }, plan.alreadyDone ? 'Everything in this file is already in your database. Pressing the button only checks the totals.' : `This will write about ${(total + 2).toLocaleString()} documents (of your 20,000 free daily writes).`),
            go, h('div', { class: 'progress mt-3', role: 'progressbar' }, bar), result));
        go.addEventListener('click', async () => {
            if (!await confirmModal(plan.alreadyDone ? 'Re-check the add-on data against the file?' : `Write ${total.toLocaleString()} documents to your database?`, { title: 'Add-on import', ok: plan.alreadyDone ? 'Check' : 'Import' })) return;
            go.disabled = file.disabled = true;
            try {
                const r = await importExtra(data, (done, all) => { bar.style.width = `${Math.round((done / all) * 100)}%`; });
                bar.style.width = '100%'; bar.classList.add('bg-success');
                const ok = r.checks.length && r.checks.every((c) => c.ok);
                result.replaceChildren(h('div', { class: `alert alert-${ok ? 'success' : 'warning'}` }, ok ? `Add-on import finished (${r.written} documents) and every check matches.` : 'Import finished, but some checks differ. Look at the rows marked Different.'),
                    table([{ label: 'Check', key: 'name' }, { label: 'Export', right: true, get: (c) => String(c.expected) }, { label: 'App', right: true, get: (c) => String(c.got) }, { label: '', get: (c) => h('span', { class: `badge text-bg-${c.ok ? 'success' : 'danger'}` }, c.ok ? 'Match' : 'Different') }], r.checks));
            } catch (e) {
                console.error(e);
                go.disabled = file.disabled = false;
                toast(`Add-on import stopped: ${e.message}. Running the same file again completes it.`, 'danger');
            }
        });
    });
}
