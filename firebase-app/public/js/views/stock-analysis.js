// Stock Analysis (stocks/analysis.blade.php + _analysis_detail.blade.php). DSE price history cannot be fetched from the browser:
// the owner pastes "date,open,high,low,close,volume" per share; it is kept in this browser (localStorage) only.
import { h, spinner, openModal, toast } from '../ui.js';
import * as S from '../data/stocks.js';
import { aiBox } from '../ai/explain.js';
import { candleCalls, popupAdvice, parseBars, CIRCUIT } from '../engine/stock-analysis.js';
import { COMMISSION } from '../engine/stocks.js';
import { rowFor, loadHistory, saveHistory, watchlist, WATCH_KEY, DEFAULT_WATCH, dm } from './stocks-logic.js';

const n = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? '-' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (v) => (v === null || v === undefined ? '-' : `${(v * 100).toFixed(1)}%`);
const badge = (v) => (v.startsWith('BUY') ? 'bg-success' : v.startsWith('WATCH') ? 'bg-info text-dark' : v.startsWith('AVOID') ? 'bg-danger' : 'bg-secondary');
const CALL = { Buy: 'bg-success', Sell: 'bg-danger', Hold: 'bg-secondary' };

export async function render(el, ctx) {
    const { settings } = ctx;
    el.append(spinner());
    const data = await S.load(), p = await S.portfolio();
    const heldMap = Object.fromEntries(p.holdings.map((x) => [x.symbol, x]));
    let watch = localStorage.getItem(WATCH_KEY) ?? DEFAULT_WATCH;
    const draw = () => {
        const syms = [...new Set([...p.holdings.map((x) => x.symbol), ...watchlist(watch)])];
        const rows = syms.map((s) => rowFor(s, parseBars(loadHistory(s)).bars, data.symbols[s], heldMap[s]));
        const missing = rows.filter((r) => !r.a.ok);
        const input = h('input', { class: 'form-control form-control-sm', style: 'min-width:260px', value: watch, placeholder: 'Watchlist e.g. GP,BRACBANK', title: 'Comma-separated trading codes', 'aria-label': 'Watchlist' });
        const body = h('tbody');
        for (const r of rows) {
            const a = r.a, z = heldMap[r.sym], price = data.symbols[r.sym]?.price ?? null;
            // Held share with no history: the zero-loss sell and rise still come from the portfolio and the saved price.
            const zero = a.ok ? a.zero : z && price ? (() => { const be = z.avg_cost / (1 - COMMISSION), zl = be * 1.01; return { zero_loss_sell: zl, rise_needed: zl / price - 1, circuit_days: Math.ceil(Math.log(Math.max(zl / price, 1.0001)) / Math.log(1 + CIRCUIT)) }; })() : null;
            const cat = data.symbols[r.sym]?.category ?? '?';
            const link = h('button', { type: 'button', class: 'btn btn-link btn-sm p-0 fw-bold', title: 'Show all details', onclick: () => detail(r) }, r.sym);
            const tag = [' ', h('span', { class: 'badge bg-light text-dark' }, cat), r.held ? [' ', h('span', { class: 'badge bg-primary' }, 'held')] : null];
            if (!a.ok) {
                body.append(h('tr', null, h('td', null, link, tag), h('td', null, h('span', { class: 'badge bg-secondary' }, 'No history')), h('td', { class: 'text-end' }, n(price, 1)), h('td', { colspan: 13, class: 'text-muted small' }, `${a.reason}. Paste the price history to see signals.`),
                    h('td', { class: 'text-end' }, zero ? n(zero.zero_loss_sell, 1) : ''), h('td', { class: `text-end ${zero && zero.rise_needed > 0 ? 'text-danger' : 'text-success'}` }, zero ? [pct(zero.rise_needed), h('span', { class: 'text-muted small' }, ` (≥${zero.circuit_days} day${zero.circuit_days === 1 ? '' : 's'})`)] : '')));
                continue;
            }
            const pl = a.plan;
            body.append(h('tr', null, h('td', null, link, tag), h('td', null, h('span', { class: `badge ${badge(a.verdict)}` }, a.verdict)), h('td', { class: 'text-end' }, n(a.close, 1)), h('td', { class: `text-end ${a.change < 0 ? 'text-danger' : 'text-success'}` }, pct(a.change)),
                Object.values(a.signals).map((on) => h('td', null, on ? h('i', { class: 'bi bi-check-circle-fill text-success' }) : h('i', { class: 'bi bi-dash text-muted' }))), h('td', { class: 'text-end' }, n(a.rsi, 0)),
                h('td', { class: 'text-end' }, `${n(pl.buy_low, 1)} – ${n(pl.buy_high, 1)}`), h('td', { class: 'text-end text-danger' }, n(pl.stop, 1)), h('td', { class: 'text-end text-success' }, `${n(pl.target, 1)} – ${n(pl.sell_high, 1)}`),
                h('td', { class: 'text-end' }, n(pl.rr, 1)), h('td', { class: 'text-end' }, `${pl.days} days`), h('td', { class: 'text-end' }, zero ? n(zero.zero_loss_sell, 1) : ''),
                h('td', { class: `text-end ${zero && zero.rise_needed > 0 ? 'text-danger' : 'text-success'}` }, zero ? [pct(zero.rise_needed), h('span', { class: 'text-muted small' }, ` (≥${zero.circuit_days} day${zero.circuit_days === 1 ? '' : 's'})`)] : '')));
        }
        if (!rows.length) body.append(h('tr', null, h('td', { colspan: 17, class: 'text-muted' }, 'Nothing to show.')));
        const headers = ['Symbol', 'Verdict', 'Close', 'Day', 'MA14', 'MACD', 'Hammer', 'Spin. top', 'Escal.', 'RSI', 'Buy range', 'Stop loss', 'Sell range', 'R:R', 'Wait', 'Zero-loss sell', 'Rise needed'];
        const right = new Set(['Close', 'Day', 'RSI', 'Buy range', 'Stop loss', 'Sell range', 'R:R', 'Wait', 'Zero-loss sell', 'Rise needed']);
        el.replaceChildren(
            h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
                h('div', null, h('h2', { class: 'h4 mb-0' }, 'Stock Analysis · DSE'),
                    h('div', { class: 'text-muted small' }, 'Daily prices you paste (dse.com.bd cannot be read from the browser; the history is kept in this browser only), company category from your portfolio. Signals: MA14, MACD(12,26,9), RSI14, last 15 candles. DSE daily limit ±10%.')),
                h('div', { class: 'd-flex flex-wrap gap-2' }, h('a', { href: '#/stocks', class: 'btn btn-outline-secondary btn-sm' }, h('i', { class: 'bi bi-arrow-left' }), ' Portfolio'),
                    h('form', { class: 'd-flex gap-2', onsubmit: (e) => { e.preventDefault(); watch = watchlist(input.value).join(','); localStorage.setItem(WATCH_KEY, watch); draw(); } }, input, h('button', { class: 'btn btn-primary btn-sm' }, 'Analyse')),
                    h('button', { type: 'button', class: 'btn btn-outline-success btn-sm', onclick: () => historyModal(syms, null) }, h('i', { class: 'bi bi-clipboard-data' }), ' Paste price history'))),
            missing.length ? h('div', { class: 'alert alert-warning py-2' }, `No price history yet for: ${missing.map((r) => r.sym).join(', ')}. Holdings-based figures (zero-loss sell, rise needed) are shown from your portfolio.`) : null,
            h('div', { class: 'card mb-3' }, h('div', { class: 'card-header' }, h('strong', null, 'Holdings and watchlist'), h('span', { class: 'text-muted small' }, ' · buy range, stop loss, sell range and waiting period · zero-loss sell for shares you hold')),
                h('div', { class: 'card-body' }, h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm table-hover align-middle text-nowrap mb-0' }, h('thead', null, h('tr', null, headers.map((x) => h('th', { class: right.has(x) ? 'text-end' : '' }, x)))), body)),
                    h('div', { class: 'small text-muted mt-2' }, 'Zero-loss sell = break-even after both 0.40% commissions + 1% net profit. "≥ N days" = the fewest trading days to reach it at the +10% daily limit; real moves are usually slower. Wait = estimated days to reach the sell range from the 14-day average true range. Verdicts are rule-based, not advice. Scanning the whole DSE market is not possible from the browser.'))));
    };

    function historyModal(syms, pick) {
        const sel = h('select', { id: 'hist_sym', class: 'form-select' }, syms.map((s) => h('option', { value: s, selected: s === pick }, s)));
        const ta = h('textarea', { id: 'hist_text', class: 'form-control font-monospace small', rows: 10, placeholder: 'date,open,high,low,close,volume\n2026-11-01,100,102,99,101,15000' });
        const info = h('div', { class: 'small text-muted mt-1' });
        const fill = () => { ta.value = loadHistory(sel.value); info.textContent = ta.value ? `${parseBars(ta.value).bars.length} days saved in this browser.` : 'Nothing saved for this share yet.'; };
        sel.addEventListener('change', fill); fill();
        const m = openModal({ title: 'Price history', size: 'lg', body: h('div', null, h('p', { class: 'small text-muted' }, 'One line per trading day, oldest or newest first: date,open,high,low,close,volume (YYYY-MM-DD). It is saved only in this browser, per share, and never sent anywhere. At least 20 days are needed.'),
            h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: 'hist_sym' }, 'Share'), sel), h('label', { class: 'form-label', for: 'hist_text' }, 'History'), ta, info),
        footer: [h('button', { type: 'button', class: 'btn btn-outline-danger me-auto', onclick: () => { saveHistory(sel.value, ''); toast('History cleared', 'info'); m.close(); draw(); } }, 'Clear'),
            h('button', { type: 'button', class: 'btn btn-primary', onclick: () => {
                const r = parseBars(ta.value);
                if (!r.bars.length) return toast('No valid lines found.', 'warning');
                if (!saveHistory(sel.value, ta.value)) return toast('This browser could not save it (storage full or blocked).', 'danger');
                toast(`Saved ${r.bars.length} days${r.bad.length ? `; skipped ${r.bad.length} bad line(s)` : ''}`, r.bad.length ? 'warning' : 'success'); m.close(); draw();
            } }, 'Save in this browser')] });
    }

    function detail(r) {
        const a = r.a, f = r.fund;
        if (!a.ok) { historyModal([r.sym], r.sym); return; }
        const calls = candleCalls(r.bars, r.fund), adv = popupAdvice(r.sym, a, calls), pl = a.plan, z = a.zero;
        const kv = (rows) => h('table', { class: 'table table-sm mb-2' }, h('tbody', null, rows.map(([k, v, cls, tr]) => h('tr', { class: tr || '' }, h('td', null, k), h('td', { class: `text-end ${cls || ''}` }, v)))));
        const rsiTxt = a.rsi > 70 ? 'overbought' : a.rsi < 30 ? 'oversold' : '';
        const mini = (k) => { const range = Math.max(k.high - k.low, 0.0001); const ns = 'http://www.w3.org/2000/svg'; const mk = (t, at) => { const e = document.createElementNS(ns, t); for (const [x, y] of Object.entries(at)) e.setAttribute(x, y); return e; };
            const s = mk('svg', { width: 60, height: 14, 'aria-hidden': 'true' }); s.append(mk('line', { x1: 0, x2: 60, y1: 7, y2: 7, stroke: '#adb5bd' }), mk('rect', { x: 60 * (Math.min(k.open, k.close) - k.low) / range, y: 2, height: 10, width: Math.max(2, 60 * Math.abs(k.close - k.open) / range), fill: k.close >= k.open ? '#198754' : '#dc3545' })); return s; };
        const body = h('div', null,
            h('div', { class: 'd-flex flex-wrap justify-content-between gap-2 mb-3' }, h('span', { class: 'text-muted' }, f.category ? `Category ${f.category}` : ''), h('span', null, h('span', { class: `badge ${badge(a.verdict)}` }, a.verdict), h('span', { class: 'small text-muted' }, ` Tech score ${n(a.tech_score, 1)} · Fundamental score ${a.fund_score} · data to ${a.date}`))),
            h('div', { class: 'row g-3' },
                h('div', { class: 'col-lg-4' }, h('h6', null, 'Fundamental'), kv([['Category', f.category ?? '-'], ['P/E (audited)', '-'], ['NAV / P/B', '- / -'], ['52-week range', '-'], ['Sponsor holding', '-']]), h('div', { class: 'small text-muted' }, 'P/E, NAV and sponsor data come from the DSE company page, which the browser cannot read, so only the category counts here.'), h('ul', { class: 'small mb-0' }, a.notes.map((x) => h('li', null, x)))),
                h('div', { class: 'col-lg-4' }, h('h6', null, 'Technical'), kv([['MA14', `${n(a.ma14)} ${a.close > a.ma14 ? '(price above)' : '(price below)'}`], ['MACD / signal / histogram', `${n(a.macd)} / ${n(a.signal)} / ${n(a.hist)}`], ['RSI 14', `${n(a.rsi, 1)} ${rsiTxt}`], ['Support / resistance (20 days)', `${n(a.support, 1)} / ${n(a.resistance, 1)}`],
                    ['ATR 14', n(a.atr)], ['Volume / 20-day avg', `${Math.round(a.volume).toLocaleString('en-US')} / ${Math.round(a.vol_avg).toLocaleString('en-US')}`], ['OBV last 10 days', a.obv10 >= 0 ? 'Buying pressure' : 'Selling pressure', a.obv10 >= 0 ? 'text-success' : 'text-danger']])),
                h('div', { class: 'col-lg-4' }, h('h6', null, 'Trade plan'), kv([['Buy range', `${n(pl.buy_low, 1)} – ${n(pl.buy_high, 1)}`], ['Stop loss', n(pl.stop, 1), 'text-danger'], ['Sell range', `${n(pl.target, 1)} – ${n(pl.sell_high, 1)}`, 'text-success'], ['Reward : risk', n(pl.rr, 1)], ['Waiting period', `about ${pl.days} trading days`],
                    ["Tomorrow's price limit", `${n(pl.lower_limit, 1)} – ${n(pl.upper_limit, 1)}`], ...(z ? [[`You hold ${z.qty.toLocaleString('en-US')} @ ${n(z.avg_cost)}`, `break-even ${n(z.break_even)}`, '', 'table-primary'], [h('strong', null, 'Zero-loss sell'), h('span', null, h('strong', null, n(z.zero_loss_sell, 1)), ` (${pct(z.rise_needed)})`), '', 'table-primary']] : [])]))),
            aiBox({ page: `stock:${r.sym}`, metrics: adv.metrics, template: adv.template, title: "AI view of today's signal", settings }),
            h('h6', { class: 'mt-3' }, 'Last 15 candles'),
            h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm align-middle text-nowrap mb-0' }, h('thead', null, h('tr', null, ['Date', '', 'Open', 'High', 'Low', 'Close', 'Change', 'Volume', 'Pattern', 'AI prediction'].map((x, i) => h('th', { class: i > 1 && i < 8 ? 'text-end' : '' }, x)))),
                h('tbody', null, [...a.candles].reverse().map((k) => { const c = calls[k.date];
                    return h('tr', null, h('td', null, dm(k.date)), h('td', { style: 'width:70px' }, mini(k)), ['open', 'high', 'low', 'close'].map((x) => h('td', { class: 'text-end' }, n(k[x], 1))), h('td', { class: `text-end ${k.change < 0 ? 'text-danger' : 'text-success'}` }, pct(k.change)),
                        h('td', { class: 'text-end' }, k.volume.toLocaleString('en-US')), h('td', null, k.patterns.join(', ')), h('td', { style: 'white-space:normal;min-width:280px' }, c ? [h('span', { class: `badge ${CALL[c.call]}` }, c.call), ' ', h('span', { class: 'small' }, c.meaning)] : h('span', { class: 'text-muted' }, '-'))); })))),
            h('div', { class: 'small text-muted mt-2' }, "AI prediction: Buy / Sell / Hold worked out from that day's price signals only (MA14, MACD, RSI, candles), so past rows show what was known then. The AI box explains today's signal. Not financial advice."),
            h('div', { class: 'mt-2' }, h('button', { type: 'button', class: 'btn btn-sm btn-outline-secondary', onclick: () => historyModal([r.sym], r.sym) }, 'Edit price history')));
        openModal({ title: r.sym, body, size: 'xl' });
    }
    draw();
}
