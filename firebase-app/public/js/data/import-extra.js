// Add-on import: stocks, ventures, recurring and Planner Buddy data from the same `php artisan firestore:export` file,
// for an account that already holds the phase-1 data (entries, months... are NOT touched).
//   importExtra(data, onProgress) -> { written, checks: [{ name, expected, got, ok }] }
// Safe to run twice: documents have stable ids, an interrupted run (marker settings/main.importingExtra) is completed by the
// same file, and an account that holds other documents in these collections is refused instead of mixed.
// Reads: the existing ids of the 9 collections (zero on a fresh account). Writes: one per document + the marker.
import { context, hasData, saveSettings, settings } from '../db.js';
import { col, ref, getDocs, forgetAll, writeBatch } from './store.js';
import { mapLegacy, validateExtra, computeExtra, compareExtra, SHAPES } from '../engine/legacy.js';
import * as M from '../model.js';

export { validateExtra, mapLegacy, computeExtra, compareExtra } from '../engine/legacy.js';

async function existingIds(name) { return new Set((await getDocs(col(name))).docs.map((d) => d.id)); }

/** What would be written, and why not when it cannot be: { ok, problems[], mapped, counts }. Reads only. */
export async function planExtra(data) {
    const problems = validateExtra(data);
    if (problems.length) return { ok: false, problems };
    const mapped = mapLegacy(data.legacy), today = data.checks?.extra?.today ?? M.today();
    if (data.checks?.extra) {
        const bad = compareExtra(data.checks.extra, computeExtra(mapped, today)).filter((c) => !c.ok);
        if (bad.length) return { ok: false, problems: bad.map((c) => `Before writing, ${c.name} differs: export says ${c.expected}, the app computes ${c.got}.`) };
    }
    const resume = (await settings()).importingExtra === String(data.exported_at ?? 'unknown');
    const foreign = [];
    let present = 0;
    for (const [name, rows] of Object.entries(mapped)) {
        const ids = new Set(rows.map((r) => r.id)), have = await existingIds(name);
        present += have.size;
        if ([...have].some((id) => !ids.has(id))) foreign.push(name);
        else if (have.size && have.size < ids.size && !resume) foreign.push(name);
    }
    if (foreign.length) return { ok: false, problems: [`These collections already hold other or partly imported documents: ${foreign.join(', ')}. Nothing was written. Clear them first, or finish the earlier import with the same file.`] };
    const total = Object.values(mapped).reduce((n, r) => n + r.length, 0);
    return { ok: true, problems: [], mapped, today, alreadyDone: total > 0 && present === total };
}

/** Writes the add-on collections, then verifies them against checks.extra by reading them back. */
export async function importExtra(data, onProgress = () => {}) {
    if (!(await hasData())) throw new Error('Import the main data first (this add-on needs the categories and entries).');
    const plan = await planExtra(data);
    if (!plan.ok) throw new Error(plan.problems.join(' '));
    const writes = [];
    for (const [name, rows] of Object.entries(plan.mapped)) for (const r of rows) {
        const extra = Object.keys(r.data).filter((k) => !SHAPES[name].includes(k));
        if (extra.length) throw new Error(`${name} ${r.id}: unexpected field ${extra[0]}.`);
        writes.push([name, r.id, r.data]);
    }
    const lp = data.legacy.venture_profiles;
    if (lp && typeof lp === 'object' && Object.keys(lp).length) writes.push(['settings', 'profiles', lp]);
    if (!plan.alreadyDone) {
        await saveSettings({ importingExtra: String(data.exported_at ?? 'unknown') });
        for (let i = 0; i < writes.length; i += 400) {
            const b = writeBatch(context().db);
            writes.slice(i, i + 400).forEach(([c, id, d]) => b.set(ref(c, id), d));
            await b.commit();
            onProgress(Math.min(i + 400, writes.length), writes.length);
        }
        await saveSettings({ importingExtra: null });
    }
    forgetAll();
    const live = {};
    for (const name of Object.keys(plan.mapped)) live[name] = (await getDocs(col(name))).docs.map((d) => ({ id: d.id, data: d.data() }));
    const checks = data.checks?.extra ? compareExtra(data.checks.extra, computeExtra(live, plan.today)) : [];
    for (const [name, rows] of Object.entries(plan.mapped)) checks.push({ name: `count.${name}`, expected: rows.length, got: live[name].length, ok: rows.length === live[name].length });
    return { written: writes.length, checks };
}
