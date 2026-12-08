// Budget Projection: port of projection_report.blade.php + ReportController::Budge_Projection / calculateAndSaveBudget and
// AnalyticsController::budgetForecast / compareActual / budgetVsActual (engine/budget.js BudgetPredictor does the forecasting).
// Reads: month summaries + categories + budgets (data/ledger.js budgetPredictor: once per session, plus the DPS/FD/INVESTMENT rows, a few hundred documents).
// The "Multi-Year Monthly Averages" card needs per-entry counts, so it reads every entry once, only when you press its button.
// Writes: only "Save Next Month's Budget" (db.saveBudget) after an explicit press and confirmation.
import { h, spinner, dateRangeFilter, openModal, confirmModal, chart } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, savedBudget, frame, chartBox, printBtn, goTo, aiPanel } from './reports-a-kit.js';
import { budgetPredictor, forgetLedger } from '../data/ledger.js';
import { entryRows } from './reports-a-data.js';

const { nf } = L;
let live = [];
const fmt0 = (n) => Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 });

export async function render(el, ctx) {
    el.append(spinner());
    live.forEach((c) => c.destroy()); live = [];
    const { M, params, settings, db, toast } = ctx, b = await loadBase(ctx), { mode, today, cs, csToday, cats, names } = b;
    const has = M.isDate(params.start_date) && M.isDate(params.end_date), start = has ? params.start_date : null, end = has ? params.end_date : null;
    const reduction = Math.max(0, Math.min(0.9, Number(params.reduction_percent) || 0));
    const cur = M.monthOf(today, mode), nxt = M.shiftMonth(cur, 1), nKey = L.ymOfLabel(nxt.y, nxt.m), cKey = L.ymOfLabel(cur.y, cur.m);
    const predictor = await budgetPredictor();
    const saved = await savedBudget(ctx, today);
    const columns = L.historyColumns(cs, mode, today, start, end, saved), prediction = predictor.predict(nKey, reduction), a = predictor.analytics(nKey);
    const [aiS, aiE] = has ? [start, end] : M.currentMonth(mode);
    const ai = L.aiInsights({ csAll: cs, csToday, cats, mode, start: aiS, end: aiE, today, savedLines: saved });
    const expCats = cats.filter((c) => c.type === 'EXPENSE').sort((x, y) => Number(x.id) - Number(y.id));
    const planBy = new Map(prediction.rows.map((r) => [r.category_id, r])), M_ = L.METHOD_NAMES;

    // ---- forecast chart + compare with actual ----
    const fcCanvas = h('canvas', { role: 'img', 'aria-label': 'Forecasted total expense' });
    const cmpBody = h('tbody', null, h('tr', null, h('td', { colspan: 4, class: 'text-center text-muted' }, 'Loading…')));
    const cmpPanel = h('div', { class: 'mt-4', style: 'display: none;' }, h('h6', null, 'Actual vs. Projected — most recent month with a saved projection'),
        h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-bordered' }, h('thead', null, h('tr', null, ['Category', 'Projected', 'Actual', 'Utilization'].map((x) => h('th', null, x)))), cmpBody)));
    const toggleCompare = () => {
        const open = cmpPanel.style.display === 'none';
        cmpPanel.style.display = open ? 'block' : 'none';
        if (!open) return;
        const rows = L.budgetUtilization(saved, L.spendByCatMonth(cs), names, cKey);
        cmpBody.replaceChildren(...(rows.length ? rows.map((r) => h('tr', null, h('td', null, r.category_name), h('td', null, r.projected.toLocaleString(undefined, { minimumFractionDigits: 2 })), h('td', null, r.actual.toLocaleString(undefined, { minimumFractionDigits: 2 })),
            h('td', null, h('span', { class: `badge ${r.utilization_percent > 100 ? 'bg-danger' : 'bg-success'}` }, `${r.utilization_percent.toFixed(0)}%`))))
            : [h('tr', null, h('td', { colspan: 4, class: 'text-center text-muted' }, 'No saved budget projection found for the current month yet — use "Calculate & Save Next Month\'s Budget" above first.'))]));
    };

    // ---- analytics KPIs ----
    const kpi = (label, value, hint = '', cls = '') => h('div', { class: 'col-6 col-md-4 col-xl-3' }, h('div', { class: 'border rounded p-2 h-100' }, h('div', { class: 'small text-muted' }, label), h('div', { class: `fs-5 fw-semibold ${cls}` }, value), hint ? h('div', { class: 'small text-muted' }, hint) : null));
    const weights = Object.entries(a.weights).map(([m, w]) => `${M_[m] ?? m} ${w}%`).join(', ');

    // ---- projected budget table ----
    const inputs = [];
    const totalOut = h('strong', { id: 'totalProjectedOutput' }, '0.00');
    const calcTotal = () => { totalOut.textContent = inputs.reduce((s, i) => s + (parseFloat(i.value) || 0), 0).toFixed(2); };
    const tableRows = expCats.map((c) => {
        const avg = columns.avg[c.id] ?? 0, last = columns.last[c.id] ?? 0, plan = planBy.get(String(c.id)), proj = columns.saved[c.id];
        if (!(avg > 0 || last > 0 || plan)) return null;
        const inp = h('input', { type: 'text', id: `projectedExpense${c.id}`, class: 'form-control form-control-sm projectedExpenseInput', value: (plan?.budget ?? 0).toFixed(2), readonly: true,
            dataset: { forecast: plan?.forecast ?? 0, rule: plan?.rule ?? 'OTHER', avg, last, cat: c.id, catname: c.name } });
        inputs.push(inp);
        return h('tr', null, h('td', null, `${c.name} `, h('span', { class: 'badge bg-light text-dark border' }, plan?.rule ?? (c.rule && c.rule !== '0' ? c.rule : 'OTHER'))), h('td', null, nf(avg)), h('td', null, nf(last)), h('td', null, proj === undefined ? '—' : nf(proj)),
            h('td', null, nf(plan?.forecast ?? 0), plan ? h('div', { class: 'small text-muted' }, `${nf(plan.lo, 0)}–${nf(plan.hi, 0)} · ${M_[plan.method] ?? plan.method}`) : null), h('td', null, inp));
    }).filter(Boolean);
    calcTotal();

    const reductionInput = h('input', { type: 'number', step: '0.01', min: '0', max: '0.9', class: 'form-control', id: 'reduction_percent', value: String(params.reduction_percent ?? 0),
        onchange: (e) => ctx.navigate(`#/budget-projection?${new URLSearchParams({ ...params, reduction_percent: e.target.value || 0 })}`) });

    const preview = () => {
        const mi = inputs.map((i) => ({ i, m: h('input', { type: 'number', step: '0.01', min: '0', class: 'form-control modalProjectedInput', value: (parseFloat(i.value) || 0).toFixed(2) }) }));
        const mt = h('strong', null, '0.00'), sumM = () => { mt.textContent = mi.reduce((s, x) => s + (parseFloat(x.m.value) || 0), 0).toFixed(2); };
        mi.forEach((x) => x.m.addEventListener('input', sumM)); sumM();
        const dlg = openModal({ title: 'Preview & Edit Projected Expenses', body: [h('p', { class: 'small text-muted' }, 'You can tweak per-category projected amounts here before saving.'),
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered' }, h('thead', null, h('tr', null, ['Category', 'AI Forecast', 'Projected'].map((x) => h('th', null, x)))),
                h('tbody', null, mi.map((x) => h('tr', null, h('td', null, x.i.dataset.catname || `Category ${x.i.dataset.cat}`), h('td', null, (parseFloat(x.i.dataset.forecast) || 0).toFixed(2)), h('td', null, x.m)))),
                h('tfoot', null, h('tr', null, h('td', { colspan: 2, class: 'text-end' }, h('strong', null, 'Total')), h('td', null, mt)))))],
            footer: [h('button', { type: 'button', class: 'btn btn-secondary', 'data-bs-dismiss': 'modal' }, 'Close'), h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { mi.forEach((x) => { x.i.value = (parseFloat(x.m.value) || 0).toFixed(2); }); calcTotal(); dlg.close(); } }, 'Apply & Close')] });
    };
    const saveNext = async () => {
        if (!(await confirmModal('This will overwrite any existing projected budget for next month.', { title: "Save next month's budget?", ok: 'Yes, save it' }))) return;
        const plan = predictor.predict(nKey, reduction);
        if (plan.income <= 0) return toast('No salary found in the last months. Cannot calculate budget.', 'danger');
        const posted = inputs.map((i) => [String(i.dataset.cat), parseFloat(i.value) || 0]).filter(([, v]) => v > 0);
        const src = posted.length ? posted : plan.rows.map((r) => [r.category_id, r.budget]);
        const lines = {};
        for (const [id, v] of src) if (!M.NOT_SPENDING.includes(id) && expCats.some((c) => String(c.id) === id) && v > 0) lines[id] = Math.ceil(v);
        try { await db.saveBudget(nxt, lines); forgetLedger(); ctx.refreshShell?.(); toast('Dynamic budget for next month has been calculated and saved successfully!', 'success'); dispatchEvent(new HashChangeEvent('hashchange')); }
        catch (e) { toast(e.message, 'danger'); }
    };

    // ---- Budget vs Actual modal ----
    const bva = () => {
        const mi = h('input', { type: 'month', class: 'form-control w-auto', id: 'bvaMonth', value: cKey.slice(0, 7), min: b.first ? M.monthKey(b.first, mode) : null, max: cKey });
        const srcEl = h('span', { class: 'small text-muted' }), cards = h('div', { class: 'row g-2 mb-3' }), adv = h('div'), body = h('tbody', null);
        const card = (label, value, cls, hint) => h('div', { class: 'col-6 col-lg-3' }, h('div', { class: 'border rounded p-2 h-100' }, h('div', { class: 'small text-muted' }, label), h('div', { class: `fs-5 fw-semibold ${cls || ''}` }, value), hint ? h('div', { class: 'small text-muted' }, hint) : null));
        const load = () => {
            const d = predictor.compare(mi.value);
            srcEl.textContent = d.budget_source === 'saved' ? `Budget: saved projection for ${d.label}` : d.budget_source === 'standing' ? `Budget: standing monthly category budgets (none saved for ${d.label})` : `Budget: what the model predicted before ${d.label} began (no saved budget)`;
            const pct = d.actual_percent_of_income;
            cards.replaceChildren(card(`Salary${d.income_source === 'estimated' ? ' (est.)' : ''}`, fmt0(d.income)), card('70% limit', fmt0(d.limit), '', `DPS/FD counted: ${fmt0(d.installments_counted)} of ${fmt0(d.installments)}`),
                card('Budget / Actual', `${fmt0(d.total_budget)} / ${fmt0(d.total_actual)}`, d.total_actual > d.total_budget ? 'text-danger' : 'text-success'), card('Spent of salary', pct === null ? '—' : `${pct}%`, pct === null ? '' : pct > 70 ? 'text-danger' : 'text-success', 'expenses + counted DPS/FD'));
            const al = [];
            if (d.over_limit > 0) al.push(h('div', { class: 'alert alert-danger small mb-2' }, h('strong', null, `${fmt0(d.over_limit)} over the 70% limit${d.is_current ? ' so far' : ''}.`), ' To get back under it, cut: ',
                d.cuts.length ? d.cuts.flatMap((c, i) => [i ? ', ' : '', c.name, ' ', h('strong', null, fmt0(c.amount)), ' ', h('span', { class: 'text-muted' }, `(${c.rule})`)]) : 'savings/DPS lines alone exceed the limit — raise income or lower installments.'));
            else if (d.income > 0) al.push(h('div', { class: 'alert alert-success small mb-2' }, `Within the 70% limit — ${fmt0(d.limit - d.total_actual)} to spare${d.is_current ? ' for the rest of the month' : ''}.`));
            const rep = d.rows.filter((r) => r.overruns >= 3 && r.rule !== 'SAVINGS');
            if (rep.length) al.push(h('div', { class: 'alert alert-warning small mb-2' }, h('strong', null, 'Repeat overspending'), ` (beat the model budget in 3+ of the last 6 months): ${rep.map((r) => `${r.name} (${r.overruns}/6)`).join(', ')}. Set a fixed weekly cap for these or move them to a separate account.`));
            const un = d.rows.filter((r) => r.unusual);
            if (un.length) al.push(h('div', { class: 'alert alert-info small mb-2' }, h('strong', null, 'Unusual this month'), ` (above the model's 80% expected range): ${un.map((r) => `${r.name} ${fmt0(r.actual)} vs ≤${fmt0(r.expected_hi)}`).join(', ')}. Check whether these were one-offs or a new normal.`));
            if (d.accuracy !== null) al.push(h('div', { class: 'small text-muted mb-2' }, `Model back-test: total forecast was off by ±${d.accuracy}% on average over the previous 6 months; models and weights are re-fitted every month.`));
            adv.replaceChildren(...al);
            body.replaceChildren(...(d.rows.length ? d.rows.map((r) => {
                const u = r.used_percent;
                return h('tr', null, h('td', null, `${r.name} `, h('span', { class: 'badge bg-light text-dark border' }, r.rule), r.unusual ? [' ', h('span', { class: 'badge bg-danger', title: `Above the 80% expected range (${fmt0(r.expected_lo)}–${fmt0(r.expected_hi)})` }, 'unusual')] : null),
                    h('td', { class: 'text-end' }, fmt0(r.budget)), h('td', { class: 'text-end' }, fmt0(r.actual)), h('td', { class: `text-end ${r.gap < 0 ? 'text-danger fw-semibold' : 'text-success'}` }, `${r.gap < 0 ? '−' : '+'}${fmt0(Math.abs(r.gap))}`),
                    h('td', null, u === null ? h('span', { class: 'badge bg-secondary' }, 'no budget') : h('div', { class: 'progress', style: 'height:18px', role: 'progressbar', 'aria-valuenow': u, 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('div', { class: `progress-bar ${u > 100 ? 'bg-danger' : u > 80 ? 'bg-warning' : 'bg-success'}`, style: `width:${Math.min(u, 100)}%` }, `${u}%`))));
            }) : [h('tr', null, h('td', { colspan: 5, class: 'text-center text-muted' }, `No expenses or budget for ${d.label}.`))]));
        };
        const shift = (n) => { const v = L.shiftYm(mi.value, n); if ((mi.min && v < mi.min) || (mi.max && v > mi.max)) return; mi.value = v; load(); };
        mi.addEventListener('change', () => { if (mi.value) load(); });
        openModal({ title: [h('i', { class: 'bi bi-bar-chart-steps' }), ' Budget vs Actual'], size: 'xl', body: [
            h('div', { class: 'd-flex flex-wrap gap-2 align-items-center mb-3' }, h('button', { type: 'button', class: 'btn btn-outline-secondary', 'aria-label': 'Previous month', onclick: () => shift(-1) }, h('i', { class: 'bi bi-chevron-left' })), mi,
                h('button', { type: 'button', class: 'btn btn-outline-secondary', 'aria-label': 'Next month', onclick: () => shift(1) }, h('i', { class: 'bi bi-chevron-right' })), srcEl), cards, adv,
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-bordered align-middle' }, h('thead', null, h('tr', null, h('th', null, 'Category'), ['Budget', 'Actual', 'Gap'].map((x) => h('th', { class: 'text-end' }, x)), h('th', { style: 'min-width:120px' }, 'Used'))), body))] });
        load();
    };

    // ---- multi-year averages (on demand) ----
    const multiBox = h('div', { class: 'tab-content mt-3' });
    const loadMulti = async (btn) => {
        btn.disabled = true; btn.textContent = 'Loading…';
        try { multiBox.replaceChildren(multiYear(L.multiYearAverages(await entryRows(), expCats.map((c) => c.id), mode), expCats)); } catch (e) { btn.disabled = false; btn.textContent = 'Load multi-year averages'; toast(e.message, 'danger'); }
    };
    const multiBtn = h('button', { type: 'button', class: 'btn btn-outline-primary', onclick: (e) => loadMulti(e.currentTarget) }, 'Load multi-year averages');

    const mnth = L.MONTH_NAMES[nxt.m - 1];
    el.replaceChildren(h('div', null, h('div', { class: 'container' }, frame('budget-projection',
        dateRangeFilter({ from: start, to: end, mode, today, min: b.first, onApply: goTo(ctx, 'budget-projection'), actions: [printBtn()],
            note: "Filters the Avg Expense column and the AI panel. This month's income, last month's expense and next month's projection always use the current/adjacent calendar month." }),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-header d-flex justify-content-between align-items-center' }, h('span', null, h('i', { class: 'bi bi-graph-up' }), ' Forecasted Total Expense (Linear Regression)'),
            h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary', onclick: toggleCompare }, h('i', { class: 'bi bi-clipboard-data' }), ' Compare with Actual')),
            h('div', { class: 'card-body' }, chartBox(fcCanvas, 300), h('div', { class: 'small text-muted mt-2' }, 'Shaded band is a naive +/- one residual-standard-error range around the trend line, not a rigorous statistical confidence interval — treat it as "plausible range," not a guarantee.'), cmpPanel),
            aiPanel(ai, { title: `AI-Powered Budget Insights (${has ? `${start} to ${end}` : 'This Month'})`, page: 'budget-projection', cats, ctx }))),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-cpu' }), ` Budget Analytics — ${a.label} (local AI, from your expense & hand-cash data)`), h('div', { class: 'card-body' },
            h('div', { class: 'row g-2' }, kpi('Expected spend', nf(a.spend_forecast, 0), `80% range ${nf(a.spend_lo, 0)}–${nf(a.spend_hi, 0)}`),
                kpi('Spending cap', nf(a.spend_cap, 0), `70% of ${nf(a.income, 0)} salary${a.income_source === 'forecast' ? ' (forecast)' : ''} − counted DPS/FD`),
                kpi('Chance of breaking 70%', a.overspend_risk === null ? '—' : `${a.overspend_risk}%`, 'normal model of past misses', (a.overspend_risk ?? 0) >= 50 ? 'text-danger' : 'text-success'),
                kpi('Spending trend', `${a.trend_per_month >= 0 ? '+' : '−'}${nf(Math.abs(a.trend_per_month), 0)}/mo`, 'Theil–Sen slope, last 12 months', a.trend_per_month > 0 ? 'text-danger' : 'text-success'),
                kpi('Savings rate', a.savings_rate === null ? '—' : `${a.savings_rate}%`, 'median of last 6 months (salary − spend)', (a.savings_rate ?? 0) < 20 ? 'text-danger' : 'text-success'),
                kpi('Cash runway', a.runway_months === null ? '—' : `${a.runway_months} months`, `liquid ${nf(a.liquid, 0)} ÷ monthly outflow`, (a.runway_months ?? 0) < 6 ? 'text-warning' : 'text-success'),
                kpi('Emergency fund', `${nf(a.liquid, 0)} / ${nf(a.emergency_target, 0)}`, 'liquid vs 6 months of needs', a.liquid < a.emergency_target ? 'text-warning' : 'text-success'),
                kpi('DPS / FD installments', `${nf(a.installments, 0)}/mo`, `14% share ${nf(a.installments_target, 0)} + 20% savings ${nf(a.savings_target, 0)}`),
                kpi('Investing', `${nf(a.invest_monthly, 0)}/mo`, `target 10% = ${nf(a.invest_target, 0)}`, a.invest_monthly < a.invest_target ? 'text-warning' : 'text-success'),
                kpi('Long-term savings', nf(a.long_term, 0), `FD + DPS balances; stocks ${nf(a.invested_balance, 0)}`), kpi('Model accuracy', a.accuracy === null ? '—' : `±${a.accuracy}%`, 'back-test error, last 6 months')),
            h('details', { class: 'small text-muted mt-3' }, h('summary', null, 'How the forecast is made'), `Each category's monthly history is cleaned with a Hampel filter (one-off spikes removed, recurring seasonal peaks kept), then six models compete: seasonal naive, weighted moving average, exponential smoothing, damped-trend Holt, Holt-Winters (12-month season) and Croston/SBA for irregular spending. Every model is re-fitted and tested on each of the last 6 months; the forecast is their blend weighted by 1/error², shifted by the median past miss (learned bias), with an 80% range from the back-test errors. Total-spend mix this month: ${weights}.`))),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between align-items-center' }, h('span', null, h('i', { class: 'bi bi-calculator' }), ` Projected Monthly Budget — ${mnth} ${nxt.y}`),
            h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: bva }, h('i', { class: 'bi bi-bar-chart-steps' }), ' Budget vs Actual (month-wise)')),
            h('div', { class: 'card-body' }, h('p', { class: 'small text-muted mb-3' }, "Budget = each category's forecast, less your extra reduction, cut to the spending cap: wants first (up to 60%), then other (40%), then needs (20%). Savings-rule lines are never cut."),
                h('div', { class: 'row g-2 align-items-end mb-3' }, h('div', { class: 'col-12 col-md-4' }, h('label', { for: 'reduction_percent', class: 'form-label small mb-1' }, 'Extra reduction target (0.10 = 10%)'), reductionInput),
                    h('div', { class: 'col-12 col-md-8 d-flex flex-wrap gap-2' }, h('button', { type: 'button', class: 'btn btn-secondary flex-fill flex-md-grow-0', onclick: preview }, 'Preview & Edit'), h('button', { type: 'button', class: 'btn btn-primary flex-fill flex-md-grow-0', onclick: saveNext }, "Save Next Month's Budget"))),
                h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered table-sm align-middle' },
                    h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', null, 'Avg Monthly Expense', h('div', { class: 'small text-muted fw-normal' }, `${columns.label} (${columns.months} months)`)), h('th', null, 'Last Month Expensed', h('div', { class: 'small text-muted fw-normal' }, columns.last_label)),
                        h('th', null, 'This Month Saved Budget', h('div', { class: 'small text-muted fw-normal' }, `${columns.saved_label}${Object.keys(columns.saved).length ? '' : ' — none saved'}`)), h('th', null, 'AI Forecast ', h('span', { class: 'small text-muted fw-normal' }, '(80% range · best model)')), h('th', null, 'Next Month Budget'))),
                    h('tbody', null, tableRows),
                    h('tfoot', null, h('tr', null, h('td', { colspan: 2 }, h('strong', null, `Salary${prediction.income_source === 'forecast' ? ' (forecast)' : ''}:`), ' ', h('strong', null, nf(prediction.income)), h('div', { class: 'small text-muted' }, `70% = ${nf(prediction.limit)}`)),
                        h('td', { colspan: 2 }, h('strong', null, 'Spending cap:'), ' ', h('strong', null, nf(prediction.spend_cap)), h('div', { class: 'small text-muted' }, `after ${nf(prediction.installments_counted, 0)} of ${nf(prediction.installments, 0)} DPS/FD installments`)),
                        h('td', null, h('strong', null, nf(prediction.total_forecast))), h('td', null, h('strong', null, 'Total:'), ' ', totalOut)))) ),
                prediction.gap > 0 ? h('div', { class: 'alert alert-danger small mb-0' }, h('strong', null, `Structural gap: ${nf(prediction.gap, 0)}.`), ` Even after the maximum realistic cuts, next month's spending (${nf(prediction.total_budget, 0)}) is above the cap (${nf(prediction.spend_cap, 0)}). Closing it needs a bigger change: `,
                    prediction.installments > prediction.installments_counted ? `DPS/FD installments (${nf(prediction.installments, 0)}/mo) already take ${prediction.income > 0 ? Math.round(prediction.installments / prediction.income * 100) : '—'}% of salary, ` : '', 'so raise income, cut a large NEEDS line (rent, medicine, freelancing cost) or pause discretionary spending.')
                    : prediction.total_forecast > prediction.spend_cap ? h('div', { class: 'alert alert-warning small mb-0' }, `At the current pace next month would cost ${nf(prediction.total_forecast, 0)}. The budget above trims ${nf(prediction.total_forecast - prediction.total_budget, 0)} to stay within 70% of salary.`) : null)),
        h('div', { class: 'card mt-4' }, h('div', { class: 'card-header' }, h('h4', { class: 'card-title' }, 'Multi-Year Monthly Averages'), h('p', { class: 'card-subtitle' }, 'Historical spending patterns across all years')),
            h('div', { class: 'card-body' }, h('p', { class: 'small text-muted' }, 'This needs the number of entries behind each average, so it reads every entry once (a couple of thousand documents, kept for this session).'), multiBtn, multiBox)))));

    const h6 = budgetChart(await Promise.resolve(L.budgetForecast(cs, mode, today)));
    live.push(await chart(fcCanvas, h6));
}

function budgetChart(d) {
    const hv = d.history.map((x) => x.total), labels = d.history.map((x) => x.label).concat(d.forecast_labels);
    const pad = (arr) => Array(hv.length - 1).fill(null).concat([hv.at(-1)], arr);
    return { type: 'line', data: { labels, datasets: [
        { label: 'Actual', data: hv.concat(Array(d.forecast_labels.length).fill(null)), borderColor: '#667eea', backgroundColor: '#667eea', tension: 0.3 },
        { label: 'Forecast', data: pad(d.forecast.forecast), borderColor: '#f5576c', borderDash: [6, 4], backgroundColor: 'transparent', tension: 0.3 },
        { label: 'Upper bound', data: pad(d.forecast.upper), borderColor: 'rgba(245, 87, 108, 0.25)', backgroundColor: 'rgba(245, 87, 108, 0.1)', fill: '+1', pointRadius: 0 },
        { label: 'Lower bound', data: pad(d.forecast.lower), borderColor: 'rgba(245, 87, 108, 0.25)', backgroundColor: 'rgba(245, 87, 108, 0.1)', fill: false, pointRadius: 0 }] },
        options: { plugins: { legend: { position: 'bottom' } }, scales: { y: { beginAtZero: true } } } };
}

/** The three tabs of the Multi-Year Monthly Averages card. */
function multiYear({ perCat, overall }, expCats) {
    const mths = Array.from({ length: 12 }, (_, i) => i + 1), ov = mths.filter((m) => overall[m]).map((m) => overall[m]), maxAvg = Math.max(0, ...ov.map((x) => x.avg_amount));
    const tab = (id, label, on) => h('li', { class: 'nav-item', role: 'presentation' }, h('button', { type: 'button', class: `nav-link ${on ? 'active' : ''}`, 'data-bs-toggle': 'tab', 'data-bs-target': `#${id}`, role: 'tab' }, label));
    const pane = (id, on, ...k) => h('div', { class: `tab-pane fade ${on ? 'show active' : ''}`, id, role: 'tabpanel' }, k);
    const catRows = expCats.filter((c) => Object.keys(perCat[c.id] || {}).length).map((c) => {
        const av = perCat[c.id]; let tot = 0, n = 0;
        return h('tr', null, h('td', null, h('strong', null, c.name)), mths.map((m) => { if (!av[m]) return h('td', { class: 'text-center' }, h('span', { class: 'text-muted' }, '-')); tot += av[m].avg_amount; n++;
            return h('td', { class: 'text-center' }, h('span', { class: 'badge bg-info', title: `Years: ${av[m].years_count}\nTransactions: ${av[m].transaction_count}\nTotal: ${nf(av[m].total_amount, 0)}` }, nf(av[m].avg_amount, 0))); }),
            h('td', { class: 'text-center bg-light' }, n ? h('strong', null, nf(tot / n, 0)) : h('span', { class: 'text-muted' }, '-')));
    });
    const sumAvg = L.sum(ov.map((x) => x.avg_amount)), hi = ov.reduce((a, x) => (!a || x.avg_amount > a.avg_amount ? x : a), null), lo = ov.reduce((a, x) => (!a || x.avg_amount < a.avg_amount ? x : a), null);
    const canvas = h('canvas', { role: 'img', 'aria-label': 'Monthly average spending' });
    const pctBar = (x) => { const p = maxAvg > 0 ? x.avg_amount / maxAvg * 100 : 0; return h('div', { class: 'progress', style: 'height: 20px;' }, h('div', { class: `progress-bar bg-${p > 80 ? 'danger' : p > 50 ? 'warning' : 'success'}`, role: 'progressbar', style: `width: ${p}%`, 'aria-valuenow': p, 'aria-valuemin': 0, 'aria-valuemax': 100 }, `${Math.round(p)}%`)); };
    const years0 = ov[0]?.years_count ?? 0;
    const root = h('div', null,
        h('ul', { class: 'nav nav-tabs', role: 'tablist' }, tab('category-tab-pane', 'Category-wise Averages', true), tab('overall-tab-pane', 'Overall Averages'), tab('summary-tab-pane', 'Summary Insights')),
        h('div', { class: 'tab-content mt-3' },
            pane('category-tab-pane', true, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered table-sm' }, h('thead', { class: 'table-light' }, h('tr', null, h('th', null, 'Category'), mths.map((m) => h('th', { class: 'text-center' }, L.MON[m - 1])), h('th', { class: 'text-center' }, 'Yearly Avg'))), h('tbody', null, catRows)))),
            pane('overall-tab-pane', false, h('div', { class: 'row' }, h('div', { class: 'col-md-8' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-bordered' },
                h('thead', { class: 'table-light' }, h('tr', null, ['Month', 'Avg Amount', 'Total Amount', 'Years Data', 'Transactions', 'Trend'].map((x) => h('th', null, x)))),
                h('tbody', null, ov.map((x) => h('tr', null, h('td', null, h('strong', null, x.month_name)), h('td', { class: 'text-end' }, h('span', { class: 'badge bg-primary' }, nf(x.avg_amount, 0))), h('td', { class: 'text-end' }, nf(x.total_amount, 0)), h('td', { class: 'text-center' }, h('span', { class: 'badge bg-info' }, x.years_count)), h('td', { class: 'text-center' }, x.transaction_count), h('td', null, pctBar(x)))),
                    ov.length ? h('tr', { class: 'table-primary' }, h('td', null, h('strong', null, 'Average')), h('td', { class: 'text-end' }, h('strong', null, nf(sumAvg / ov.length, 0))), h('td', { colspan: 4 })) : null)))),
                h('div', { class: 'col-md-4' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('h5', { class: 'card-title' }, 'Monthly Distribution')), h('div', { class: 'card-body' }, chartBox(canvas, 300)))))),
            pane('summary-tab-pane', false, h('div', { class: 'row' },
                h('div', { class: 'col-md-6' }, h('div', { class: 'card mb-3' }, h('div', { class: 'card-header bg-primary text-white' }, h('h5', { class: 'card-title mb-0' }, 'Key Statistics')), h('div', { class: 'card-body' },
                    h('div', { class: 'row' }, h('div', { class: 'col-6' }, h('div', { class: 'text-center p-3 border rounded' }, h('h2', { class: 'text-primary' }, ov.length), h('p', { class: 'mb-0' }, 'Months with Data'))),
                        h('div', { class: 'col-6' }, h('div', { class: 'text-center p-3 border rounded' }, h('h2', { class: 'text-success' }, new Set(ov.map((x) => x.years_count)).size), h('p', { class: 'mb-0' }, 'Years Analyzed')))),
                    h('div', { class: 'mt-3' }, h('h6', null, 'Average Monthly Spending:'), h('div', { class: 'display-4 text-center text-success' }, nf(ov.length ? sumAvg / ov.length : 0, 0)))))),
                h('div', { class: 'col-md-6' }, h('div', { class: 'card mb-3' }, h('div', { class: 'card-header bg-info text-white' }, h('h5', { class: 'card-title mb-0' }, 'Highest & Lowest Months')), h('div', { class: 'card-body' },
                    hi ? h('div', { class: 'alert alert-danger' }, h('h6', null, '📈 Highest Spending Month:'), h('div', { class: 'd-flex justify-content-between align-items-center' }, h('strong', null, hi.month_name), h('span', { class: 'badge bg-danger' }, nf(hi.avg_amount, 0))), h('small', { class: 'text-muted' }, `Based on ${hi.years_count} years of data`)) : null,
                    lo ? h('div', { class: 'alert alert-success' }, h('h6', null, '📉 Lowest Spending Month:'), h('div', { class: 'd-flex justify-content-between align-items-center' }, h('strong', null, lo.month_name), h('span', { class: 'badge bg-success' }, nf(lo.avg_amount, 0))), h('small', { class: 'text-muted' }, `Based on ${lo.years_count} years of data`)) : null))),
                h('div', { class: 'col-12' }, h('div', { class: 'card' }, h('div', { class: 'card-header' }, h('h5', { class: 'card-title' }, 'Recommendations')), h('div', { class: 'card-body' }, h('ul', { class: 'list-group list-group-flush' },
                    hi && lo ? h('li', { class: 'list-group-item' }, '💡 Consider reducing spending in ', h('strong', null, hi.month_name), ` (${nf(hi.avg_amount, 0)}) by allocating some expenses to `, h('strong', null, lo.month_name), ` (${nf(lo.avg_amount, 0)})`) : null,
                    h('li', { class: 'list-group-item' }, '💡 Use these historical averages to set more accurate monthly budgets'), h('li', { class: 'list-group-item' }, `💡 Note that averages are based on ${years0} years of data, providing reliable patterns`)))))))));
    if (ov.length) chart(canvas, { type: 'bar', data: { labels: ov.map((x) => L.MON[x.month - 1]), datasets: [{ label: 'Monthly Average Spending', data: ov.map((x) => x.avg_amount), backgroundColor: ov.map((x) => { const p = maxAvg > 0 ? x.avg_amount / maxAvg * 100 : 0; return p > 80 ? '#dc3545' : p > 50 ? '#ffc107' : '#28a745'; }), borderColor: '#495057', borderWidth: 1 }] },
        options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `Average: ${c.parsed.y.toLocaleString()}` } } }, scales: { y: { beginAtZero: true, ticks: { callback: (v) => v.toLocaleString() } } } } }).then((c) => live.push(c));
    return root;
}
