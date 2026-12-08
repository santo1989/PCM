// Stock Portfolio (stocks/index.blade.php). Browser-only: dse.com.bd refuses browser requests, so prices are typed or pasted.
import { h, spinner, openModal, confirmModal, alertBox, toast } from '../ui.js';
import * as S from '../data/stocks.js';
import { aiBox } from '../ai/explain.js';
import { LOT_TARGETS, tkf, pctf, tone, dmy, dm, sellable, pricedOn, priceRows } from './stocks-logic.js';
import { parsePrices } from '../engine/stock-analysis.js';

const th = (t, right) => h('th', { class: right ? 'text-end' : '' }, t);
const td = (c, cls = '') => h('td', { class: cls }, c);
const tbl = (head, body, foot, cls = 'table table-sm table-hover align-middle text-nowrap mb-0') => h('div', { class: 'table-responsive' }, h('table', { class: cls }, h('thead', { class: 'table-light' }, h('tr', null, head)), h('tbody', null, body), foot || null));
const empty = (n, t) => h('tr', null, h('td', { colspan: n, class: 'text-center text-muted py-4' }, t));
const badge = (t, c = 'text-bg-light border') => h('span', { class: `badge ${c}` }, t);

export async function render(el, ctx) {
    const { M, navigate } = ctx;
    el.append(spinner());
    let target = Number(sessionStorage.getItem('pcm-stock-target')) || 0.03, tab = sessionStorage.getItem('pcm-stock-tab') || 'holdings';
    if (!LOT_TARGETS.includes(target)) target = 0.03;
    const data = await S.load();
    const reload = () => { el.replaceChildren(); return render(el, ctx); };
    const today = M.today();
    const p = (await S.portfolio(today, target)), t = p.totals, d = data;
    const symbolsList = Object.values(d.symbols).sort((a, b) => (a.symbol < b.symbol ? -1 : 1));
    const dl = h('datalist', { id: 'stockSymbols' }, symbolsList.map((s) => h('option', { value: s.symbol }, s.company || '')));

    // ---- forms ----
    const inp = (id, label, attrs = {}, cls = 'col-6', hint) => h('div', { class: cls }, h('label', { class: 'form-label', for: id }, label), h('input', { id, class: 'form-control', ...attrs }), hint ? h('div', { class: 'form-text' }, hint) : null);
    const sel = (id, label, opts, cls = 'col-6', value) => h('div', { class: cls }, h('label', { class: 'form-label', for: id }, label), h('select', { id, class: 'form-select' }, opts.map(([v, tx]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, tx))));
    const val = (root, id) => root.querySelector(`#${id}`).value.trim();
    const save = async (m, msg, fn, okText) => {
        const err = m.el.querySelector('[data-err]');
        err.replaceChildren();
        try {
            if (!(await confirmModal(msg, { title: 'Save to your data?', ok: 'Save' }))) return;
            await fn(); m.close(); toast(okText, 'success'); ctx.refreshShell?.(); await reload();
        } catch (e) { err.replaceChildren(alertBox(e.message)); }
    };
    const form = (title, rows, footerBtn) => { const body = h('div', { class: 'row g-3' }, rows); const wrap = h('div', null, h('div', { 'data-err': '' }), body); const m = openModal({ title, body: wrap, size: 'md', footer: footerBtn(() => m, body) }); return m; };
    const saveBtn = (fn) => h('button', { type: 'button', class: 'btn btn-primary', onclick: () => fn() }, h('i', { class: 'bi bi-check-lg' }), ' Save');

    function tradeModal(pre = {}) {
        const lotOpts = [['', 'Oldest lot first'], ...p.lots.map((l) => [l.id, `${l.symbol}-L${l.id} · ${l.qty.toLocaleString('en-US')} @ ${tkf(l.rate)} · ${pctf(l.pl_pct)}`])];
        const rows = [inp('tr_date', 'Date', { type: 'date', value: today, required: true }), sel('tr_side', 'Buy / Sell', [['Buy', 'Buy'], ['Sell', 'Sell']], 'col-6', pre.side),
            inp('tr_symbol', 'Symbol', { list: 'stockSymbols', class: 'form-control text-uppercase', maxlength: 32, autocomplete: 'off', value: pre.symbol || '' }), sel('tr_market', 'Market', [['Public', 'Public'], ['Spot', 'Spot']]),
            inp('tr_qty', 'Quantity', { type: 'number', min: 1, step: 1, value: pre.qty ?? '' }), inp('tr_rate', 'Rate (Tk)', { type: 'number', min: 0.0001, step: 'any', value: pre.rate ?? '' }),
            inp('tr_comm', 'Commission (Tk)', { type: 'number', min: 0, step: 'any', placeholder: 'Empty = 0.40% of amount' }, 'col-12', 'Leave empty to use 0.40%, or type the amount from the LBSL ledger.'),
            sel('tr_lot', 'Sell against lot (optional, sells only)', lotOpts, 'col-12', pre.lot_id),
            h('div', { class: 'col-12' }, h('details', null, h('summary', { class: 'small' }, 'New stock? Company and DSE category'), h('div', { class: 'row g-2 mt-1' },
                h('div', { class: 'col-8' }, h('input', { id: 'tr_company', class: 'form-control', placeholder: 'Company name', maxlength: 191, 'aria-label': 'Company name' })),
                h('div', { class: 'col-4' }, h('select', { id: 'tr_cat', class: 'form-select', 'aria-label': 'DSE category' }, Object.keys(S.SETTLEMENT_DAYS).map((c) => h('option', null, c)))))))];
        const m = form('Add trade', rows, (mm, body) => saveBtn(() => {
            const side = val(body, 'tr_side'), sym = val(body, 'tr_symbol').toUpperCase();
            const r = { date: val(body, 'tr_date'), side, symbol: sym, market: val(body, 'tr_market'), qty: Number(val(body, 'tr_qty')), rate: Number(val(body, 'tr_rate')), commission: val(body, 'tr_comm'),
                lotId: side === 'Sell' ? val(body, 'tr_lot') : '', company: val(body, 'tr_company'), category: val(body, 'tr_cat') };
            save(mm(), `${side} ${r.qty} ${sym} @ ${r.rate}?`, () => S.saveTrade(r), 'Trade saved');
        }));
        return m;
    }
    function cashModal() {
        form('BO account cash', [inp('cs_date', 'Date', { type: 'date', value: today, required: true }), sel('cs_type', 'Type', ['Deposit', 'Withdraw', 'Fee', 'Dividend'].map((x) => [x, x])),
            inp('cs_amount', 'Amount (Tk)', { type: 'number', min: 0.01, step: 'any' }, 'col-12'), inp('cs_text', 'Particulars', { maxlength: 191, placeholder: 'e.g. SCB NPS collection' }, 'col-12')],
        (mm, body) => saveBtn(() => { const r = { date: val(body, 'cs_date'), type: val(body, 'cs_type'), amount: Number(val(body, 'cs_amount')), particulars: val(body, 'cs_text') }; save(mm(), `${r.type} of Tk ${r.amount}?`, () => S.saveCash(r), 'Saved'); }));
    }
    function dividendModal() {
        form('Dividend', [inp('dv_symbol', 'Symbol', { list: 'stockSymbols', class: 'form-control text-uppercase', maxlength: 32, autocomplete: 'off' }), inp('dv_bo', 'BO account', { value: 'LBSL', maxlength: 191 }),
            inp('dv_record', 'Record date', { type: 'date' }), inp('dv_pct', 'Dividend %', { type: 'number', min: 0, step: 'any' }), inp('dv_qty', 'Shares held', { type: 'number', min: 0, step: 1 }),
            inp('dv_gross', 'Gross (Tk)', { type: 'number', min: 0.01, step: 'any' }), inp('dv_tax', 'Tax at source (Tk)', { type: 'number', min: 0, step: 'any' }),
            inp('dv_received', 'Received on', { type: 'date' }, 'col-6', 'Empty = still receivable. When set, the net amount is also added as BO cash.')],
        (mm, body) => saveBtn(() => {
            const r = { symbol: val(body, 'dv_symbol'), boAccount: val(body, 'dv_bo'), recordDate: val(body, 'dv_record'), percent: val(body, 'dv_pct'), qty: val(body, 'dv_qty'), gross: Number(val(body, 'dv_gross')), tax: val(body, 'dv_tax'), receivedDate: val(body, 'dv_received') };
            save(mm(), `Dividend of Tk ${r.gross} for ${r.symbol.toUpperCase()}?`, () => S.saveDividend(r), 'Saved');
        }));
    }
    function priceModal() {
        const rows = priceRows(d.symbols, p.holdings);
        const paste = h('textarea', { id: 'px_paste', class: 'form-control form-control-sm', rows: 4, placeholder: 'GP 245.5\nBRACBANK 38.2' });
        const boxes = rows.map((s) => h('input', { id: `px_${s.symbol}`, type: 'number', min: 0.0001, step: 'any', class: 'form-control form-control-sm text-end', value: s.price ?? '', placeholder: 'no price', dataset: { symbol: s.symbol } }));
        const body = h('div', null, h('div', { 'data-err': '' }),
            h('p', { class: 'small text-muted' }, "Today's last traded price. The price it replaces becomes yesterday's close for the day change. dse.com.bd cannot be read from the browser, so type the prices or paste lines like \"SYMBOL price\"."),
            h('div', { class: 'mb-3' }, h('label', { class: 'form-label small', for: 'px_paste' }, 'Paste prices (one "SYMBOL price" per line)'), paste,
                h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary mt-1', onclick: () => {
                    const r = parsePrices(paste.value), unknown = Object.keys(r.prices).filter((k) => !d.symbols[k]);
                    for (const [k, v] of Object.entries(r.prices)) { const b = boxes.find((x) => x.dataset.symbol === k); if (b) b.value = v; }
                    const bad = [...r.bad, ...unknown.map((k) => `${k} (not in your shares)`)];
                    toast(`Filled ${Object.keys(r.prices).length - unknown.length} price(s).${bad.length ? ` Skipped: ${bad.join('; ')}` : ''}`, bad.length ? 'warning' : 'info');
                } }, 'Fill the boxes')),
            rows.map((s, i) => h('div', { class: 'row g-2 align-items-center mb-2' }, h('label', { class: 'col-5 col-form-label col-form-label-sm', for: `px_${s.symbol}` }, h('span', { class: 'fw-semibold' }, s.symbol), ' ', s.held ? badge('held', 'text-bg-primary') : null), h('div', { class: 'col-7' }, boxes[i]))));
        const m = openModal({ title: 'Market prices (LTP)', body, size: 'md', footer: saveBtn(() => {
            const prices = Object.fromEntries(boxes.filter((b) => b.value !== '' && Number(b.value) !== d.symbols[b.dataset.symbol]?.price).map((b) => [b.dataset.symbol, Number(b.value)]));
            if (!Object.keys(prices).length) return toast('No price was changed.', 'info');
            save(m, `Save ${Object.keys(prices).length} price(s)? The unrealized entry in your ledger (if any) is updated too.`, () => S.updatePrices(prices, today), 'Prices saved');
        }) });
    }

    // ---- page ----
    const on = pricedOn(p, d.symbols);
    const head = h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
        h('div', null, h('h2', { class: 'h4 mb-0' }, 'Stock Portfolio · DSE'),
            h('div', { class: 'text-muted small' }, `Average-cost method incl. 0.40% commission, same as LBSL. As of ${dmy(today)}.`, on ? ` Prices from ${dmy(on)}; type or paste them with Update prices (DSE cannot be fetched from the browser).` : '')),
        h('div', { class: 'd-flex flex-wrap gap-2' },
            h('a', { href: '#/stock-analysis', class: 'btn btn-outline-dark btn-sm' }, h('i', { class: 'bi bi-graph-up-arrow' }), ' Analysis'),
            h('a', { href: '#/stock-upload', class: 'btn btn-success btn-sm' }, h('i', { class: 'bi bi-file-earmark-arrow-up' }), ' Upload documents'),
            h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => tradeModal() }, h('i', { class: 'bi bi-plus-lg' }), ' Trade'),
            h('button', { class: 'btn btn-outline-primary btn-sm', type: 'button', onclick: cashModal }, h('i', { class: 'bi bi-cash-coin' }), ' Cash'),
            h('button', { class: 'btn btn-outline-primary btn-sm', type: 'button', onclick: dividendModal }, h('i', { class: 'bi bi-gift' }), ' Dividend'),
            h('button', { class: 'btn btn-outline-success btn-sm', type: 'button', onclick: priceModal, title: 'Type or paste the latest price of each share' }, h('i', { class: 'bi bi-cloud-download' }), ' Update prices'),
            h('button', { class: 'btn btn-outline-secondary btn-sm', type: 'button', onclick: priceModal }, h('i', { class: 'bi bi-tags' }), ' Edit prices')));

    const cards = h('div', { class: 'row g-3 mb-3' }, [
        ['Total equity', t.equity, `Cash ${tkf(t.cash_balance, 0)} + market value`, null],
        ['Market value', t.value, `Cost ${tkf(t.cost, 0)}${t.unpriced ? ` · ${t.unpriced} without price` : ''}`, null],
        ['Unrealized P/L', t.unrealized, `${pctf(t.unrealized_pct)} after sell commission`, t.unrealized],
        ['Realized P/L', t.realized, `Commission paid ${tkf(t.commission, 0)}`, t.realized],
        ['Gain vs capital', t.gain, `${pctf(t.return_pct)} of ${tkf(t.capital, 0)} invested`, t.gain],
        ['Dividends', t.dividends_received, `Receivable ${tkf(t.dividends_receivable, 0)}`, null]].map(([l, v, hint, sign]) =>
        h('div', { class: 'col-6 col-lg-4 col-xl-2' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-body p-3' }, h('div', { class: 'small text-muted' }, l), h('div', { class: `fs-5 fw-bold ${sign === null ? '' : tone(sign)}` }, tkf(v, 0)), h('div', { class: 'small text-muted' }, hint))))));

    const adv = S.advice(p);
    const ai = h('div', { class: 'mb-3' }, aiBox({ page: 'stocks', metrics: adv.metrics, template: adv.template, title: 'AI recommendations for your portfolio', settings: ctx.settings }));

    const holdings = h('div', { class: 'card' }, h('div', { class: 'card-body' },
        h('div', { class: 'small text-muted mb-2' }, `${t.shares.toLocaleString('en-US')} shares · ${t.sellable.toLocaleString('en-US')} sellable today · ${t.immature.toLocaleString('en-US')} not matured yet (T+2, Z = T+3, Spot = T+1).`),
        tbl(['Symbol', 'Qty', 'Sellable', 'Avg cost', 'Cost', 'Price', 'Day', 'Market value', 'Unrealized', '%', 'Break-even', 'Avg days'].map((x, i) => th(x, i)),
            p.holdings.length ? p.holdings.map((x) => h('tr', null,
                td([h('span', { class: 'fw-semibold' }, x.symbol), ' ', badge(x.category), h('div', { class: 'small text-muted' }, x.company || '')]),
                td(x.qty.toLocaleString('en-US'), 'text-end'), td([x.sellable.toLocaleString('en-US'), x.immature ? h('div', { class: 'small text-warning' }, `${x.immature.toLocaleString('en-US')} from ${dm(x.next_mature)}`) : null], 'text-end'),
                td(tkf(x.avg_cost, 4), 'text-end'), td(tkf(x.cost), 'text-end'), td(tkf(x.price), 'text-end'), td(pctf(x.day_change_pct), `text-end ${tone(x.day_change_pct)}`), td(tkf(x.value), 'text-end'),
                td(tkf(x.unrealized), `text-end fw-semibold ${tone(x.unrealized)}`), td(pctf(x.unrealized_pct), `text-end ${tone(x.unrealized_pct)}`), td(tkf(x.break_even), 'text-end'), td(Math.round(x.avg_days).toLocaleString('en-US'), 'text-end')))
                : [empty(12, 'No open holdings. Add a trade or upload a broker document.')],
            p.holdings.length ? h('tfoot', { class: 'fw-bold' }, h('tr', null, td('Total'), td(t.shares.toLocaleString('en-US'), 'text-end'), td(t.sellable.toLocaleString('en-US'), 'text-end'), td(''), td(tkf(t.cost), 'text-end'), td(''), td(''), td(tkf(t.value), 'text-end'),
                td(tkf(t.unrealized), `text-end ${tone(t.unrealized)}`), td(pctf(t.unrealized_pct), `text-end ${tone(t.unrealized_pct)}`), td(''), td(''))) : null)));

    const ls = p.lot_summary;
    const targetSel = h('select', { id: 'lotTarget', class: 'form-select form-select-sm w-auto', onchange: (e) => { sessionStorage.setItem('pcm-stock-target', e.target.value / 100); sessionStorage.setItem('pcm-stock-tab', 'lots'); reload(); } },
        LOT_TARGETS.map((o) => h('option', { value: o * 100, selected: Math.abs(o - ls.target) < 1e-9 }, `${Math.round(o * 100)}%`)));
    const lots = h('div', { class: 'card' },
        h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between align-items-center' }, h('span', { class: 'fw-semibold' }, 'Lot-wise holdings – sell each buy lot on its own profit'),
            h('div', { class: 'd-flex align-items-center gap-2 no-print' }, h('label', { class: 'small text-muted text-nowrap', for: 'lotTarget' }, 'Target profit per lot'), targetSel)),
        h('div', { class: 'card-body' }, h('div', { class: 'small text-muted mb-2' }, 'Lots in profit now: ', h('strong', null, `${ls.in_profit} of ${ls.count}`), ' · Net profit if you sell all profitable lots now: ', h('strong', { class: tone(ls.profit_now) }, tkf(ls.profit_now)),
            ' · Target is net, after both 0.40% commissions. A sell saved against a lot comes out of that lot; otherwise the oldest lot goes first.'),
            tbl(['Lot', 'Buy date', 'Buy qty', 'Open qty', 'Buy rate', 'Paid (incl comm)', 'Sellable from', 'Cost / share', 'Open cost', 'Days', 'Price', 'Market value', 'Net if sold', 'Lot P/L', '%', 'Break-even', 'Target price', 'Move needed', 'Decision', ''].map((x, i) => (i === 1 || i === 6 || i === 18 ? th(x) : i === 19 ? h('th', { class: 'no-print' }) : th(x, true))),
                p.lots.length ? p.lots.map((l) => h('tr', null,
                    td([h('span', { class: 'fw-semibold' }, `${l.symbol}-L${l.id}`), ' ', badge(l.category)]), td(dmy(l.date)), td(l.buy_qty.toLocaleString('en-US'), 'text-end'), td(l.qty.toLocaleString('en-US'), 'text-end'), td(tkf(l.rate), 'text-end'), td(tkf(l.paid), 'text-end'),
                    td(dmy(l.mature), l.matured ? '' : 'text-warning'), td(tkf(l.cost_share), 'text-end'), td(tkf(l.cost), 'text-end'), td(l.days, 'text-end'), td(tkf(l.price), 'text-end'), td(tkf(l.value), 'text-end'), td(tkf(l.net_if_sold), 'text-end'),
                    td(tkf(l.pl), `text-end fw-semibold ${tone(l.pl)}`), td(pctf(l.pl_pct), `text-end ${tone(l.pl_pct)}`), td(tkf(l.break_even), 'text-end'), td(tkf(l.target_price), 'text-end'), td(pctf(l.move), 'text-end'),
                    td(badge(l.decision, l.decision.startsWith('SELL') ? 'text-bg-success' : sellable(l) ? 'text-bg-info' : 'text-bg-light border')),
                    h('td', { class: 'no-print' }, sellable(l) ? h('button', { type: 'button', class: 'btn btn-sm btn-outline-success', onclick: () => tradeModal({ side: 'Sell', symbol: l.symbol, qty: l.qty, rate: l.price, lot_id: l.id }) }, 'Sell lot') : null)))
                    : [empty(20, 'No open lots.')])));

    const realized = h('div', { class: 'card' }, h('div', { class: 'card-body' }, tbl(['Symbol', 'Bought', 'Buy cost', 'Sold', 'Sell proceeds', 'Commission', 'Realized P/L', 'Position'].map((x, i) => th(x, i > 0 && i < 7)),
        p.realized.map((r) => h('tr', null, td([h('span', { class: 'fw-semibold' }, r.symbol), h('div', { class: 'small text-muted' }, r.company || '')]), td(r.buy_qty.toLocaleString('en-US'), 'text-end'), td(tkf(r.buy_cost), 'text-end'), td(r.sell_qty.toLocaleString('en-US'), 'text-end'),
            td(tkf(r.sell_net), 'text-end'), td(tkf(r.commission), 'text-end'), td(tkf(r.realized), `text-end fw-semibold ${tone(r.realized)}`), td(badge(r.open ? 'Open' : 'Closed', r.open ? 'text-bg-primary' : 'text-bg-secondary')))),
        h('tfoot', { class: 'fw-bold' }, h('tr', null, td('Total'), td(''), td(tkf(t.buy), 'text-end'), td(''), td(tkf(t.sell), 'text-end'), td(tkf(t.commission), 'text-end'), td(tkf(t.realized), `text-end ${tone(t.realized)}`), td(''))))));

    const trades = h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('div', { style: 'max-height:70vh;overflow:auto' }, tbl(['Date', 'Side', 'Symbol', 'Market', 'Qty', 'Rate', 'Amount', 'Commission', 'Net', 'Realized P/L'].map((x, i) => th(x, i > 3)),
        [...p.trades].reverse().map((r) => h('tr', null, td(dmy(r.date)), td(badge(r.side, r.side === 'Buy' ? 'text-bg-success' : 'text-bg-danger')), td(r.symbol, 'fw-semibold'), td(r.market), td(r.qty.toLocaleString('en-US'), 'text-end'), td(tkf(r.rate, 4), 'text-end'),
            td(tkf(r.amount), 'text-end'), td(tkf(r.commission), 'text-end'), td(tkf(r.net), 'text-end'), td(r.realized === null ? '' : tkf(r.realized), `text-end ${tone(r.realized)}`))), null, 'table table-sm table-hover align-middle text-nowrap mb-0'))));

    const cashRows = [...d.cash].sort((a, b) => (a.date < b.date ? 1 : -1));
    const divRows = [...d.dividends].sort((a, b) => (a.recordDate < b.recordDate ? 1 : -1));
    const cash = h('div', { class: 'row g-3' },
        h('div', { class: 'col-12 col-xl-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between' }, h('span', null, 'BO account cash'), h('span', { class: 'small' }, 'Balance ', h('span', { class: 'fw-bold' }, tkf(t.cash_balance)))),
            h('div', { class: 'card-body' }, h('div', { class: 'small text-muted mb-2' }, `Deposits ${tkf(t.deposit, 0)} − withdrawals ${tkf(t.withdraw, 0)} − fees ${tkf(t.fees, 0)} + dividends ${tkf(t.dividends_received, 0)} − buys ${tkf(t.buy, 0)} + sells ${tkf(t.sell, 0)}`),
                tbl(['Date', 'Type', 'Particulars', 'In', 'Out'].map((x, i) => th(x, i > 2)), cashRows.map((c) => h('tr', null, td(dmy(c.date), 'text-nowrap'), td(c.type), td(c.particulars || '', 'small'), td(c.cashIn ? tkf(c.cashIn) : '', 'text-end text-success'), td(c.cashOut ? tkf(c.cashOut) : '', 'text-end text-danger'))), null, 'table table-sm align-middle mb-0')))),
        h('div', { class: 'col-12 col-xl-6' }, h('div', { class: 'card h-100' }, h('div', { class: 'card-header' }, 'Dividends'), h('div', { class: 'card-body' },
            tbl(['Symbol', 'Record date', '%', 'Qty', 'Gross', 'Net', 'Status'].map((x, i) => th(x, i > 1 && i < 6)), divRows.map((v) => h('tr', null, td([v.symbol, h('div', { class: 'small text-muted fw-normal' }, v.boAccount || '')], 'fw-semibold'), td(dmy(v.recordDate)), td(v.percent ?? '', 'text-end'), td(v.qty ?? '', 'text-end'),
                td(tkf(v.gross), 'text-end'), td(tkf(v.net), 'text-end'), td([badge(v.status, v.status === 'Received' ? 'text-bg-success' : 'text-bg-warning'), v.receivedDate ? h('div', { class: 'small text-muted' }, dmy(v.receivedDate)) : null]))), null, 'table table-sm align-middle mb-0 text-nowrap')))));

    const TABS = [['holdings', 'Holdings', holdings], ['lots', 'Lots', lots], ['realized', 'Realized P/L', realized], ['trades', 'Trades', trades], ['cash', 'Cash & dividends', cash]];
    if (!TABS.some((x) => x[0] === tab)) tab = 'holdings';
    const tabs = h('ul', { class: 'nav nav-tabs mb-3 flex-nowrap overflow-auto', role: 'tablist' }, TABS.map(([id, label]) => h('li', { class: 'nav-item', role: 'presentation' },
        h('button', { class: `nav-link text-nowrap ${id === tab ? 'active' : ''}`, 'data-bs-toggle': 'tab', 'data-bs-target': `#tab-${id}`, type: 'button', role: 'tab', onclick: () => sessionStorage.setItem('pcm-stock-tab', id) }, label))));
    const panes = h('div', { class: 'tab-content' }, TABS.map(([id, , body]) => h('div', { class: `tab-pane fade ${id === tab ? 'show active' : ''}`, id: `tab-${id}`, role: 'tabpanel' }, body)));
    el.replaceChildren(head, cards, ai, tabs, panes, dl);
}
