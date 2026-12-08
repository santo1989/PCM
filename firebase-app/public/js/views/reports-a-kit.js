// DOM pieces shared by the report pages of group A: data loading, the analytics-context card, the shared AI insights panel
// (partials/_ai_insights_panel + _ai_outlook) and the page frame. textContent only (h() never uses innerHTML).
import { h, spinner, reportNav, dateRangeFilter, confirmModal } from '../ui.js';
import { aiBox } from '../ai/explain.js';
import * as L from './reports-a-logic.js';

const { nf } = L;
export const fmt0 = (v) => nf(v, 0);

/** The month summaries as ledger cells, with categories and settings (reads: every month summary document once per session + categories). */
export async function loadBase(ctx) {
    const { db, M, settings } = ctx;
    const [months, cats] = await Promise.all([db.monthDocs(), db.categories()]);
    const mode = settings.periodMode, today = M.today(), cs = L.ledger(months, mode);
    return { months, cats, mode, today, cs, csToday: cs.filter((c) => c.date <= today), names: L.nameMap(cats), ...L.firstLast(cs) };
}
/** Saved budget lines of the label month holding `date` (ProjectedExpense rows), or null. */
export async function savedBudget(ctx, date) {
    const { y, m } = ctx.M.monthOf(date, ctx.settings.periodMode), b = await ctx.db.budget({ y, m });
    return b.source === 'saved' ? b.lines : null;
}
export const printBtn = () => h('button', { type: 'button', class: 'btn btn-outline-secondary flex-fill flex-md-grow-0', onclick: () => print() }, h('i', { class: 'bi bi-printer', 'aria-hidden': 'true' }), ' Print / PDF');
export const goTo = (ctx, route, keys = ['start_date', 'end_date']) => (r) => ctx.navigate(r ? `#/${route}?${keys[0]}=${r.from}&${keys[1]}=${r.to}` : `#/${route}`);

/** Page frame: report tabs, then the children; the whole thing is the export region. */
export const frame = (route, ...kids) => h('div', { class: 'container-fluid px-0', dataset: { exportRegion: '' } }, reportNav(route), ...kids);
export const stat = (label, value, cls = '', extra, title) => h('div', { class: 'col-md-2 col-6 mb-2' }, h('div', { class: 'card text-center h-100' },
    h('div', { class: 'card-body p-2' }, h('div', { class: 'text-muted small', title }, label), h('div', { class: `fw-bold ${cls}` }, value), extra || null)));
export const changeSpan = (p, goodWhenUp, plus = true) => (p == null ? h('span', { class: 'text-muted' }, 'N/A')
    : h('span', { class: (goodWhenUp ? p >= 0 : p <= 0) ? 'text-success' : 'text-danger' }, `${plus && p >= 0 ? '+' : ''}${nf(p, 1)}%`));
export const chartBox = (canvas, height = 300) => h('div', { style: `position:relative;height:${height}px` }, canvas);
/** Table with plain header cells and body rows (arrays of cell values/nodes). */
export const simpleTable = (head, body, cls = 'table table-bordered') => h('div', { class: 'table-responsive' }, h('table', { class: cls },
    h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, body)));

// ---------- components/analytics-context ----------
const CMP_NAMES = { previous_period: 'Previous period', same_period_last_year: 'Same dates last year', same_hijri_period_last_year: 'Same Hijri dates last year',
    average_3_months: '3-month average', average_6_months: '6-month average', average_12_months: '12-month average' };
const chg = (p, up) => (p === null || p === undefined ? h('span', { class: 'text-muted' }, '–') : h('span', { class: p == 0 ? 'text-muted' : ((up ? p >= 0 : p <= 0) ? 'text-success' : 'text-danger') }, `${p > 0 ? '+' : ''}${p}%`));

export function contextCard(c, settings) {
    const cur = c.current;
    const rows = Object.entries(c.compare).map(([key, r]) => h('tr', null,
        h('td', null, CMP_NAMES[key] ?? key, h('div', { class: 'small text-muted' }, `${r.from} – ${r.to}`, r.months !== undefined ? ` (${r.months} months, scaled)` : '')),
        ...[['income', true], ['expense', false], ['core', false]].flatMap(([f, up]) => [h('td', { class: 'text-end' }, fmt0(r[f])),
            h('td', { class: 'text-end' }, chg(r[`${f}_change_percent`], up),
                r[`${f}_real_change_percent`] != null && r[`${f}_real_change_percent`] !== r[`${f}_change_percent`] ? h('div', { class: 'small text-muted', title: "In today's taka, using Bangladesh CPI inflation" }, 'real ', chg(r[`${f}_real_change_percent`], up)) : null)])));
    const fc = ['income', 'core'].map((k) => { const f = c.forecast[k]; return f ? h('div', { class: 'col-md-6' }, h('div', { class: 'border rounded p-2 h-100' },
        h('div', { class: 'small text-muted' }, `Forecast ${k === 'income' ? 'Income' : 'Everyday spending'} ${f.month}`),
        h('div', { class: 'fw-bold' }, fmt0(f.expected), ' ', h('span', { class: 'small fw-normal text-muted' }, `likely ${fmt0(f.range_80[0])} – ${fmt0(f.range_80[1])}`)),
        h('span', { class: 'badge text-bg-light border' }, `Model: ${f.model}`, f.backtest_mase !== null ? ` · MASE ${f.backtest_mase}` : ''))) : null; }).filter(Boolean);
    const q = c.quality;
    return h('div', { class: 'card mb-4 analytics-context' },
        h('div', { class: 'card-header d-flex justify-content-between align-items-center flex-wrap gap-1' }, h('span', null, h('i', { class: 'bi bi-activity' }), ` Analytics for ${c.from} – ${c.to}`), h('a', { href: '#/analytics', class: 'small no-print' }, 'Full analytics →')),
        h('div', { class: 'card-body' },
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mb-3' },
                h('thead', null, h('tr', null, h('th', null, 'Compared with'), h('th', { class: 'text-end' }, 'Income'), h('th', { class: 'text-end' }, 'Change'), h('th', { class: 'text-end' }, 'Expense'), h('th', { class: 'text-end' }, 'Change'), h('th', { class: 'text-end' }, 'Everyday spending'), h('th', { class: 'text-end' }, 'Change'))),
                h('tbody', null, h('tr', { class: 'fw-bold' }, h('td', null, 'This period'), h('td', { class: 'text-end' }, fmt0(cur.income)), h('td'), h('td', { class: 'text-end' }, fmt0(cur.expense)), h('td'), h('td', { class: 'text-end' }, fmt0(cur.core)), h('td')), rows))),
            fc.length ? h('div', { class: 'row g-2 mb-3' }, fc) : null,
            h('div', { class: 'mb-3' }, aiBox({ page: 'period', metrics: c.insights.metrics, template: c.insights.template, title: 'Insights', settings })),
            h('div', { class: 'small text-muted' }, h('strong', null, 'Data quality:'), ' Amounts read exactly from the ledger; transfers between your own accounts are not counted. ',
                q.cut_at_today ? 'Figures run to today; the rest of the period has not happened yet. ' : '',
                q.months_without_entries ? `${q.months_without_entries} month(s) in the range have no entries. ` : '',
                'One-off purchases are not separated here (everyday spending = needs + wants). Comparison periods before the first entry are left out. "Real" changes compare both periods in today\'s taka using Bangladesh CPI inflation (some months estimated).')));
}

// ---------- partials/_ai_outlook ----------
export function outlookCard(o, cats, ctx) {
    if (!o) return null;
    const f = o.forecast, arrow = (p) => (p > 1 ? ['bi-arrow-up-right', 'rising'] : p < -1 ? ['bi-arrow-down-right', 'falling'] : ['bi-arrow-right', 'steady']);
    const [ii, iw] = arrow(o.trend.income), [ei, ew] = arrow(o.trend.expense), cur = Object.fromEntries(cats.filter((c) => c.type === 'EXPENSE').map((c) => [c.name, c.monthlyBudget]));
    const inputs = new Map(o.budgets.map((b) => [b.category, h('input', { type: 'number', min: '0', step: '100', class: 'form-control form-control-sm text-end', value: String(Math.trunc(b.suggested)), 'aria-label': `Budget for ${b.category}` })]));
    const apply = async (ev) => {
        ev.preventDefault();
        if (!(await confirmModal('Save these amounts as the monthly budgets for these categories?', { title: 'Set as budgets', ok: 'Save' }))) return;
        let n = 0;
        try {
            for (const [name, input] of inputs) {
                const c = cats.find((x) => x.type === 'EXPENSE' && x.name === name), v = input.value.trim();
                if (!c) continue;
                if (v !== '' && !(Number(v) >= 0)) throw new Error('Budgets must be 0 or more.');
                await ctx.db.saveCategory({ ...c, monthlyBudget: v === '' ? null : Number(v) }); n++;
            }
            ctx.refreshShell?.(); ctx.toast(`Monthly budgets saved for ${n} categories.`, 'success'); ctx.navigate('#/categories');
        } catch (e) { ctx.toast(e.message, 'danger'); }
    };
    const box = (label, value, cls, sub) => h('div', { class: 'col-12 col-md-4' }, h('div', { class: 'border rounded-3 p-3 h-100' }, h('div', { class: 'small text-muted' }, label), h('div', { class: `fs-4 fw-bold ${cls}` }, value), sub || null));
    return h('div', { class: 'card mt-4 ai-outlook' },
        h('div', { class: 'card-header d-flex flex-wrap justify-content-between align-items-center gap-2' }, h('span', null, h('i', { class: 'bi bi-stars' }), ` AI Outlook · next ${f.labels.length} months`),
            h('span', { class: 'small text-muted' }, `Learned from ${o.window.from} – ${o.window.to} · free, runs in your browser`)),
        h('div', { class: 'card-body' },
            h('div', { class: 'row g-3 mb-3' },
                box(`Income next month (${f.labels[0]})`, fmt0(f.income[0]), 'text-success', h('div', { class: 'small' }, h('i', { class: `bi ${ii}` }), ` ${iw} ${nf(Math.abs(o.trend.income), 1)}%/month`)),
                box('Expense next month', fmt0(f.expense[0]), 'text-danger', h('div', { class: 'small' }, h('i', { class: `bi ${ei}` }), ` ${ew} ${nf(Math.abs(o.trend.expense), 1)}%/month`)),
                box('Net (what you keep)', fmt0(f.net[0]), f.net[0] >= 0 ? 'text-success' : 'text-danger', o.savings_total > 0 ? h('div', { class: 'small' }, `Could rise by ~${fmt0(o.savings_total)} with the cuts below`) : null)),
            h('div', { class: 'row g-4' },
                h('div', { class: 'col-12 col-lg-4' }, h('h6', { class: 'mb-2' }, h('i', { class: 'bi bi-graph-up' }), ' Forecast'),
                    h('table', { class: 'table table-sm mb-0' }, h('thead', null, h('tr', null, h('th', null, 'Month'), h('th', { class: 'text-end' }, 'Income'), h('th', { class: 'text-end' }, 'Expense'), h('th', { class: 'text-end' }, 'Net'))),
                        h('tbody', null, f.labels.map((l, i) => h('tr', null, h('td', null, l), h('td', { class: 'text-end' }, fmt0(f.income[i])), h('td', { class: 'text-end' }, fmt0(f.expense[i])), h('td', { class: `text-end ${f.net[i] >= 0 ? 'text-success' : 'text-danger'}` }, fmt0(f.net[i]))))))),
                h('div', { class: 'col-12 col-lg-4' }, h('h6', { class: 'mb-2' }, h('i', { class: 'bi bi-scissors' }), ' Cost-cutting opportunities'),
                    o.savings.length ? o.savings.map((s) => [h('div', { class: 'd-flex justify-content-between gap-2 small py-1 border-bottom' }, h('span', { class: 'text-truncate', title: s.category }, s.category), h('span', { class: 'text-nowrap text-success fw-semibold' }, `save ~${fmt0(s.potential)}/mo`)),
                        h('div', { class: 'small text-muted mb-1' }, `Recent ${fmt0(s.recent)} vs usual ${fmt0(s.usual)} a month`)]) : h('p', { class: 'small text-muted mb-0' }, 'No category is running above its usual level. Nice.')),
                h('div', { class: 'col-12 col-lg-4' }, h('h6', { class: 'mb-2' }, h('i', { class: 'bi bi-bullseye' }), ` Suggested budgets for ${f.labels[0]}`),
                    h('form', { onsubmit: apply },
                        h('div', { style: 'max-height: 320px; overflow-y: auto;' }, h('table', { class: 'table table-sm mb-0 align-middle' },
                            h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', { class: 'text-end' }, 'Avg'), h('th', { class: 'text-end' }, 'Now'), h('th', { class: 'text-end' }, 'Budget'))),
                            h('tbody', null, o.budgets.map((b) => h('tr', null, h('td', { class: 'text-truncate', style: 'max-width: 140px;', title: b.category }, b.category), h('td', { class: 'text-end text-muted' }, fmt0(b.average)),
                                h('td', { class: 'text-end text-muted' }, (cur[b.category] || 0) > 0 ? fmt0(cur[b.category]) : '–'), h('td', { class: 'text-end', style: 'width: 110px;' }, inputs.get(b.category))))))),
                        h('div', { class: 'd-flex flex-wrap justify-content-between align-items-center gap-2 mt-2' },
                            h('span', { class: 'small text-muted' }, 'Lower of forecast and average, so the plan nudges spending down. Edit any amount first; empty = no budget.'),
                            h('button', { type: 'submit', class: 'btn btn-sm btn-primary' }, h('i', { class: 'bi bi-check2-circle' }), ' Set as budgets')))))));
}

// ---------- partials/_ai_insights_panel ----------
const sevBadge = (s) => (s === 'critical' ? 'danger' : s === 'high' ? 'warning' : 'info'), priBadge = (p) => (p === 'critical' ? 'danger' : p === 'high' ? 'warning' : 'secondary');
export function aiPanel(ai, { title = 'AI-Powered Insights', icon = 'bi-robot', headerClass = 'bg-info text-white', showAnomalies = true, page = 'report', cats = [], ctx } = {}) {
    const adv = L.mlAdvice(ai);
    const card = h('div', { class: 'card mt-4' },
        h('div', { class: `card-header ${headerClass} d-flex flex-wrap gap-2 justify-content-between align-items-center` }, h('span', null, h('i', { class: `bi ${icon}` }), ` ${title}`), h('span', { class: 'badge bg-light text-dark' }, 'Rule-based, built-in statistics')),
        h('div', { class: 'card-body' },
            ai.summary?.length ? h('div', { class: 'mb-3' }, ai.summary.map((i) => h('div', { class: `alert alert-${i.type} py-2 mb-2` }, i.message))) : null,
            h('div', { class: 'row' },
                showAnomalies ? h('div', { class: 'col-md-6' }, h('h6', null, h('i', { class: 'bi bi-exclamation-triangle' }), ` Anomalies (${(ai.anomalies || []).length})`),
                    (ai.anomalies || []).length ? ai.anomalies.map((a) => h('div', { class: `alert alert-${sevBadge(a.severity)} py-2 mb-2` }, h('div', { class: 'd-flex justify-content-between' }, h('strong', null, a.category), h('span', { class: `badge bg-${sevBadge(a.severity)}` }, a.severity)), h('div', { class: 'small' }, a.suggestion)))
                        : h('p', { class: 'text-muted small' }, 'No unusual spending detected for this period.')) : null,
                h('div', { class: showAnomalies ? 'col-md-6' : 'col-12' }, h('h6', null, h('i', { class: 'bi bi-lightbulb' }), ' Recommendations'),
                    (ai.recommendations || []).length ? ai.recommendations.map((r) => h('div', { class: 'mb-2' }, h('div', { class: 'd-flex justify-content-between' }, h('strong', null, r.title), h('span', { class: `badge bg-${priBadge(r.priority)}` }, r.priority)), h('div', { class: 'small text-muted' }, r.message)))
                        : h('p', { class: 'text-muted small' }, 'No recommendations right now.')))));
    return h('div', null, card, aiBox({ page: `panel:${page}`, metrics: adv.metrics, template: adv.template, title: 'AI recommendations (free AI)', settings: ctx?.settings }), outlookCard(ai.outlook, cats, ctx));
}
export { spinner, dateRangeFilter };
