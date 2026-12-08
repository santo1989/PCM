// Monthly Investment: port of Monthly_invest.blade.php + ReportController::Monthly_invest / incomeAllocation / calculateInvestmentGrowth.
// Reads: month summaries (cached), categories, db.balances (cached month summaries) and the INVESTMENT account rows (investRows, a few hundred
// documents once per session). Salary rows are listed per day and category (the summaries do not keep one row per entry).
import { h, spinner, dateRangeFilter, chart } from '../ui.js';
import * as L from './reports-a-logic.js';
import { loadBase, savedBudget, frame, stat, chartBox, printBtn, goTo, contextCard, aiPanel } from './reports-a-kit.js';
import { investRows } from './reports-a-data.js';

const { nf } = L;
let live = [];
const BUCKETS = [['needs', 'Needs', 'of 70% expense: 50%'], ['wants', 'Wants', 'of 70% expense: 30%'], ['installments', 'FD / DPS installments', 'of 70% expense: 20%'], ['savings', 'Savings (Bank, DPS, FD)', ''], ['invest', 'Invest (Stocks)', '']];
const isGood = (k, actual, target) => (['installments', 'savings', 'invest'].includes(k) ? actual >= target : actual <= target);

export async function render(el, ctx) {
    el.append(spinner());
    live.forEach((c) => c.destroy()); live = [];
    const { M, params, settings, db } = ctx, b = await loadBase(ctx), { mode, today, cs, csToday, cats } = b;
    const start = M.isDate(params.start_date) ? params.start_date : (b.first ?? today), end = M.isDate(params.end_date) ? params.end_date : (b.last ?? today);
    const [invest, bal] = await Promise.all([investRows(), db.balances()]);
    const r = L.investReport(cs, cats, mode, start, end, bal, today, invest), a = r.analysis, al = r.allocation, t = al.total;
    const ai = L.aiInsights({ csAll: cs, csToday, cats, mode, start, end, today, savedLines: await savedBudget(ctx, end) });
    const pc = L.periodContext({ csToday, cats, mode, start, end, today });
    const aa = a.assetAllocation, totalIncome = a.totalIncome;

    const bucketCards = BUCKETS.map(([k, label, hint]) => {
        const target = t.target[k], actual = t.actual[k], pct = t.salary > 0 ? actual / t.salary * 100 : 0, good = isGood(k, actual, target);
        const w = target > 0 ? Math.max(Math.min(actual / target * 100, 100), 0) : 0;
        return h('div', { class: 'col-6 col-lg' }, h('div', { class: 'border rounded-3 p-3 h-100' }, h('div', { class: 'small text-muted' }, label),
            h('div', { class: 'small text-muted' }, `Target ${Math.round(al.share[k] * 100)}% ${hint ? `(${hint})` : ''}`), h('div', { class: `fs-5 fw-bold ${good ? 'text-success' : 'text-danger'}` }, nf(actual, 0)),
            h('div', { class: 'small' }, `of ${nf(target, 0)} · ${nf(pct, 1)}% of salary`),
            h('div', { class: 'progress mt-2', style: 'height: 6px;', role: 'progressbar', 'aria-label': `${label} vs target`, 'aria-valuenow': target > 0 ? Math.min(Math.round(actual / target * 100), 100) : 0, 'aria-valuemin': 0, 'aria-valuemax': 100 },
                h('div', { class: `progress-bar ${good ? 'bg-success' : 'bg-danger'}`, style: `width: ${w}%` }))));
    });
    const allocRows = [...Object.values(al.months), t].map((row, i, arr) => h('tr', { class: i === arr.length - 1 ? 'fw-bold table-light' : '' }, h('td', { 'data-label': 'Month' }, row.label), h('td', { 'data-label': 'Salary', class: 'text-end' }, nf(row.salary, 0)),
        BUCKETS.map(([k, label]) => h('td', { 'data-label': label, class: 'text-end text-md-nowrap' }, h('span', { class: row.salary > 0 ? (isGood(k, row.actual[k], row.target[k]) ? 'text-success' : 'text-danger') : '' }, nf(row.actual[k], 0)), h('span', { class: 'text-muted' }, ` / ${nf(row.target[k], 0)}`)))));
    const growth = r.investmentGrowth, gCanvas = h('canvas', { role: 'img', 'aria-label': 'Yearly investment growth' }), aCanvas = h('canvas', { role: 'img', 'aria-label': 'Asset allocation' });
    const rec = [];
    if ((aa.INVESTMENT || 0) < (aa.FD || 0) * 0.5) rec.push('Consider shifting some FD to higher-growth investments (e.g., equity funds) to boost long-term returns.');
    if ((aa.DPS || 0) > (aa.ISLAMIC_DPS || 0) * 1.5) rec.push('Your DPS allocation is significantly higher than Islamic DPS — you may want to balance for risk diversification.');
    if (a.actualSavingsRatePercent > 20) rec.push('Great savings rate! Consider increasing your investment contribution to accelerate wealth building.');
    const none = !Object.keys(aa).length;

    el.replaceChildren(h('div', { class: 'container' }, frame('monthly-invest',
        h('h2', { class: 'text-center mb-4' }, 'Monthly Financial Analysis'),
        dateRangeFilter({ from: start, to: end, mode, today, min: b.first, onApply: goTo(ctx, 'monthly-invest'), actions: [printBtn()] }),
        contextCard(pc, settings),
        h('div', { class: 'row mb-4' }, stat('Net Position', nf(a.netPosition), a.netPosition >= 0 ? 'text-success' : 'text-danger'), stat('Actual Savings Rate', `${nf(a.actualSavingsRatePercent, 1)}%`),
            stat('Investment Target', `${nf(a.investmentRatePercent, 1)}%`, '', h('div', { class: 'small text-muted' }, 'of salary')),
            h('div', { class: 'col-md-3 col-6 mb-2' }, h('div', { class: 'card text-center h-100' }, h('div', { class: 'card-body p-2' }, h('div', { class: 'text-muted small' }, 'Total Invested (Period)'), h('div', { class: 'fw-bold text-success' }, nf(a.totalInvestment))))),
            h('div', { class: 'col-md-3 col-6 mb-2' }, h('div', { class: 'card text-center h-100' }, h('div', { class: 'card-body p-2' }, h('div', { class: 'text-muted small' }, 'Biggest Expense Bucket'), h('div', { class: 'fw-bold' }, a.topExpenseRule ?? 'N/A'), h('div', { class: 'small text-danger' }, nf(a.topExpenseRuleAmount ?? 0)))))),
        h('div', { class: 'card mb-4' }, h('div', { class: 'card-header d-flex flex-wrap justify-content-between align-items-center gap-2' }, h('span', null, h('i', { class: 'bi bi-pie-chart' }), ' Salary rule: 70% expense · 20% savings · 10% invest'),
            h('span', { class: 'small text-muted' }, 'Salary in range: ', h('strong', null, nf(t.salary)))),
            h('div', { class: 'card-body' }, h('div', { class: 'row g-3 mb-3' }, bucketCards),
                h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-hover align-middle mb-0 table-responsive-cards' },
                    h('thead', null, h('tr', null, h('th', null, 'Month'), h('th', { class: 'text-end' }, 'Salary'), BUCKETS.map(([, label]) => h('th', { class: 'text-end' }, label, h('div', { class: 'small text-muted fw-normal' }, 'actual / target'))))), h('tbody', null, allocRows))),
                h('div', { class: 'small text-muted mt-2' }, 'Actuals: Needs / Wants / FD-DPS installments = expense entries by 50/30/20 rule; Invest = net deposits into the Investment (stocks) account; Savings = salary − all expenses − invest (what stayed in Bank/DPS/FD). Green = on track: needs/wants at or under target, FD/DPS installments, savings and invest at or above it.'))),
        h('div', { class: 'row' },
            h('div', { class: 'col-md-6' }, h('div', { class: 'card' }, h('div', { class: 'card-header bg-info text-white' }, h('h4', null, 'Income Allocation Details')), h('div', { class: 'card-body' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-striped table-bordered' },
                h('thead', null, h('tr', null, ['Date', 'Amount', 'Invest 10%', 'Needs 35%', 'Wants 21%', 'FD/DPS 14%', 'Savings 20%'].map((x) => h('th', null, x)))),
                h('tbody', null, r.incomes.map((i) => h('tr', null, h('td', null, L.fmtDate(i.date, 'd-M-y')), h('td', null, nf(i.amount)), h('td', { class: 'bg-light' }, nf(i.investment)), h('td', null, nf(i.needs)), h('td', null, nf(i.wants)), h('td', null, nf(i.future)), h('td', null, nf(i.savings))))))))) ),
            h('div', { class: 'col-md-6' }, h('div', { class: 'card' }, h('div', { class: 'card-header bg-warning' }, h('h4', null, 'Expense Distribution')), h('div', { class: 'card-body' }, h('table', { class: 'table table-striped' },
                h('thead', null, h('tr', null, h('th', null, 'Category'), h('th', null, 'Amount'), h('th', null, 'Percentage'))),
                h('tbody', null, r.expenses.map(([k, v]) => h('tr', null, h('td', null, k[0].toUpperCase() + k.slice(1)), h('td', null, nf(v)), h('td', null, `${nf(totalIncome > 0 ? v / totalIncome * 100 : 0, 2)}%`))),
                    h('tr', null, h('td', null, h('strong', null, 'Total')), h('td', null, h('strong', null, nf(r.totalExpenses))), h('td', null, h('strong', null, '100%')))))))) ),
        h('div', { class: 'row mt-4' }, h('div', { class: 'col-md-12' }, h('div', { class: 'card' }, h('div', { class: 'card-header bg-success text-white' }, h('h4', null, 'Yearly Investment Growth'), h('p', { class: 'mb-0' }, '10% Annual Increase on Salary Investment')),
            h('div', { class: 'card-body' }, growth.years.length ? chartBox(gCanvas, 300) : h('div', { class: 'alert alert-warning' }, 'No investment growth data available'))))),
        h('div', { class: 'row mt-4 g-3' },
            h('div', { class: 'col-md-4' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-pie-chart' }), ' Asset Allocation'), h('div', { class: 'card-body' }, none ? h('div', { class: 'alert alert-info mb-0' }, 'No DPS/FD/Investment balances recorded yet.') : chartBox(aCanvas, 260)))),
            h('div', { class: 'col-md-4' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-graph-up-arrow' }), ' Compound Growth Projection'), h('div', { class: 'card-body' },
                h('p', { class: 'small text-muted' }, `Assumes your current pace of investment continues and grows at ${nf(a.assumedAnnualReturn * 100, 0)}%/year — a common long-run market-average `, h('strong', null, 'assumption'), ', not a guarantee (this app has no real market valuation data to base it on).'),
                h('table', { class: 'table table-sm table-borderless mb-0' }, h('tbody', null, Object.entries(a.compoundProjection).map(([y, v]) => h('tr', null, h('td', null, `In ${y} years`), h('td', { class: 'text-end fw-bold' }, nf(v))))))))),
            h('div', { class: 'col-md-4' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, h('i', { class: 'bi bi-hourglass-split' }), ' Early Retirement (4% Rule)'), h('div', { class: 'card-body' },
                h('p', { class: 'small text-muted mb-2' }, 'Target: 25x your current average annual expense — the portfolio size the "4% rule" considers sustainable to live off indefinitely.'),
                h('div', { class: 'text-center' }, h('div', { class: 'small text-muted' }, 'Target Portfolio'), h('div', { class: 'fs-5 fw-bold' }, nf(a.fourPercentTarget))), h('hr'),
                h('div', { class: 'text-center' }, h('div', { class: 'small text-muted' }, 'Estimated Time to Reach It'), h('div', { class: 'fs-5 fw-bold' }, a.yearsToFourPercentTarget !== null ? `${a.yearsToFourPercentTarget} years` : h('span', { class: 'text-muted' }, 'Not on pace within 100 years — increase investment rate'))))))),
        h('div', { class: 'card mt-4 border-success' }, h('div', { class: 'card-header bg-success text-white' }, h('i', { class: 'bi bi-graph-up-arrow' }), ' AI Investment Advisor'), h('div', { class: 'card-body' }, h('div', { class: 'row' },
            h('div', { class: 'col-md-6' }, h('h6', null, 'Your Current Allocation'), h('ul', null, none ? h('li', { class: 'text-muted' }, 'No investment-like balances recorded yet.') : Object.entries(aa).map(([k, v]) => h('li', null, `${k}: ${nf(v)}`)))),
            h('div', { class: 'col-md-6' }, h('h6', null, 'AI Recommendations'), h('ul', null, rec.map((x) => h('li', null, x)), none ? h('li', { class: 'text-muted' }, 'Once you have investment-like balances (DPS, Islamic DPS, FD, Investment), allocation advice will appear here.') : null))))),
        aiPanel(ai, { title: 'AI Insights for This Period', icon: 'bi-graph-up-arrow', headerClass: 'bg-success text-white', page: 'monthly-invest', cats, ctx }))));

    if (growth.years.length) live.push(await chart(gCanvas, { type: 'line', data: { labels: growth.years, datasets: [{ label: 'Investment Amount', data: growth.amounts, borderColor: '#4CAF50', backgroundColor: 'rgba(76, 175, 80, 0.2)', fill: true, tension: 0.4 }] },
        options: { plugins: { tooltip: { callbacks: { label: (c) => `৳ ${c.parsed.y.toLocaleString()}` } } }, scales: { y: { beginAtZero: true, title: { display: true, text: 'Amount (BDT)' }, ticks: { callback: (v) => `৳ ${v.toLocaleString()}` } }, x: { title: { display: true, text: 'Year' } } } } }));
    if (!none) live.push(await chart(aCanvas, { type: 'doughnut', data: { labels: Object.keys(aa), datasets: [{ data: Object.values(aa), backgroundColor: ['#667eea', '#f5576c', '#4facfe', '#fee140', '#fa709a'] }] }, options: { plugins: { legend: { position: 'bottom' } } } }));
}
