// Recurring transactions: users/{uid}/recurring/{id}
//   { kind: income|transfer, name, categoryId|null, fromAccount|null, toAccount|null, amount, dayOfMonth, startDate, endDate|null,
//     nextRunOn|null, lastRunOn|null, isActive }
// Generated rows have fixed ids 'r<ruleId>-<date>' (entry or transfer), so running twice never duplicates them.
// Reads: rules() reads the small collection once per session; runDue() writes only when something is due.
import { all, forget, ref, batch, tx, newId, increment, entriesChanged } from './store.js';
import * as R from '../engine/recurring.js';
import * as M from '../model.js';
import { categories } from '../db.js';

export { scheduleLabel, occurrenceOnOrAfter, occurrenceAfter } from '../engine/recurring.js';
const fail = (m) => { throw new Error(m); };

export const rules = () => all('recurring');

/** r: { id?, kind, name, categoryId (income) | fromAccount + toAccount (transfer), amount, dayOfMonth, startDate, endDate? }. Returns the id. */
export async function saveRule(r) {
    const c = R.clean(r);
    if (c.error) fail(c.error);
    if (c.rule.kind === 'income') {
        const cat = (await categories()).find((x) => String(x.id) === c.rule.categoryId);
        if (!cat || cat.type !== 'INCOME') fail('Choose an income category.');
    }
    const id = r.id ?? newId('recurring'), old = r.id ? (await rules()).find((x) => x.id === r.id) : null;
    const rule = { ...c.rule, lastRunOn: old?.lastRunOn ?? null };
    // Same rule as the PHP controller: never repeat a date that was already generated.
    rule.nextRunOn = R.rescheduleNextRun(rule);
    const b = batch();
    b.set(ref('recurring', id), rule);
    await b.commit(); forget('recurring');
    return id;
}
export async function removeRule(id) { const b = batch(); b.delete(ref('recurring', id)); await b.commit(); forget('recurring'); }

/**
 * Create every entry / transfer that has come due up to today (catching up missed months) and advance each rule.
 * One transaction per rule, so a rule and its rows change together. Returns how many occurrences were created.
 */
export async function runDue(today = M.today()) {
    const due = (await rules()).filter((r) => r.isActive && r.nextRunOn && r.nextRunOn <= today);
    if (!due.length) return 0;
    const cats = Object.fromEntries((await categories()).map((c) => [String(c.id), c]));
    let created = 0;
    for (const rule of due) {
        const n = await tx(async (t) => {
            const cur = (await t.get(ref('recurring', rule.id))).data();
            if (!cur || !cur.isActive || !cur.nextRunOn || cur.nextRunOn > today) return 0; // another tab did it
            const out = R.runDue({ ...cur, id: rule.id }, cats, today);
            // Reads first: skip a row that already exists (a rerun after a break).
            const fresh = [], freshT = [];
            for (const e of out.entries) if (!(await t.get(ref('entries', e.id))).exists()) fresh.push(e);
            for (const x of out.transfers) if (!(await t.get(ref('transfers', x.id))).exists()) freshT.push(x);
            const strip = ({ id, ...d }) => d;
            // One summary write per month, however many rows fall in it.
            const sum = M.merge(...fresh.map((e) => M.delta('entry', strip(e))), ...freshT.map((x) => M.delta('transfer', strip(x))));
            for (const [ym, paths] of Object.entries(sum)) t.set(ref('months', ym), M.nest(paths, increment), { merge: true });
            fresh.forEach((e) => t.set(ref('entries', e.id), strip(e)));
            freshT.forEach((x) => t.set(ref('transfers', x.id), strip(x)));
            const { nextRunOn, lastRunOn, isActive } = out.rule;
            t.update(ref('recurring', rule.id), { nextRunOn, lastRunOn, isActive });
            return out.created;
        });
        created += n;
    }
    forget('recurring');
    if (created) entriesChanged();
    return created;
}
