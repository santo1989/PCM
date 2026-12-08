// Analytics: port of resources/views/backend/reports/analytics.blade.php + AnalyticsReportController. The Laravel page shows the last
// `php artisan analytics:run`; here the same run happens in the browser (engine/analysis-run.js) on the month summaries, kept for the
// session. "Recompute" drops it and everything per-entry that was loaded. The parts that need individual entries (one-offs, hand cash,
// regular payments, account flows, unusual transactions) wait for "Load details" so a page visit stays at a few dozen reads.
import { h, spinner, reportNav, chart, alertBox } from '../ui.js';
import * as D from './reportsb-data.js';
import { explainCard, fmt, readFooter } from './reportsb-ui.js';
import { pageSeries, backtest } from '../engine/analysis-run.js';
import { inflationFactors, nf } from '../engine/analysis.js';
import { chartData, goalChance, stamp } from './analytics-logic.js';

let live = [];

export async function render(el, ctx) {
    el.append(spinner('Computing the analytics…'));
    live.forEach((c) => c.destroy()); live = [];
    D.fresh();
    const d = await D.base(), run = await D.analyticsRun(), settings = ctx.settings;
    const series = pageSeries(run), accs = await D.accountDetails(), rep = run.reports;
    const monthsKeys = run.months, to = monthsKeys.at(-1), deflateAll = inflationFactors(to ?? d.today.slice(0, 7));
    const explain = (key, title) => (rep[key] ? explainCard(key, title, 'bi-lightbulb', rep[key], settings) : null);
    const exec = rep.executive?.metrics ?? {};
    const needDetail = (what) => h('div', { class: 'alert alert-light border small mb-3' }, `${what} needs your individual entries. Press "Load details" at the top.`);

    // ----- header
    const recompute = h('button', { class: 'btn btn-light btn-sm', type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'Recomputing…'; D.forget(); await render(el, ctx); } }, h('i', { class: 'bi bi-arrow-clockwise' }), ' Recompute');
    const header = h('div', { class: 'gradient-header mb-4 d-flex flex-wrap justify-content-between align-items-center gap-2' },
        h('div', null, h('h2', { class: 'mb-1' }, 'Analytics'), h('div', { class: 'small' }, `Forecasts with back-tested accuracy, unusual spending, regular payments, cash runway and Eid planning. Last computed ${stamp(run.computedAt)}.`)),
        h('div', { class: 'd-flex gap-2 no-print' }, recompute, h('button', { type: 'button', class: 'btn btn-light btn-sm', onclick: () => window.print() }, h('i', { class: 'bi bi-printer' }), ' Print / PDF')));

    const detailBar = run.detail ? null : h('div', { class: 'alert alert-info d-flex flex-wrap justify-content-between align-items-center gap-2 no-print' },
        h('span', null, 'Hand cash, regular payments, account flows, unusual transactions and one-off detection need your individual entries (every entry, transfer and cash row is read once per session: a few thousand reads).'),
        h('button', { type: 'button', class: 'btn btn-sm btn-primary', onclick: async (e) => { e.currentTarget.disabled = true; e.currentTarget.textContent = 'Loading…'; try { await D.detail(); await render(el, ctx); } catch (err) { e.currentTarget.disabled = false; e.currentTarget.textContent = 'Load details'; ctx.toast(err.message, 'danger'); } } }, 'Load details'));

    if (!run.series.length || !monthsKeys.length) { el.replaceChildren(reportNav('analytics'), header, alertBox('No analytics yet: there are no completed months with entries.', 'info')); return; }

    // ----- summary
    const stat = (title, value, sub) => h('div', { class: 'col-6 col-lg-3' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' }, h('div', { class: 'small text-muted' }, title),
        h('div', { class: `fs-4 fw-bold ${value < 0 ? 'text-danger' : ''}` }, fmt(value)), sub ? h('div', { class: 'small text-muted' }, sub) : null)));
    const summary = [
        h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-clipboard-data' }), ` Summary — ${exec.month ?? ''}`),
        h('div', { class: 'row g-3 mb-3' }, stat('Income', exec.income ?? 0), stat('Spending', exec.spending ?? 0, exec.one_off_spending ? `incl. ${fmt(exec.one_off_spending)} one-off` : null),
            stat('Kept', exec.kept ?? 0, `${exec.savings_rate_percent ?? '–'}% of income (guide: 20%)`), stat('Liquid money', exec.liquid_money ?? 0, `covers ~${exec.emergency_months_covered ?? '–'} months of spending`)),
        h('div', { class: 'row g-3 mb-3' },
            h('div', { class: 'col-md-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' }, h('div', { class: 'small text-muted mb-2' }, 'Share of income vs the 50/30/20 guide'),
                [['Needs', exec.needs_percent_of_income ?? 0, 50], ['Wants', exec.wants_percent_of_income ?? 0, 30]].map(([name, pct, guide]) => [
                    h('div', { class: 'd-flex justify-content-between small' }, h('span', null, name), h('span', null, `${pct}% (guide ${guide}%)`)),
                    h('div', { class: 'progress mb-2', role: 'progressbar', 'aria-label': `${name} share of income`, 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
                        h('div', { class: `progress-bar ${pct > guide ? 'bg-warning' : 'bg-success'}`, style: `width: ${Math.min(100, Math.max(0, pct))}%` }))])))),
            h('div', { class: 'col-md-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body' }, h('div', { class: 'small text-muted mb-2' }, 'Next month'),
                [['next_month_income', 'Income'], ['next_month_core_spending', 'Everyday spending']].filter(([k]) => exec[k]).map(([k, name]) => { const f = exec[k]; return [
                    h('div', { class: 'd-flex justify-content-between flex-wrap' }, h('span', null, `${name} ${f.month}`), h('strong', null, fmt(f.expected))),
                    h('div', { class: 'small text-muted mb-2' }, `likely ${fmt(f.range_80[0])} – ${fmt(f.range_80[1])} · `, h('span', { class: 'badge text-bg-light border' }, `Model: ${f.model} · MASE ${f.backtest_mase}`))]; }))))),
        explain('executive', 'Summary insights')];

    // ----- trend and forecast
    const names = Object.keys(series), pick = h('select', { id: 'seriesPick', class: 'form-select form-select-sm w-auto' }, names.map((n) => h('option', { value: n }, series[n].label)));
    const windowPick = h('select', { id: 'windowPick', class: 'form-select form-select-sm w-auto' }, h('option', { value: '12' }, 'last 12 months'), h('option', { value: '24', selected: true }, 'last 24 months'), h('option', { value: '0' }, 'all months'));
    const oneOff = h('input', { class: 'form-check-input', type: 'checkbox', role: 'switch', id: 'oneOffToggle' }), real = h('input', { class: 'form-check-input', type: 'checkbox', role: 'switch', id: 'realToggle' });
    const modelBadge = h('span', { id: 'seriesModel', class: 'badge text-bg-light border' }), note = h('div', { id: 'seriesNote', class: 'small text-muted mt-2' }), canvas = h('canvas', { 'aria-label': 'Monthly actuals and forecast', role: 'img' });
    let main = null;
    const nfo = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
    async function draw() {
        const c = chartData(series[pick.value], { real: real.checked, oneOffs: oneOff.checked, recent: parseInt(windowPick.value, 10) || 0, deflate: deflateAll }), s = c.s;
        main?.destroy();
        main = await chart(canvas, { type: 'line', data: { labels: c.labels, datasets: c.datasets }, options: { interaction: { mode: 'index', intersect: false }, plugins: {
            legend: { labels: { filter: (i) => !i.text.endsWith(' low') } },
            tooltip: { filter: (i) => i.raw !== null && !i.dataset.label.endsWith(' low') && !i.dataset.label.startsWith('95') && !i.dataset.label.startsWith('80'), callbacks: {
                label: (x) => `${x.dataset.label}: ${nfo.format(x.raw)}`,
                afterBody: (items) => { const m = items[0].label, f = s.forecast.find((x) => x.month === m), out = []; if (f) out.push(`80% range: ${nfo.format(f.lo80)} – ${nfo.format(f.hi80)}`, `95% range: ${nfo.format(f.lo95)} – ${nfo.format(f.hi95)}`); if (c.reasons[m]) out.push(c.reasons[m]); return out; } } } },
            scales: { y: { beginAtZero: true, ticks: { callback: (v) => nfo.format(v) } } } } });
        live.push(main);
        modelBadge.textContent = s.model + (s.mase !== null ? ` · MASE ${s.mase.toFixed(2)}` : '');
        note.textContent = s.note || '';
    }
    [pick, windowPick, oneOff, real].forEach((x) => x.addEventListener('change', draw));
    const trend = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-graph-up-arrow' }), ' Trend and forecast'),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-body' },
            h('div', { class: 'd-flex flex-wrap gap-2 align-items-center mb-2 no-print' }, h('label', { for: 'seriesPick', class: 'small text-muted' }, 'Series'), pick, modelBadge, h('label', { for: 'windowPick', class: 'small text-muted ms-md-2' }, 'Show'), windowPick,
                h('div', { class: 'form-check form-switch mb-0' }, oneOff, h('label', { class: 'form-check-label small', for: 'oneOffToggle' }, 'Include one-offs')),
                h('div', { class: 'form-check form-switch ms-md-auto mb-0' }, real, h('label', { class: 'form-check-label small', for: 'realToggle', title: 'Bangladesh CPI inflation (some months estimated)' }, "Today's taka (after inflation)"))),
            h('div', { style: 'position: relative; height: 340px' }, canvas), note,
            h('div', { class: 'small text-muted' }, 'Shaded bands: 80% and 95% forecast ranges from the back-test errors. ▲ unusual month · ◆ start of a lasting level change. Forecasts are for spending without one-off purchases; "Include one-offs" adds them back to the actual line only.')))];

    // ----- hand cash and savings
    const hc = run.hand_cash, sv = run.savings;
    const mini = (label, value, sub) => h('div', { class: 'col-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body py-2' }, h('div', { class: 'small text-muted' }, label), h('div', { class: 'fs-5 fw-bold' }, value), sub ? h('div', { class: 'small text-muted' }, sub) : null)));
    const handBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-cash-coin' }), ' Hand cash'),
        hc ? h('div', { class: 'row g-2 mb-3' }, mini('In hand now', fmt(hc.balance), `~${fmt(hc.avg_daily_burn_90d)} spent a day`), mini('Lasts about', `${hc.days_until_empty.p50} days`, `${hc.days_until_empty.p10}–${hc.days_until_empty.p90} days in ${fmt(hc.paths)} simulations`),
            mini('Withdraw for 7 / 30 days', `${fmt(hc.suggested_withdrawal[7])} / ${fmt(hc.suggested_withdrawal[30])}`), mini('Withdraw again below', fmt(hc.reorder_point), hc.history ? `you usually take ${fmt(hc.history.median_withdrawal)} every ${hc.history.median_days_between} days` : null)) : needDetail('Hand cash'),
        explain('hand_cash', 'Hand cash insights')];
    const goalA = h('input', { id: 'goalAmount', type: 'number', min: '0', step: '1000', class: 'form-control form-control-sm', value: '200000' }), goalM = h('input', { id: 'goalMonths', type: 'number', min: '1', max: '24', class: 'form-control form-control-sm', value: '12' });
    const goalOut = h('div', { id: 'goalResult', class: 'mt-2 fw-bold', 'aria-live': 'polite' }), goal = () => { goalOut.textContent = goalChance(sv.cumulative_net, sv.quantiles, goalA.value, goalM.value); };
    goalA.addEventListener('input', goal); goalM.addEventListener('input', goal); goal();
    const savingsBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-piggy-bank' }), ' Savings goal and runway'),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-body' },
            h('p', { class: 'small mb-2' }, `Liquid money ${fmt(sv.liquid)} covers about `, h('strong', null, `${sv.emergency_months.p50} months`), ` (${sv.emergency_months.p10}–${sv.emergency_months.p90}) of spending if income stopped; typical month ${fmt(sv.median_monthly_spend)}.`),
            h('div', { class: 'row g-2 align-items-end no-print' }, h('div', { class: 'col-6' }, h('label', { for: 'goalAmount', class: 'form-label small mb-0' }, 'Save this much'), goalA), h('div', { class: 'col-6' }, h('label', { for: 'goalMonths', class: 'form-label small mb-0' }, 'within (months)'), goalM)),
            goalOut, h('div', { class: 'small text-muted' }, `From ${fmt(sv.paths)} simulated futures built from your last 24 months of income minus spending.`)))];

    // ----- accounts
    const accKeys = Object.keys(accs), roleCls = { everyday: 'text-bg-success', savings: 'text-bg-primary', debt: 'text-bg-warning' };
    const accPick = h('select', { id: 'accountPick', class: 'form-select form-select-sm w-auto' }, accKeys.map((k) => h('option', { value: k }, accs[k].name))), accCanvas = h('canvas', { 'aria-label': 'Account balance at the end of each month', role: 'img' });
    let accChart = null;
    async function drawAccount() {
        const a = accs[accPick.value];
        accChart?.destroy();
        if (!a || !a.months.length) { accChart = null; return; }
        accChart = await chart(accCanvas, { type: 'line', data: { labels: a.months, datasets: [{ label: a.name, data: a.balances, borderColor: '#6f42c1', backgroundColor: 'rgba(111,66,193,.15)', fill: true, tension: 0.2, pointRadius: 2 }] },
            options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => nfo.format(c.raw) } } }, scales: { y: { ticks: { callback: (v) => nfo.format(v) } } } } });
        live.push(accChart);
    }
    accPick.addEventListener('change', drawAccount);
    const dash = (v, f) => (v === null ? '–' : f(v));
    const accountsBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-bank' }), ' Accounts'),
        h('div', { class: 'row g-3 mb-2' }, h('div', { class: 'col-lg-7' }, h('div', { class: 'card' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm mb-0 align-middle' },
            h('thead', null, h('tr', null, h('th', null, 'Account'), ['Balance', 'In (12 mo)', 'Out (12 mo)', 'Net (12 mo)'].map((t) => h('th', { class: 'text-end' }, t)), h('th', null, 'Last entry'))),
            h('tbody', null, accKeys.map((k) => { const a = accs[k]; return h('tr', null,
                h('td', null, a.name, ' ', h('span', { class: `badge ${roleCls[a.role]}` }, a.role), a.idle ? [' ', h('span', { class: 'badge text-bg-secondary', title: '1,000 or more sitting in an everyday account with no entries for 90+ days' }, 'idle')] : null),
                h('td', { class: `text-end ${a.balance < 0 ? 'text-danger' : ''}` }, fmt(a.balance)),
                h('td', { class: 'text-end' }, dash(a.in, () => fmt(a.in + a.transfer_in)), a.transfer_in ? h('div', { class: 'small text-muted' }, `${fmt(a.transfer_in)} transfers`) : null),
                h('td', { class: 'text-end' }, dash(a.out, () => fmt(a.out + a.transfer_out)), a.transfer_out ? h('div', { class: 'small text-muted' }, `${fmt(a.transfer_out)} transfers`) : null),
                h('td', { class: `text-end ${a.net < 0 ? 'text-danger' : 'text-success'}` }, dash(a.net, () => `${a.net > 0 ? '+' : ''}${fmt(a.net)}`)), h('td', { class: 'small text-nowrap' }, a.last_activity ?? '–')); })))),
            h('p', { class: 'small text-muted mt-1' }, '"Transfers" are moves between your own accounts (e.g. bank to hand cash). Debt accounts show what is owed as a negative balance. Account roles are guessed from names.', run.detail ? '' : ' Flows and the balance chart need "Load details".')),
            h('div', { class: 'col-lg-5' }, h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('div', { class: 'd-flex gap-2 align-items-center mb-2' }, h('label', { for: 'accountPick', class: 'small text-muted' }, 'Balance of'), accPick),
                h('div', { style: 'position: relative; height: 240px' }, accCanvas))))))];

    // ----- recurring
    const rec = run.recurring, cal = {};
    for (const r of rec) for (const dd of r.calendar) cal[dd.slice(0, 7)] = (cal[dd.slice(0, 7)] || 0) + r.amount;
    const calKeys = Object.keys(cal).sort(), calCanvas = h('canvas', { 'aria-label': 'Committed payments per month', role: 'img' }), labelOf = (r) => (r.src === 'ledger' ? (d.cats.find((c) => String(c.id) === r.group)?.name ?? 'Expense') : `${r.group.split('|')[1].replace(/_/g, ' ')} deposit`);
    const recBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-arrow-repeat' }), ' Regular payments'),
        run.detail ? h('div', { class: 'row g-3' }, h('div', { class: 'col-lg-7' }, h('div', { class: 'card mb-4' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm mb-0 align-middle' },
            h('thead', null, h('tr', null, h('th', null, 'Payment'), h('th', null, 'Every'), h('th', { class: 'text-end' }, 'Amount'), h('th', { class: 'text-end' }, 'Per month'), h('th', null, 'Next due'))),
            h('tbody', null, rec.length ? rec.map((r) => h('tr', null, h('td', null, labelOf(r), h('div', { class: 'small text-muted' }, `${r.name} · seen ${r.count}×`)), h('td', null, r.cadence), h('td', { class: 'text-end' }, fmt(r.amount)), h('td', { class: 'text-end' }, fmt(r.monthly_equivalent)), h('td', null, r.next_date)))
                : h('tr', null, h('td', { colspan: 5, class: 'text-muted' }, 'No regular payments detected.'))),
            rec.length ? h('tfoot', null, h('tr', null, h('th', { colspan: 3 }, 'Committed per month'), h('th', { class: 'text-end' }, fmt(rec.reduce((s, r) => s + r.monthly_equivalent, 0))), h('th'))) : null)))),
            h('div', { class: 'col-lg-5' }, h('div', { class: 'card mb-4' }, h('div', { class: 'card-body' }, h('div', { class: 'small text-muted mb-2' }, 'Next 12 months of committed payments'), h('div', { style: 'position: relative; height: 200px' }, calCanvas))))) : needDetail('Regular payments'),
        explain('recurring', 'Regular payment insights')];

    // ----- events
    const evBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-moon-stars' }), ' Ramadan and Eid planning'),
        h('div', { class: 'card mb-3' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm mb-0 align-middle' },
            h('thead', null, h('tr', null, h('th', null, 'Event'), h('th', { class: 'text-end' }, 'Usual extra spend'), h('th', null, 'Past years (extra)'), h('th', null, 'Next'), h('th', { class: 'text-end' }, 'Save per month'))),
            h('tbody', null, run.events.map((e) => h('tr', null, h('td', null, e.event), h('td', { class: 'text-end' }, e.median_extra !== null ? fmt(e.median_extra) : '–'), h('td', { class: 'small' }, e.past.map((p) => `${p.month}: ${fmt(p.extra)}`).join(', ')),
                h('td', null, e.next_month ?? '–'), h('td', { class: 'text-end fw-bold' }, e.monthly_saving !== null ? fmt(e.monthly_saving) : '–'))))))),
        h('p', { class: 'small text-muted' }, 'Extra spend = needs + wants in the event month minus the usual of nearby non-event months. Dates use the Umm al-Qura calendar; Bangladesh can be a day later.'), explain('events', 'Event insights')];

    // ----- unusual transactions
    const txRows = new Map(run.transactions.map((t) => [t.id, t]));
    const detailEntries = run.detail ? await D.detail() : null;
    const catName = Object.fromEntries(d.cats.map((c) => [String(c.id), c.name]));
    const txList = detailEntries ? detailEntries.entries.filter((e) => txRows.has(e.id)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)) : [];
    const txBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-exclamation-triangle' }), ' Unusual transactions'),
        run.detail ? h('div', { class: 'card mb-3' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm mb-0 align-middle' },
            h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Item'), h('th', null, 'Category'), h('th', { class: 'text-end' }, 'Amount'), h('th', null, 'Why flagged'))),
            h('tbody', null, txList.length ? txList.map((e) => h('tr', null, h('td', { class: 'text-nowrap' }, e.date), h('td', null, e.name), h('td', { class: 'small' }, catName[String(e.categoryId)] ?? 'Unknown'), h('td', { class: 'text-end' }, fmt(e.amount)), h('td', { class: 'small' }, txRows.get(e.id).reason)))
                : h('tr', null, h('td', { colspan: 5, class: 'text-muted' }, 'Nothing unusual.')))))) : needDetail('Unusual transactions'),
        explain('anomalies', 'Unusual spending insights')];

    // ----- back-test
    const bt = backtest(run), pct = (v, dd = 0) => (v === null || v === undefined ? '–' : `${nf(v, dd)}%`);
    const btBlock = [h('h5', { class: 'mb-3' }, h('i', { class: 'bi bi-bullseye' }), ' Forecast accuracy (back-test)'),
        h('div', { class: 'card mb-3' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm mb-0 align-middle' },
            h('thead', null, h('tr', null, h('th', null, 'Series'), h('th', null, 'Model used'), ['MASE', 'sMAPE', '80% / 95% range hit', 'Months'].map((t) => h('th', { class: 'text-end' }, t)), h('th', null, 'Note'))),
            h('tbody', null, bt.map(({ rows }) => { const c = rows.find((r) => r.chosen) ?? rows[0]; return h('tr', null, h('td', null, c.label),
                h('td', null, c.model, rows.length > 1 ? h('div', { class: 'small text-muted' }, `tried: ${rows.map((r) => r.model + (r.mase !== null && r.mase !== undefined ? ` ${r.mase.toFixed(2)}` : '')).join(', ')}`) : null),
                h('td', { class: 'text-end' }, c.mase != null ? c.mase.toFixed(2) : '–'), h('td', { class: 'text-end' }, pct(c.smape)), h('td', { class: 'text-end' }, c.cover80 != null ? `${Math.round(c.cover80 * 100)}% / ${Math.round(c.cover95 * 100)}%` : '–'),
                h('td', { class: 'text-end' }, c.n_points), h('td', { class: 'small text-muted' }, c.note ?? '')); }))))),
        h('p', { class: 'small text-muted' }, 'MASE below 1 means the model beat "same month last year" when tested on months it had not seen (rolling origin, 1–3 months ahead). The range-hit columns show how often the real month landed inside the 80% and 95% ranges.')];

    const first = monthsKeys[0], oneOffCount = run.oneOff.ids.size;
    const quality = h('div', { class: 'alert alert-light border small' }, h('strong', null, 'Data quality.'),
        ` ${monthsKeys.length} completed months (${first} to ${to}); the current month is left out until it ends. Amounts are read exactly. `,
        run.detail ? `${oneOffCount} purchases are treated as one-offs and kept out of the forecasts.` : 'One-off purchases are not separated yet (press "Load details").', ' Transfers between your own accounts are not counted as income or spending.');

    el.replaceChildren(h('div', { class: 'container-fluid pt-4', dataset: { exportRegion: '' } }, reportNav('analytics'), header, detailBar, ...summary, ...trend,
        h('div', { class: 'row g-3' }, h('div', { class: 'col-lg-6' }, handBlock), h('div', { class: 'col-lg-6' }, savingsBlock)), ...accountsBlock, ...recBlock, ...evBlock, ...txBlock, ...btBlock, quality, readFooter(D.readText())));
    // Charts need the canvases on screen: the router attaches this element right after render() returns.
    setTimeout(async () => { try { await draw(); await drawAccount(); if (calKeys.length) live.push(await chart(calCanvas, { type: 'bar', data: { labels: calKeys, datasets: [{ label: 'Committed', data: calKeys.map((k) => cal[k]), backgroundColor: '#6f42c1' }] },
        options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => nfo.format(c.raw) } } }, scales: { y: { beginAtZero: true, ticks: { callback: (v) => nfo.format(v) } } } } })); } catch (e) { console.warn('Charts not drawn', e); } }, 0);
}
