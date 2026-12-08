// DOM pieces shared by Analytics, Financial Analysis and Interactive Dashboard: explanation cards (partials of analytics.blade.php),
// the analytics-context component, the AI outlook partial. Text only through h() (no innerHTML).
import { h, confirmModal } from './../ui.js';
import { explain, metricsKey, DEFAULT_MODEL } from '../ai/explain.js';
import { geminiKey } from '../data/prefs.js';
import { nf } from '../engine/analysis.js';

export const fmt = (v) => nf(v);
export const fmt2 = (v) => nf(v, 2);
const store = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };

const badge = (r) => (r.source === 'template'
    ? h('span', { class: 'badge text-bg-secondary', title: r.rejected || 'AI is off' }, 'Built-in text')
    : h('span', { class: 'badge text-bg-info' }, `AI: ${r.model} · numbers checked`));

/** Asks the AI (when the owner saved a key) for a rewrite of `template`; calls show(result). Never throws. */
export async function upgrade(page, metrics, template, settings, show) {
    try {
        const key = await geminiKey().catch(() => null);
        if (!key) return;
        const ck = metricsKey(page, metrics), ss = store(), cached = ss?.getItem(ck);
        if (cached) { try { show(JSON.parse(cached)); return; } catch { /* ask again */ } }
        const e = await explain(page, metrics, template, { key, model: settings?.aiModel || DEFAULT_MODEL });
        if (e.rejected === 'provider error') return;
        try { ss?.setItem(ck, JSON.stringify(e)); } catch { /* storage full */ }
        show(e);
    } catch { /* the rule-based text stays */ }
}

/** $explain(report, title, icon): card with the insights, "What to do" and the source badge. */
export function explainCard(report, title, icon, { metrics, template }, settings) {
    const head = h('div', { class: 'card-header d-flex justify-content-between align-items-center flex-wrap gap-1' });
    const ins = h('ul', { class: 'mb-2' }), act = h('ul', { class: 'mb-0' });
    const show = (r) => {
        head.replaceChildren(h('span', null, h('i', { class: `bi ${icon}` }), ` ${title}`), badge(r));
        ins.replaceChildren(...r.insights.map((s) => h('li', null, s)));
        act.replaceChildren(...r.actions.map((s) => h('li', null, s)));
    };
    show({ ...template, source: 'template', rejected: null });
    upgrade(report, metrics, template, settings, show);
    return h('div', { class: 'card mb-4' }, head, h('div', { class: 'card-body' }, ins, h('div', { class: 'small fw-bold mb-1' }, 'What to do'), act));
}

const changeSpan = (p, higherIsGood) => {
    if (p === null || p === undefined) return h('span', { class: 'text-muted' }, '–');
    const good = higherIsGood ? p >= 0 : p <= 0;
    return h('span', { class: p === 0 ? 'text-muted' : good ? 'text-success' : 'text-danger' }, `${p > 0 ? '+' : ''}${p}%`);
};
const NAMES = { previous_period: 'Previous period', same_period_last_year: 'Same dates last year', same_hijri_period_last_year: 'Same Hijri dates last year',
    average_3_months: '3-month average', average_6_months: '6-month average', average_12_months: '12-month average' };

/** components/analytics-context.blade.php. data = reportsb-data contextFor() result. */
export function contextCard({ ctx, metrics, template }, settings) {
    const cur = ctx.current, q = ctx.quality;
    const insightsBox = h('div', { class: 'mb-3' });
    const showIns = (i) => insightsBox.replaceChildren(
        h('div', { class: 'd-flex justify-content-between align-items-center mb-1' }, h('strong', { class: 'small' }, h('i', { class: 'bi bi-lightbulb' }), ' Insights'), badge(i)),
        h('ul', { class: 'mb-1' }, i.insights.map((s) => h('li', null, s))), h('ul', { class: 'mb-0 small' }, i.actions.map((s) => h('li', null, h('strong', null, 'Do:'), ` ${s}`))));
    showIns({ ...template, source: 'template', rejected: null });
    upgrade('period', metrics, template, settings, showIns);
    return h('div', { class: 'card mb-4 analytics-context' },
        h('div', { class: 'card-header d-flex justify-content-between align-items-center flex-wrap gap-1' },
            h('span', null, h('i', { class: 'bi bi-activity' }), ` Analytics for ${ctx.from} – ${ctx.to}`), h('a', { href: '#/analytics', class: 'small no-print' }, 'Full analytics →')),
        h('div', { class: 'card-body' },
            ctx.unusual ? h('div', { class: 'alert alert-warning py-2' }, h('i', { class: 'bi bi-exclamation-triangle' }), ` Spending this month (${fmt(cur.expense)}) is unusual: about ${fmt(ctx.unusual.usual)} is typical (${ctx.unusual.score} robust SDs).`) : null,
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mb-3' },
                h('thead', null, h('tr', null, h('th', null, 'Compared with'), ['Income', 'Change', 'Expense', 'Change', 'Everyday spending', 'Change'].map((t) => h('th', { class: 'text-end' }, t)))),
                h('tbody', null,
                    h('tr', { class: 'fw-bold' }, h('td', null, 'This period'), h('td', { class: 'text-end' }, fmt(cur.income)), h('td'), h('td', { class: 'text-end' }, fmt(cur.expense)), h('td'), h('td', { class: 'text-end' }, fmt(cur.core)), h('td')),
                    Object.entries(ctx.compare).map(([key, c]) => h('tr', null,
                        h('td', null, NAMES[key] ?? key, h('div', { class: 'small text-muted' }, `${c.from} – ${c.to}${c.months !== undefined ? ` (${c.months} months, scaled)` : ''}`)),
                        [['income', true], ['expense', false], ['core', false]].flatMap(([f, up]) => [h('td', { class: 'text-end' }, fmt(c[f])),
                            h('td', { class: 'text-end' }, changeSpan(c[`${f}_change_percent`], up),
                                (c[`${f}_real_change_percent`] ?? null) !== null && c[`${f}_real_change_percent`] !== c[`${f}_change_percent`]
                                    ? h('div', { class: 'small text-muted', title: "In today's taka, using Bangladesh CPI inflation" }, 'real ', changeSpan(c[`${f}_real_change_percent`], up)) : null)])))))),
            Object.keys(ctx.forecast).length ? h('div', { class: 'row g-2 mb-3' }, [['income', 'Income'], ['core', 'Everyday spending']].filter(([k]) => ctx.forecast[k]).map(([k, label]) => {
                const f = ctx.forecast[k];
                return h('div', { class: 'col-md-6' }, h('div', { class: 'border rounded p-2 h-100' }, h('div', { class: 'small text-muted' }, `Forecast ${label} ${f.month}`),
                    h('div', { class: 'fw-bold' }, fmt(f.expected), ' ', h('span', { class: 'small fw-normal text-muted' }, `likely ${fmt(f.range_80[0])} – ${fmt(f.range_80[1])}`)),
                    h('span', { class: 'badge text-bg-light border' }, `Model: ${f.model}${f.backtest_mase !== null ? ` · MASE ${f.backtest_mase}` : ''}`)));
            })) : null,
            insightsBox,
            ctx.transactions.length ? [h('div', { class: 'small fw-bold mb-1' }, h('i', { class: 'bi bi-exclamation-triangle' }), ' Unusual transactions in this period'),
                h('ul', { class: 'small mb-3' }, ctx.transactions.map((t) => h('li', null, `${t.date} · ${t.name} (${t.category}) · ${fmt(t.amount)} — ${t.reason}`)))] : null,
            h('div', { class: 'small text-muted' }, h('strong', null, 'Data quality:'),
                ' Amounts read exactly from the ledger; transfers between your own accounts are not counted.',
                q.cut_at_today ? ' Figures run to today; the rest of the period has not happened yet.' : '',
                cur.one_off ? ` ${q.one_offs} one-off purchases (${fmt(cur.one_off)}) are in expense but not in everyday spending.` : '',
                q.months_without_entries ? ` ${q.months_without_entries} month(s) in the range have no entries.` : '',
                ' Comparison periods before the first entry are left out. "Real" changes compare both periods in today\'s taka using Bangladesh CPI inflation (some months estimated).',
                ctx.detail ? '' : ' One-off purchases, regular payments and unusual transactions need your individual entries: open Analytics and press "Load details".')));
}

const arrow = (pct) => (pct > 1 ? ['bi-arrow-up-right', 'rising'] : pct < -1 ? ['bi-arrow-down-right', 'falling'] : ['bi-arrow-right', 'steady']);

/** partials/_ai_outlook.blade.php. onSaved() is called after the budgets were saved. */
export function outlookCard(outlook, { cats, db, toast }) {
    if (!outlook) return null;
    const f = outlook.forecast, [ii, iw] = arrow(outlook.trend.income), [ei, ew] = arrow(outlook.trend.expense), current = Object.fromEntries(cats.filter((c) => c.type === 'EXPENSE').map((c) => [c.name, c.monthlyBudget]));
    const inputs = new Map(outlook.budgets.map((b) => [b.category, h('input', { type: 'number', min: '0', step: '100', class: 'form-control form-control-sm text-end', value: String(Math.trunc(b.suggested)), 'aria-label': `Budget for ${b.category}` })]));
    const save = async () => {
        if (![...inputs.values()].every((i) => i.value === '' || Number(i.value) >= 0)) return toast('Budgets must be numbers of 0 or more.', 'warning');
        if (!(await confirmModal('Save these amounts as the monthly budgets for these categories?', { title: 'Set as budgets', ok: 'Save' }))) return;
        try {
            let n = 0;
            for (const c of cats.filter((x) => x.type === 'EXPENSE' && inputs.has(x.name))) { const v = inputs.get(c.name).value; await db.saveCategory({ ...c, monthlyBudget: v === '' ? null : Number(v) }); n++; }
            toast(`Monthly budgets saved for ${n} categories.`, 'success');
        } catch (e) { toast(e.message, 'danger'); }
    };
    const box = (label, value, cls, extra) => h('div', { class: 'col-12 col-md-4' }, h('div', { class: 'border rounded-3 p-3 h-100' }, h('div', { class: 'small text-muted' }, label), h('div', { class: `fs-4 fw-bold ${cls}` }, value), extra));
    return h('div', { class: 'card mt-4 ai-outlook' },
        h('div', { class: 'card-header d-flex flex-wrap justify-content-between align-items-center gap-2' }, h('span', null, h('i', { class: 'bi bi-stars' }), ` AI Outlook · next ${f.labels.length} months`),
            h('span', { class: 'small text-muted' }, `Learned from ${outlook.window.from} – ${outlook.window.to} · free, runs in your browser`)),
        h('div', { class: 'card-body' },
            h('div', { class: 'row g-3 mb-3' },
                box(`Income next month (${f.labels[0]})`, nf(f.income[0]), 'text-success', h('div', { class: 'small' }, h('i', { class: `bi ${ii}` }), ` ${iw} ${nf(Math.abs(outlook.trend.income), 1)}%/month`)),
                box('Expense next month', nf(f.expense[0]), 'text-danger', h('div', { class: 'small' }, h('i', { class: `bi ${ei}` }), ` ${ew} ${nf(Math.abs(outlook.trend.expense), 1)}%/month`)),
                box('Net (what you keep)', nf(f.net[0]), f.net[0] >= 0 ? 'text-success' : 'text-danger', outlook.savings_total > 0 ? h('div', { class: 'small' }, `Could rise by ~${nf(outlook.savings_total)} with the cuts below`) : null)),
            h('div', { class: 'row g-4' },
                h('div', { class: 'col-12 col-lg-4' }, h('h6', { class: 'mb-2' }, h('i', { class: 'bi bi-graph-up' }), ' Forecast'),
                    h('table', { class: 'table table-sm mb-0' }, h('thead', null, h('tr', null, h('th', null, 'Month'), ['Income', 'Expense', 'Net'].map((t) => h('th', { class: 'text-end' }, t)))),
                        h('tbody', null, f.labels.map((l, i) => h('tr', null, h('td', null, l), h('td', { class: 'text-end' }, nf(f.income[i])), h('td', { class: 'text-end' }, nf(f.expense[i])), h('td', { class: `text-end ${f.net[i] >= 0 ? 'text-success' : 'text-danger'}` }, nf(f.net[i]))))))),
                h('div', { class: 'col-12 col-lg-4' }, h('h6', { class: 'mb-2' }, h('i', { class: 'bi bi-scissors' }), ' Cost-cutting opportunities'),
                    outlook.savings.length ? outlook.savings.map((s) => [h('div', { class: 'd-flex justify-content-between gap-2 small py-1 border-bottom' }, h('span', { class: 'text-truncate', title: s.category }, s.category), h('span', { class: 'text-nowrap text-success fw-semibold' }, `save ~${nf(s.potential)}/mo`)),
                        h('div', { class: 'small text-muted mb-1' }, `Recent ${nf(s.recent)} vs usual ${nf(s.usual)} a month`)]) : h('p', { class: 'small text-muted mb-0' }, 'No category is running above its usual level. Nice.')),
                h('div', { class: 'col-12 col-lg-4' }, h('h6', { class: 'mb-2' }, h('i', { class: 'bi bi-bullseye' }), ` Suggested budgets for ${f.labels[0]}`),
                    h('div', { style: 'max-height: 320px; overflow-y: auto;' }, h('table', { class: 'table table-sm mb-0 align-middle' },
                        h('thead', null, h('tr', null, h('th', null, 'Category'), ['Avg', 'Now', 'Budget'].map((t) => h('th', { class: 'text-end' }, t)))),
                        h('tbody', null, outlook.budgets.map((b) => h('tr', null, h('td', { class: 'text-truncate', style: 'max-width: 140px;', title: b.category }, b.category), h('td', { class: 'text-end text-muted' }, nf(b.average)),
                            h('td', { class: 'text-end text-muted' }, (current[b.category] ?? 0) > 0 ? nf(current[b.category]) : '–'), h('td', { class: 'text-end', style: 'width: 110px;' }, inputs.get(b.category))))))),
                    h('div', { class: 'd-flex flex-wrap justify-content-between align-items-center gap-2 mt-2' },
                        h('span', { class: 'small text-muted' }, 'Lower of forecast and average, so the plan nudges spending down. Edit any amount first; empty = no budget.'),
                        h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: save }, h('i', { class: 'bi bi-check2-circle' }), ' Set as budgets'))))));
}

export const readFooter = (text) => h('p', { class: 'small text-muted mt-4 no-print' }, h('i', { class: 'bi bi-database', 'aria-hidden': 'true' }), ` ${text}`);
