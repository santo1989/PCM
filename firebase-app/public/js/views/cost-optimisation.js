// Cost Optimisation: port of cost_optimisation.blade.php + partials/_cost_optimisation_{budget,pace,anomalies} + AnalyticsController::buildCostOptimisationData
// (FinancialAnalyticsService::livePace / anomalies in reports-a-logic.js, BudgetPredictor.compare for the budget table).
// Reads: month summaries (cached) + categories + budgets (data/ledger.js budgetPredictor, once per session). The PHP page polls its server every 30 s;
// here the data is already in the browser, so "Refresh" re-renders instead (no polling: it would only repeat reads of nothing new).
import { h, spinner, dateRangeFilter } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, savedBudget, frame, printBtn, goTo, contextCard, aiPanel } from './reports-a-kit.js';
import { budgetPredictor } from '../data/ledger.js';

const { nf } = L;

export async function render(el, ctx) {
    el.append(spinner());
    const { M, params, settings } = ctx, b = await loadBase(ctx), { mode, today, cs, csToday, cats } = b;
    const start = M.isDate(params.start_date) ? params.start_date : M.currentMonth(mode)[0], end = M.isDate(params.end_date) ? params.end_date : today;
    const c = L.costOptimisation(cs, cats, mode, end, today), key = L.ymOfLabel(c.ref.y, c.ref.m);
    const bva = (await budgetPredictor()).compare(key);
    const [ms, me] = M.monthRange(c.ref.y, c.ref.m, mode);
    const ai = L.aiInsights({ csAll: cs, csToday, cats, mode, start: ms, end: me, today, savedLines: await savedBudget(ctx, end) });
    const aiOut = L.aiInsights({ csAll: cs, csToday, cats, mode, start, end, today, savedLines: null }).outlook;
    ai.outlook = aiOut;
    const pc = L.periodContext({ csToday, cats, mode, start, end, today });
    const over = bva.total_actual - bva.total_budget;

    const budget = h('div', { class: 'card mb-4' },
        h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between align-items-center' },
            h('span', null, `${bva.label} · `, bva.budget_source === 'saved' ? 'budget saved for this month' : bva.budget_source === 'standing' ? 'standing monthly category budgets' : 'model estimate (no budget set)'),
            h('a', { href: `#/budgets?month=${bva.month}`, class: 'btn btn-sm btn-outline-primary' }, h('i', { class: 'bi bi-pencil-square' }), ' Edit budgets')),
        h('div', { class: 'card-body' },
            bva.budget_source === 'model' ? h('div', { class: 'alert alert-warning small' }, `No budget is set for ${bva.label}, so the figures below use what the model predicted. `, h('a', { href: `#/budgets?month=${bva.month}` }, 'Set budgets'), ' to track real limits.') : null,
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mb-0' },
                h('thead', null, h('tr', null, h('th', null, 'Category'), ['Budget', 'Actual', 'Difference', 'Used'].map((x) => h('th', { class: 'text-end' }, x)))),
                h('tbody', null, bva.rows.length ? bva.rows.map((r) => h('tr', { class: (r.budget > 0 ? r.actual > r.budget : r.actual > 0) ? 'table-danger' : '' }, h('td', null, r.name), h('td', { class: 'text-end' }, nf(r.budget)), h('td', { class: 'text-end' }, nf(r.actual)), h('td', { class: 'text-end' }, nf(r.gap)),
                    h('td', { class: 'text-end' }, r.used_percent === null ? '—' : `${r.used_percent}%`))) : h('tr', null, h('td', { colspan: 5, class: 'text-center text-muted' }, 'No budgets or spending for this month.'))),
                h('tfoot', null, h('tr', { class: `fw-bold ${over > 0 ? 'text-danger' : ''}` }, h('td', null, 'Total'), h('td', { class: 'text-end' }, nf(bva.total_budget)), h('td', { class: 'text-end' }, nf(bva.total_actual)), h('td', { class: 'text-end' }, nf(-over)),
                    h('td', { class: 'text-end' }, bva.total_budget > 0 ? `${Math.round(bva.total_actual / bva.total_budget * 100)}%` : '—'))))),
            bva.cuts.length ? h('div', { class: 'alert alert-info small mt-3 mb-0' }, h('strong', null, `${nf(bva.over_limit, 0)} over the 70% limit.`), ' To get back under it, cut: ',
                bva.cuts.flatMap((x, i) => [` ${x.name} `, h('strong', null, nf(x.amount, 0)), ' ', h('span', { class: 'text-muted' }, `(${x.rule})`), i < bva.cuts.length - 1 ? ',' : ''])) : null));

    const trio = (cols) => h('div', { class: 'row text-center' }, cols.map(([l, v, cls]) => h('div', { class: 'col-4' }, h('div', { class: 'small text-muted' }, l), h('div', { class: `fw-bold ${cls || ''}` }, v))));
    const pace = !c.paceRows.length ? h('div', { class: 'alert alert-info' }, 'Nothing is running hot yet this month compared to its historical daily pace. This section updates live as new expenses are entered — check back after a few more transactions, or as soon as any category starts spending faster than its usual rate.')
        : [h('div', { class: 'row mb-4' }, h('div', { class: 'col-md-4' }, h('div', { class: 'stat-card grad-2' }, h('div', { class: 'small opacity-75' }, 'Projected Overspend If This Pace Continues'), h('div', { class: 'fs-3 fw-bold' }, nf(c.totalProjectedOverspend))))),
            h('div', { class: 'row g-3 mb-4' }, c.paceRows.map((r) => h('div', { class: 'col-md-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' },
                h('div', { class: 'd-flex justify-content-between align-items-start mb-2' }, h('h5', { class: 'mb-0' }, r.category_name), h('span', { class: 'badge bg-danger' }, `+${nf(r.variance_percent, 0)}% pace`)), h('p', { class: 'text-muted small mb-3' }, r.suggestion),
                trio([[`Spent So Far (${r.days_elapsed}d)`, nf(r.month_to_date)], ['Projected Month Total', nf(r.projected_month_total), 'text-danger'], ['Usual Daily Rate', `${nf(r.historical_daily_pace)}/day`]]))))))];
    const anom = !c.suggestions.length ? h('div', { class: 'alert alert-light border' }, 'No categories have crossed their 90th-percentile ', h('em', null, 'full month'), " historical spend yet. This check needs at least 4 completed months of history per category and looks at full-month totals — it's a stricter, longer-horizon signal than the live pace section above, so it naturally stays quiet more often, especially early in a month.")
        : [h('div', { class: 'row mb-4' }, h('div', { class: 'col-md-4' }, h('div', { class: 'stat-card grad-4' }, h('div', { class: 'small opacity-75' }, 'Total Potential Saving This Month'), h('div', { class: 'fs-3 fw-bold' }, nf(Math.max(c.totalPotentialSaving, 0)))))),
            h('div', { class: 'row g-3' }, c.suggestions.map((r) => h('div', { class: 'col-md-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' },
                h('div', { class: 'd-flex justify-content-between align-items-start mb-2' }, h('h5', { class: 'mb-0' }, r.category_name), h('span', { class: 'badge bg-danger' }, `+${nf(r.over_percent, 0)}%`)), h('p', { class: 'text-muted small mb-3' }, r.suggestion),
                trio([['This Month', nf(r.current)], ['Typical Month (P90)', nf(r.p90_historical)], ['Potential Saving', nf(Math.max(r.potential_saving, 0)), 'text-success']]))))))];

    el.replaceChildren(h('div', { class: 'container-fluid pt-4' }, frame('cost-optimisation',
        h('div', { class: 'gradient-header mb-4' }, h('h2', { class: 'mb-1' }, 'Cost Optimisation'), h('div', { class: 'small' }, "Live view of where this month's spending is running hot — press Refresh to recalculate.")),
        dateRangeFilter({ from: start, to: end, mode, today, min: b.first, onApply: goTo(ctx, 'cost-optimisation'), note: "Analyzes the month (per the selected month method) the end date falls in: pace vs. historical daily rate, and full-month totals vs. each category's typical month.",
            actions: [h('span', { class: 'small text-muted align-self-center', id: 'costOptUpdatedAt' }, `Updated ${new Date().toLocaleTimeString()}`),
                h('button', { type: 'button', class: 'btn btn-outline-secondary flex-fill flex-md-grow-0', onclick: () => dispatchEvent(new HashChangeEvent('hashchange')) }, h('i', { class: 'bi bi-arrow-clockwise' }), ' Refresh'), printBtn()] }),
        contextCard(pc, settings),
        h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-bullseye' }), ' Budget vs Actual'), budget,
        h('h5', { class: 'mb-3 mt-4' }, h('i', { class: 'bi bi-speedometer2' }), ' Spending Pace This Month'), pace,
        h('h5', { class: 'mb-3 mt-4' }, h('i', { class: 'bi bi-graph-up' }), ' Full-Month Historical Anomalies'), anom,
        h('h5', { class: 'mb-3 mt-4' }, h('i', { class: 'bi bi-robot' }), ' AI Insight'), aiPanel(ai, { title: 'AI Recommendations', showAnomalies: false, page: 'cost-optimisation', cats, ctx }))));
}
