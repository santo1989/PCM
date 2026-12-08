// Port of RecurringTransaction (occurrence dates) + RecurringTransactionService::runDue (pure part). No Firebase.
// Rule: { id, kind:'income'|'transfer', name, categoryId|null, fromAccount|null, toAccount|null, amount, dayOfMonth, startDate, endDate|null, nextRunOn|null, lastRunOn|null, isActive }
import { parse, ymd, isDate, ACCOUNTS } from '../model.js';

const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
const at = (y, m, day) => `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, dim(y, m))).padStart(2, '0')}`;
const nextMonth = (y, m) => (m === 12 ? [y + 1, 1] : [y, m + 1]);

/** First occurrence of `day` on or after `from` (day clamped to short months). */
export function occurrenceOnOrAfter(from, day) {
    const [y, m] = from.split('-').map(Number);
    const c = at(y, m, day);
    if (c >= from) return c;
    const [ny, nm] = nextMonth(y, m);
    return at(ny, nm, day);
}
/** The occurrence in the month after `current`. */
export function occurrenceAfter(current, day) { const [y, m] = current.split('-').map(Number); const [ny, nm] = nextMonth(y, m); return at(ny, nm, day); }

export function rescheduleNextRun(rule) {
    let from = rule.startDate;
    if (rule.lastRunOn) { const d = parse(rule.lastRunOn); d.setUTCDate(d.getUTCDate() + 1); const n = ymd(d); if (n > from) from = n; }
    return occurrenceOnOrAfter(from, rule.dayOfMonth);
}

export function scheduleLabel(rule) {
    const d = rule.dayOfMonth, suffix = [11, 12, 13].includes(d % 100) ? 'th' : (['th', 'st', 'nd', 'rd'][d % 10] ?? 'th');
    return `Monthly on the ${d}${suffix}${d > 28 ? ' (or last day)' : ''}`;
}

export function clean(r) {
    const x = { kind: r.kind, name: String(r.name ?? '').trim().toUpperCase(), categoryId: r.categoryId != null ? String(r.categoryId) : null, fromAccount: r.fromAccount ?? null, toAccount: r.toAccount ?? null,
        amount: Number(r.amount), dayOfMonth: Number(r.dayOfMonth), startDate: r.startDate, endDate: r.endDate || null, isActive: r.isActive !== false };
    if (!['income', 'transfer'].includes(x.kind)) return { error: 'Choose income or transfer.' };
    if (!x.name || x.name.length > 191) return { error: 'Enter a name.' };
    if (x.kind === 'transfer') {
        if (!(x.fromAccount in ACCOUNTS) || !(x.toAccount in ACCOUNTS) || x.fromAccount === x.toAccount) return { error: 'Choose two different accounts.' };
        x.categoryId = null;
    } else {
        if (!x.categoryId) return { error: 'Choose an income category.' };
        x.fromAccount = x.toAccount = null;
    }
    if (!Number.isFinite(x.amount) || x.amount < 0.01) return { error: 'Amount must be at least 0.01.' };
    if (!Number.isInteger(x.dayOfMonth) || x.dayOfMonth < 1 || x.dayOfMonth > 31) return { error: 'Day of month is 1 to 31.' };
    if (!isDate(x.startDate)) return { error: 'Enter a valid start date.' };
    if (x.endDate && (!isDate(x.endDate) || x.endDate < x.startDate)) return { error: 'The end date cannot be before the start.' };
    return { rule: x };
}

/**
 * Everything one rule generates up to `today` (catching up missed months), and the rule's new state.
 * categories: { id: {type, rule} } for the income rows. Ids are fixed ('r<ruleId>-<date>') so running twice never duplicates.
 * max: safety cap on occurrences per run.
 */
export function runDue(rule, categories, today, max = 120) {
    const out = { entries: [], transfers: [], rule: { ...rule }, created: 0 };
    if (!rule.isActive || !rule.nextRunOn || rule.nextRunOn > today) return out;
    let run = rule.nextRunOn;
    while (run <= today && (!rule.endDate || run <= rule.endDate) && out.created < max) {
        const id = `r${rule.id}-${run}`;
        if (rule.kind === 'transfer') out.transfers.push({ id, date: run, name: rule.name, from: rule.fromAccount, to: rule.toAccount, amount: rule.amount });
        else {
            const c = categories[rule.categoryId];
            out.entries.push({ id, date: run, name: rule.name, categoryId: rule.categoryId, type: c ? c.type.toUpperCase() : 'INCOME', rule: c ? String(c.rule).toUpperCase() : '0', amount: rule.amount, account: null, cashType: null, client: null });
        }
        out.created++;
        out.rule.lastRunOn = run;
        run = occurrenceAfter(run, rule.dayOfMonth);
    }
    out.rule.nextRunOn = run;
    if (rule.endDate && run > rule.endDate) out.rule.isActive = false;
    return out;
}
