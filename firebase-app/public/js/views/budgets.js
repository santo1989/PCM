// Budgets: the Laravel budgets/index page (month switcher, summary cards, Suggested budgets, Budget vs actual).
import { h, spinner, confirmModal, alertBox } from '../ui.js';
import { budgetMonth, budgetInsights, n0, fmtDayYear, fmtDay, ruleOf, parseMonthKey, lineCount } from './money-logic.js';
import { suggestedLines, standingLines, barClass } from './budgets-logic.js';
import { budgetPredictor } from '../data/ledger.js';

export async function render(el, ctx) {
    const { db, M, toast, params } = ctx;
    el.append(spinner());
    const mode = (await db.settings()).periodMode;
    const today = M.today();
    const cur = M.monthOf(today, mode), next = M.shiftMonth(cur, 1);
    const key = (m) => `${m.y}-${String(m.m).padStart(2, '0')}`;
    const quick = (m) => { const [a, b] = M.monthRange(m.y, m.m, mode); return `${M.label(m)} · ${fmtDay(a)} – ${fmtDay(b)}`; };
    const body = h('div');
    let tab = 'plan';
    const predictor = await budgetPredictor(); // one read of the month summaries + a few hundred rows, kept for the session

    async function show(month, notice) {
        body.replaceChildren(spinner());
        try {
            const k = key(month), [from, to] = M.monthRange(month.y, month.m, mode);
            const cats = await db.categories();
            const [b, t] = await Promise.all([db.budget(month), db.totals(from, to)]);
            const d = budgetMonth({ month, mode, today, cats, lines: b.lines, source: b.source, plan: predictor.predict(k), expenseBy: t.expenseBy });
            const report = predictor.compare(k);
            draw(month, d, report, cats, notice);
        } catch (e) { body.replaceChildren(alertBox(e.message)); }
    }

    function draw(month, d, report, cats, notice) {
        const src = { saved: 'Saved for this month', standing: 'Standing category budgets (nothing saved for this month)', none: 'No budget yet' }[d.source];
        const hasSug = d.rows.some((r) => r.suggested > 0);
        const inputs = new Map(d.rows.map((r) => [r.category_id, h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', class: 'form-control form-control-sm', value: r.budget !== null ? Math.round(r.budget) : '' })]));
        const apply = async (what, lines) => {
            if (!(await confirmModal(`Replace the ${d.label} budget with the ${what}?`, { title: 'Please confirm', ok: 'Replace' }))) return;
            try { await db.saveBudget(month, lines); ctx.refreshShell?.(); await show(month, `Copied ${lineCount(lines)} ${what === 'suggestions' ? 'suggested' : 'standing'} budgets into ${d.label}.`); } catch (e) { toast(e.message, 'danger'); }
        };
        const save = async () => {
            const lines = {};
            for (const [id, i] of inputs) { const v = i.value.trim(); if (v !== '') { if (!(Number(v) >= 0)) return toast('Budgets must be amounts of 0 or more.', 'warning'); lines[id] = Number(v); } }
            try { await db.saveBudget(month, lines); ctx.refreshShell?.(); await show(month, `Saved ${lineCount(lines)} budget lines for ${d.label}.`); } catch (e) { toast(e.message, 'danger'); }
        };
        const bar = (p) => p === null ? h('span', { class: 'text-muted small' }, 'no budget') : [
            h('div', { class: 'progress', style: 'height:.6rem', role: 'progressbar', 'aria-valuenow': Math.min(100, p), 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('div', { class: `progress-bar ${barClass(p)}`, style: `width:${Math.min(100, Math.max(0, p))}%` })),
            h('div', { class: `small ${p >= 100 ? 'text-danger' : 'text-muted'}` }, `${p}%`)];
        const card = (t, v, s) => h('div', { class: 'col-6 col-md-4 col-xl-2' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body py-2' }, h('div', { class: 'small text-muted' }, t), h('div', { class: 'fs-5 fw-semibold' }, v), h('div', { class: 'small text-muted' }, s))));
        const badge = d.is_current ? h('span', { class: 'badge text-bg-primary' }, 'current') : d.is_future ? h('span', { class: 'badge text-bg-info' }, 'upcoming') : h('span', { class: 'badge text-bg-secondary' }, 'closed month (editable)');
        const monthInput = h('input', { type: 'month', value: d.month, class: 'form-control form-control-sm w-auto', 'aria-label': 'Month', onchange: (ev) => { const m = parseMonthKey(ev.target.value); if (m) show(m); } });
        const qbtn = (m, label) => h('button', { type: 'button', class: `btn btn-sm ${d.month === key(m) ? 'btn-primary' : 'btn-outline-primary'}`, onclick: () => show(m) }, label, h('span', { class: 'd-none d-sm-inline' }, ` · ${quick(m)}`));

        const plan = h('div', null,
            h('div', { class: 'd-flex flex-wrap gap-2 mb-2' },
                h('button', { type: 'button', class: 'btn btn-outline-primary btn-sm', disabled: !hasSug, onclick: () => { d.rows.forEach((r) => { if (r.suggested > 0) inputs.get(r.category_id).value = Math.round(r.suggested); }); } }, h('i', { class: 'bi bi-magic' }), ' Use all suggestions'),
                h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', disabled: !hasSug, onclick: () => apply('suggestions', suggestedLines(d.rows)) }, h('i', { class: 'bi bi-clipboard-check' }), ' Save suggestions as budget'),
                h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', onclick: () => apply('standing category budgets', standingLines(cats, M.NOT_SPENDING)) }, h('i', { class: 'bi bi-arrow-repeat' }), ' Copy standing budgets')),
            h('div', { class: 'card mb-3' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mb-0' },
                h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', null, 'Rule'), h('th', { class: 'text-end' }, 'Suggested'), h('th', { style: 'min-width:8rem' }, 'Budget'), h('th', { class: 'text-end' }, 'Actual'), h('th', { style: 'min-width:7rem' }, 'Used'))),
                h('tbody', null, d.rows.length ? d.rows.map((r) => h('tr', null, h('td', null, r.name), h('td', null, h('span', { class: 'badge text-bg-light' }, r.rule)),
                    h('td', { class: 'text-end text-nowrap' }, r.suggested > 0 ? [`${n0(r.suggested)} `, h('a', { href: '#', class: 'small', onclick: (ev) => { ev.preventDefault(); inputs.get(r.category_id).value = Math.round(r.suggested); } }, 'use'), h('div', { class: 'small text-muted' }, `${n0(r.lo)}–${n0(r.hi)}`)] : h('span', { class: 'text-muted' }, '–')),
                    h('td', null, inputs.get(r.category_id)), h('td', { class: 'text-end' }, n0(r.actual)), h('td', null, bar(r.used_percent))))
                    : h('tr', null, h('td', { colspan: 6, class: 'text-muted text-center py-3' }, 'No categories with data for this month yet.'))))),
            h('div', { class: 'card-footer d-flex flex-wrap gap-2 justify-content-between align-items-center' }, h('span', { class: 'small text-muted' }, "Empty or 0 means no budget. Saving replaces this month's budget."),
                h('button', { type: 'button', class: 'btn btn-primary', onclick: save }, h('i', { class: 'bi bi-save' }), ` Save budget for ${d.label}`))));

        const over = report.rows.filter((r) => r.budget > 0 && r.gap < 0), savings = over.reduce((s, r) => s - r.gap, 0), cutTotal = report.cuts.reduce((s, c) => s + c.amount, 0);
        const ins = budgetInsights(report);
        const srcText = { saved: 'saved for the month', standing: 'standing category budgets', model: 'what the model predicted (no budget set)' }[report.budget_source] || report.budget_source;
        const td = (c, x) => h('td', { class: c }, x);
        const rep = h('div', null, h('div', { dataset: { exportRegion: '' } }, h('div', { 'data-export-bar': '' }),
            h('h3', { class: 'h5' }, `Budget vs actual · ${report.label}`),
            h('p', { class: 'small text-muted' }, `Budget: ${srcText}.`, report.accuracy !== null ? ` Forecast error over the last 6 months: ${report.accuracy}%.` : ''),
            h('div', { class: 'card mb-3' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle mb-0' },
                h('thead', null, h('tr', null, h('th', null, 'Category'), ...['Budget', 'Actual', 'Difference', 'Used'].map((x) => h('th', { class: 'text-end' }, x)), h('th', null, 'Notes'))),
                h('tbody', null, report.rows.map((r) => h('tr', null, td('', r.name), td('text-end', n0(r.budget)), td('text-end', n0(r.actual)),
                    td(`text-end ${r.gap < 0 ? 'text-danger fw-semibold' : ''}`, `${r.gap < 0 ? '-' : ''}${n0(Math.abs(r.gap))}`), td('text-end', r.used_percent !== null ? `${r.used_percent}%` : '–'),
                    h('td', { class: 'small' }, r.unusual ? h('span', { class: 'badge text-bg-warning' }, 'unusual') : null, r.overruns > 0 ? ` over budget in ${r.overruns} of last 6 months` : null)))),
                h('tfoot', { class: 'fw-semibold' }, h('tr', null, td('', 'Total'), td('text-end', n0(report.total_budget)), td('text-end', n0(report.total_actual)), td('text-end', n0(report.total_budget - report.total_actual)),
                    td('text-end', report.total_budget > 0 ? `${Math.round(report.total_actual / report.total_budget * 100)}%` : '–'), td('', ''))))) ),
            h('div', { class: 'row g-2 mb-3' },
                h('div', { class: 'col-md-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' }, h('div', { class: 'small text-muted' }, '70% of salary limit'), h('div', { class: 'fs-5 fw-semibold' }, n0(report.limit)),
                    h('div', { class: `small ${report.over_limit > 0 ? 'text-danger' : 'text-success'}` }, report.limit <= 0 ? 'No salary found for this month.' : report.over_limit > 0 ? `Over the limit by ${n0(report.over_limit)}.` : 'Within the limit.',
                        report.actual_percent_of_income !== null ? ` Spending plus counted installments = ${report.actual_percent_of_income}% of salary.` : '')))),
                h('div', { class: 'col-md-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' }, h('div', { class: 'small text-muted' }, 'Potential savings (sum of overspends)'), h('div', { class: 'fs-5 fw-semibold' }, n0(savings)), h('div', { class: 'small text-muted' }, `${over.length} categories over their budget.`))))),
            report.cuts.length ? h('div', { class: 'card mb-3' }, h('div', { class: 'card-header' }, `Where to cut (${n0(cutTotal)} in total)`),
                h('ul', { class: 'list-group list-group-flush' }, report.cuts.map((c) => h('li', { class: 'list-group-item d-flex justify-content-between' }, h('span', null, `${c.name} `, h('span', { class: 'badge text-bg-light' }, c.rule)), h('strong', null, `-${n0(c.amount)}`))))) : null),
            h('div', { class: 'card mt-3 ai-recommendations' }, h('div', { class: 'card-header d-flex justify-content-between' }, h('span', null, h('i', { class: 'bi bi-stars' }), ' AI recommendations'), h('span', { class: 'small text-muted' }, 'Rule-based (the free AI is only available in the Laravel app)')),
                h('div', { class: 'card-body' }, h('ul', { class: 'mb-2' }, ins.insights.map((s) => h('li', null, s))), h('ul', { class: 'mb-0 small list-unstyled' }, ins.actions.map((s) => h('li', { class: 'mb-1' }, h('i', { class: 'bi bi-check2-circle text-success' }), ' ', h('strong', null, 'Do:'), ` ${s}`))))),
            h('a', { href: '#/cost-optimisation', class: 'btn btn-outline-dark btn-sm mt-3' }, h('i', { class: 'bi bi-scissors' }), ' Open Cost Optimisation'));

        const pane = h('div', null, tab === 'plan' ? plan : rep);
        const tabBtn = (k, t) => h('li', { class: 'nav-item' }, h('button', { type: 'button', class: `nav-link${tab === k ? ' active' : ''}`, onclick: () => { tab = k; draw(month, d, report, cats); } }, t));
        body.replaceChildren(
            notice ? alertBox(notice, 'success') : null,
            h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
                h('div', null, h('h2', { class: 'h4 mb-0' }, `Budgets · ${d.label}`), h('div', { class: 'text-muted small' }, `${fmtDayYear(d.from)} – ${fmtDayYear(d.to)} · ${src} · `, badge)),
                h('a', { href: '#/cost-optimisation', class: 'btn btn-outline-dark btn-sm' }, h('i', { class: 'bi bi-scissors' }), ' Cost Optimisation')),
            h('div', { class: 'd-flex flex-wrap gap-2 align-items-center mb-3' }, qbtn(cur, 'This month'), qbtn(next, 'Next month'), monthInput),
            h('div', { class: 'row g-2 mb-3' },
                card('Budget', n0(d.total_budget), d.source === 'none' ? 'none set' : d.source), card('Suggested', n0(d.total_suggested), 'from your history'),
                card('Spent so far', n0(d.total_actual), d.is_future ? 'month not started' : `day ${d.days_elapsed} of ${d.days}`), card('Heading for', n0(d.total_projected), 'at the current pace'),
                card('Salary cap (70%)', n0(d.spend_cap), `salary ${n0(d.income)} (${d.income_source})`), card('Gap', n0(d.gap), d.gap > 0 ? 'suggestions exceed the cap' : 'within the cap')),
            h('ul', { class: 'nav nav-tabs mb-3' }, tabBtn('plan', 'Suggested budgets'), tabBtn('report', 'Budget vs actual')), pane);
        window.PCMExport?.attach(body.querySelector('[data-export-region]'));
    }
    el.replaceChildren(body);
    show(parseMonthKey(params.month) || cur);
}
