// Predictive Budget: port of predictive_budget.blade.php + AnalyticsController::predictiveBudget.
// Reads: month summaries (cached) + categories + one saved budget. The per-category "best back-tested model" is the engine/timeseries ensemble
// (forecasts 1 to 3 months ahead, recursively; MASE and the PHP engine one-off removal are not available, so MASE is left out).
import { h, spinner, dateRangeFilter } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, savedBudget, frame, printBtn, goTo, aiPanel } from './reports-a-kit.js';

const { nf } = L;

export async function render(el, ctx) {
    el.append(spinner());
    const { M, params } = ctx, b = await loadBase(ctx), { mode, today, cs, csToday, cats } = b;
    const start = M.isDate(params.start_date) ? params.start_date : L.monthsAgo(mode, 6, today)[0], end = M.isDate(params.end_date) ? params.end_date : today;
    const p = L.predictiveBudget(cs, cats, mode, start, end, today);
    const ai = L.aiInsights({ csAll: cs, csToday, cats, mode, start, end, today, savedLines: await savedBudget(ctx, end) });

    el.replaceChildren(h('div', { class: 'container-fluid pt-4' }, frame('predictive-budget',
        h('div', { class: 'gradient-header mb-4' }, h('h2', { class: 'mb-1' }, 'Predictive Budget'), h('div', { class: 'small' },
            `Budget per category for ${p.targetLabel ?? 'the next month'}, from the model that forecast each category best when tested on past months (one-off purchases left out; the old linear trend is shown for comparison) — an automatic alternative to `,
            h('a', { href: '#/budget-projection', class: 'text-white text-decoration-underline' }, 'Budget Projection'), "'s manual reduction-percent approach. Shown side by side so you can compare the two, not as a replacement.")),
        dateRangeFilter({ from: start, to: end, mode, today, min: b.first, onApply: goTo(ctx, 'predictive-budget'), actions: [printBtn()], note: 'History window used for the forecast; it predicts the month right after the end date.' }),
        !p.rows.length ? h('div', { class: 'alert alert-info' }, 'Not enough expense history yet to build a forecast.') : [
            h('div', { class: 'row mb-4' }, h('div', { class: 'col-md-4' }, h('div', { class: 'stat-card grad-1' }, h('div', { class: 'small opacity-75' }, `Total predicted for ${p.targetLabel}`), h('div', { class: 'fs-3 fw-bold' }, nf(p.totalPredicted)), h('div', { class: 'small opacity-75' }, `previous linear method: ${nf(p.totalLinear)}`)))),
            h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered table-hover table-responsive-cards' },
                h('thead', null, h('tr', null, ['Category', 'History (oldest → newest)', `Predicted ${p.targetLabel}`, 'Likely range (80%)', 'Model · accuracy', 'Previous linear method'].map((x) => h('th', null, x)))),
                h('tbody', null, p.rows.map((r) => h('tr', null, h('td', { 'data-label': 'Category' }, r.category), h('td', { 'data-label': 'History' }, h('span', { class: 'small text-muted' }, r.last_6_months.map((v) => nf(v, 0)).join(' → '))),
                    h('td', { 'data-label': 'Predicted Next Month', class: 'fw-bold' }, nf(r.predicted_next_month)), h('td', { 'data-label': 'Range' }, h('span', { class: 'small text-muted' }, `${nf(r.lower, 0)} – ${nf(r.upper, 0)}`)),
                    h('td', { 'data-label': 'Model' }, h('span', { class: 'badge text-bg-light border' }, r.model, r.mase !== null ? ` · MASE ${r.mase}` : ''), r.note ? h('div', { class: 'small text-muted' }, r.note) : null),
                    h('td', { 'data-label': 'Previous linear method', class: 'text-muted' }, nf(r.linear_prediction))))))),
                h('p', { class: 'small text-muted mb-0' }, `The forecast uses every completed month before ${p.targetLabel}, not only the window above; the history column still shows the window. Full details on the `, h('a', { href: '#/analytics' }, 'Analytics'), ' page.')))],
        aiPanel(ai, { title: `AI Trend Explanation (${start} to ${end})`, icon: 'bi-bar-chart-line', headerClass: 'bg-primary text-white', page: 'predictive-budget', cats, ctx }))));
}
