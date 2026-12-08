// Pure helpers of the Freelance & Business pages (ventures, ventures-invoice, ventures-print).
import { addDays } from '../engine/ventures.js';
import { parse } from '../model.js';

export const fmt2 = (v) => Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (v) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(1)}%`);
export const tone = (v) => (Math.abs(v) < 0.005 ? '' : v < 0 ? 'text-danger' : 'text-success');
export const dmy = (s) => parse(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const monthYear = (s) => parse(s).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "MAY 07, 2026" as printed on invoices. */
export const printDate = (s) => parse(s).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'UTC' }).toUpperCase().replace(',', ',');
export const slashDate = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
export const BADGE = { Paid: 'text-bg-success', Overdue: 'text-bg-danger', 'Partly paid': 'text-bg-warning', Due: 'text-bg-warning' };
export const EVERY = [[1, 'month'], [3, '3 months'], [6, '6 months'], [12, 'year'], [24, '2 years'], [36, '3 years']];

/** Carbon::diffForHumans for a date against today ("in 3 days", "2 days ago"). */
export function rel(date, today) {
    const n = Math.round((parse(date) - parse(today)) / 864e5), a = Math.abs(n);
    if (n === 0) return 'today';
    const [v, u] = a >= 365 ? [Math.floor(a / 365), 'year'] : a >= 30 ? [Math.floor(a / 30), 'month'] : a >= 7 ? [Math.floor(a / 7), 'week'] : [a, 'day'];
    return n > 0 ? `in ${v} ${u}${v > 1 ? 's' : ''}` : `${v} ${u}${v > 1 ? 's' : ''} ago`;
}
export const everyLabel = (m) => (m % 12 === 0 ? (m === 12 ? 'year' : `${m / 12} years`) : m === 1 ? 'month' : `${m} months`);

/** Blank or prefilled invoice for the form (VentureBillingController::create). source = a schedule, or an invoice to copy. */
export function draft({ schedule = null, copy = null, venture = 'freelance', today, number, kind = null }) {
    const s = schedule ?? copy;
    return { venture: s?.venture ?? venture, type: copy?.type ?? 'Bill', client: s?.client ?? '', billTo: s?.billTo ?? '', date: today, dueDate: schedule ? schedule.nextDue : addDays(today, 15),
        items: s?.items?.length ? s.items.map((i) => ({ ...i })) : [{ description: '', period: '', qty: 1, rate: '' }], notes: copy?.notes ?? 'Tax is not applicable', number, scheduleId: schedule?.id ?? null, kind };
}

/** Amount of one printed line. */
export const lineAmount = (it) => Number(it.qty ?? 1) * Number(it.rate ?? 0);
export const money = (v) => `${fmt2(v)} TK`;
export const lineMoney = (a) => (a < 0 ? `− ${money(-a)}` : money(a));
