// Port of app/Services/StockPortfolio.php::compute()/advice() plus the trade/cash/dividend checks of StockPortfolioController.
// Pure JS. Trades are { id, date, side:'Buy'|'Sell', symbol, lotId, market:'Public'|'Spot', qty, rate, commission }; money in taka.
import { parse, ymd } from '../model.js';
import { round } from './timeseries.js';

export const COMMISSION = 0.004;
export const SETTLEMENT_DAYS = { A: 2, B: 2, G: 2, N: 2, Z: 3 };
export const LEDGER_GAIN = '26';
export const LEDGER_LOSS = '34';
export const CASH_IN = ['Deposit', 'Dividend'];   // as StockPortfolioController (the table also allows 'Other' from the workbook import)
export const CASH_OUT = ['Withdraw', 'Fee'];
const sum = (a) => a.reduce((s, v) => s + v, 0);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Working days after a date, Fri/Sat off. shortcut: no DSE public holidays, as in PHP. */
export function addWorkingDays(date, days) {
    const d = parse(date);
    while (days > 0) {
        d.setUTCDate(d.getUTCDate() + 1);
        if (![5, 6].includes(d.getUTCDay() === 0 ? 7 : d.getUTCDay())) days--;
    }
    return ymd(d);
}
const diffDays = (a, b) => Math.floor(Math.abs(parse(b) - parse(a)) / 86400000);
const byTime = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Every portfolio figure. trades: any order (sorted here by date then id), symbols: { SYM: {company, category, price, prevClose} },
 * cash: [{type, cashIn, cashOut}], dividends: [{status, gross}], today 'YYYY-MM-DD', target = net profit wanted per lot.
 */
export function compute(tradesIn, symbols, cash, dividends, today, target = 0.03) {
    const trades = [...tradesIn].sort(byTime);
    const pos = {}, rows = [], oversold = [];
    for (const src of trades) {
        const t = { ...src };
        const p = (pos[t.symbol] ??= { qty: 0, cost: 0, lots: [], buy_qty: 0, buy_cost: 0, sell_qty: 0, sell_net: 0, commission: 0, realized: 0 });
        const amount = t.qty * t.rate;
        p.commission += t.commission;
        t.amount = amount; t.realized = null;
        if (t.side === 'Buy') {
            t.net = amount + t.commission;
            p.qty += t.qty; p.cost += t.net; p.buy_qty += t.qty; p.buy_cost += t.net;
            const category = symbols[t.symbol]?.category ?? 'A';
            const days = t.market === 'Spot' ? 1 : (SETTLEMENT_DAYS[category] ?? 2);
            p.lots.push({ id: t.id ?? null, qty: t.qty, buy_qty: t.qty, rate: t.rate, paid: t.net, date: t.date, mature: addWorkingDays(t.date, days) });
        } else {
            t.net = amount - t.commission;
            if (t.qty > p.qty) oversold.push({ date: t.date, symbol: t.symbol, qty: t.qty, held: Math.max(p.qty, 0) });
            const soldCost = p.qty > 0 ? p.cost / p.qty * Math.min(t.qty, p.qty) : 0;
            t.realized = t.net - soldCost;
            p.qty -= t.qty;
            p.cost = p.qty > 0 ? p.cost - soldCost : 0;
            p.sell_qty += t.qty; p.sell_net += t.net; p.realized += t.realized;
            let left = t.qty;
            if (t.lotId) for (const lot of p.lots) if (String(lot.id) === String(t.lotId)) { const take = Math.min(left, lot.qty); lot.qty -= take; left -= take; }
            for (const lot of p.lots) { const take = Math.min(left, lot.qty); lot.qty -= take; left -= take; }
            p.lots = p.lots.filter((l) => l.qty > 0);
        }
        rows.push(t);
    }

    const holdings = [], realized = [];
    let lots = [];
    for (const [symbol, p] of Object.entries(pos)) {
        const s = symbols[symbol] ?? {};
        realized.push({ symbol, company: s.company ?? null, open: p.qty > 0, buy_qty: p.buy_qty, buy_cost: p.buy_cost, sell_qty: p.sell_qty, sell_net: p.sell_net, commission: p.commission, realized: p.realized });
        if (p.qty <= 0) continue;
        const price = s.price ?? null;
        for (const l of p.lots) {
            const perShare = l.paid / l.buy_qty, openCost = perShare * l.qty;
            const net = price !== null ? price * l.qty * (1 - COMMISSION) : null;
            const pl = net !== null ? net - openCost : null;
            const targetPrice = perShare * (1 + target) / (1 - COMMISSION);
            const move = price ? targetPrice / price - 1 : null;
            const matured = l.mature <= today;
            const d = parse(l.mature);
            lots.push({ id: l.id, symbol, category: s.category ?? '?', date: l.date, buy_qty: l.buy_qty, qty: l.qty, rate: l.rate, paid: l.paid, mature: l.mature, matured,
                cost_share: perShare, cost: openCost, days: diffDays(l.date, today), price, value: price !== null ? price * l.qty : null, net_if_sold: net, pl,
                pl_pct: pl !== null ? pl / openCost : null, break_even: perShare / (1 - COMMISSION), target_price: targetPrice, move,
                decision: price === null ? 'No price yet' : !matured ? `Not matured – sellable from ${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]}`
                    : move <= 0 ? 'SELL this lot – target hit' : pl > 0 ? 'In profit – can sell this lot' : `HOLD – needs ${(Math.round(move * 1000) / 10).toFixed(1)}% more` });
        }
        const value = price !== null ? price * p.qty : null;
        const sellComm = value !== null ? value * COMMISSION : null;
        const immature = p.lots.filter((l) => l.mature > today);
        const immatureQty = sum(immature.map((l) => l.qty));
        const heldDays = sum(p.lots.map((l) => l.qty * diffDays(l.date, today)));
        holdings.push({ symbol, company: s.company ?? null, category: s.category ?? '?', qty: p.qty, sellable: p.qty - immatureQty, immature: immatureQty,
            next_mature: immature.length ? immature.map((l) => l.mature).sort()[0] : null, avg_cost: p.cost / p.qty, cost: p.cost, price, value,
            net_if_sold: value !== null ? value - sellComm : null, unrealized: value !== null ? value - sellComm - p.cost : null,
            unrealized_pct: value !== null && p.cost > 0 ? (value - sellComm - p.cost) / p.cost : null, break_even: p.cost / p.qty / (1 - COMMISSION),
            day_change_pct: price !== null && s.prevClose ? (price - s.prevClose) / s.prevClose : null, avg_days: p.qty ? heldDays / p.qty : 0, oldest_buy: p.lots.length ? p.lots[0].date : null });
    }
    const sym = (a, b) => (a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0);
    holdings.sort(sym); realized.sort(sym);
    lots = lots.map((l, i) => [l, i]).sort((a, b) => sym(a[0], b[0]) || (a[0].pl_pct ?? 0) - (b[0].pl_pct ?? 0) || a[1] - b[1]).map((x) => x[0]);
    const winners = lots.filter((l) => l.matured && l.pl > 0);

    const cashBy = (type, col) => sum(cash.map((c) => (c.type === type ? Number(c[col]) : 0)));
    const buy = sum(rows.map((t) => (t.side === 'Buy' ? t.net : 0))), sell = sum(rows.map((t) => (t.side === 'Sell' ? t.net : 0)));
    const cashIn = sum(cash.map((c) => Number(c.cashIn))), cashOut = sum(cash.map((c) => Number(c.cashOut)));
    const cost = sum(holdings.map((h) => h.cost));
    const priced = holdings.filter((h) => h.value !== null);
    const value = sum(priced.map((h) => h.value)), unrealized = sum(priced.map((h) => h.unrealized));
    const deposit = cashBy('Deposit', 'cashIn'), withdraw = cashBy('Withdraw', 'cashOut'), capital = deposit - withdraw;
    const cashBalance = cashIn - cashOut - buy + sell, equity = cashBalance + value;
    return { today, holdings, realized, trades: rows, oversold, lots,
        lot_summary: { target, in_profit: winners.length, count: lots.length, profit_now: sum(winners.map((l) => l.pl)) },
        totals: { deposit, withdraw, fees: cashBy('Fee', 'cashOut'), dividends_received: cashBy('Dividend', 'cashIn'),
            dividends_receivable: sum(dividends.map((d) => (d.status === 'Receivable' ? Number(d.gross) : 0))), capital, buy, sell, commission: sum(rows.map((t) => t.commission)),
            realized: sum(realized.map((r) => r.realized)), cash_balance: cashBalance, cost, value, unrealized, unrealized_pct: cost > 0 ? unrealized / cost : 0,
            unpriced: holdings.length - priced.length, equity, gain: equity - capital, return_pct: capital > 0 ? (equity - capital) / capital : 0,
            shares: sum(holdings.map((h) => h.qty)), sellable: sum(holdings.map((h) => h.sellable)), immature: sum(holdings.map((h) => h.immature)) } };
}

const fmt = (v) => Math.round(Math.abs(v)).toLocaleString('en-US', { useGrouping: true }).replace(/^/, v < 0 ? '-' : '');

/** Rule-based insights and actions (StockPortfolio::advice). Figures are rounded like the PHP metrics. */
export function advice(p) {
    const t = p.totals, pct = (v) => round(v * 100, 1);
    const holdings = p.holdings.map((h) => ({ symbol: h.symbol, category: h.category, cost: round(h.cost), market_value: h.value === null ? null : round(h.value),
        weight_percent: t.value > 0 && h.value !== null ? pct(h.value / t.value) : null, unrealized_percent: h.unrealized_pct === null ? null : pct(h.unrealized_pct),
        price: h.price, break_even_price: round(h.break_even, 2) }));
    const m = { equity: round(t.equity), capital_invested: round(t.capital), gain_vs_capital: round(t.gain), return_percent: pct(t.return_pct), realized_profit: round(t.realized),
        unrealized: round(t.unrealized), unrealized_percent: pct(t.unrealized_pct), cash_in_bo_account: round(t.cash_balance),
        cash_percent_of_equity: t.equity > 0 ? pct(t.cash_balance / t.equity) : 0, dividends_receivable: round(t.dividends_receivable), shares_not_yet_sellable: t.immature,
        holdings_count: holdings.length, holdings_below_cost: holdings.filter((h) => h.unrealized_percent !== null && h.unrealized_percent < 0).length, holdings };
    const ins = [`Total equity is ${fmt(m.equity)} against ${fmt(m.capital_invested)} invested, a ${m.gain_vs_capital < 0 ? 'loss' : 'gain'} of ${fmt(Math.abs(m.gain_vs_capital))} (${Math.abs(m.return_percent)}%).`,
        `Closed trades made ${fmt(m.realized_profit)}; the open positions are at ${fmt(m.unrealized)} (${m.unrealized_percent}%) after sell commission.`];
    const act = [];
    const priced = holdings.filter((h) => h.weight_percent !== null);
    if (priced.length) {
        const top = priced.reduce((a, h) => (a === null || h.weight_percent > a.weight_percent ? h : a), null);
        ins.push(`${top.symbol} is the largest holding at ${top.weight_percent}% of market value.`);
        if (top.weight_percent >= 40) act.push(`${top.symbol} is ${top.weight_percent}% of the portfolio: avoid adding more to it until the other holdings catch up.`);
    }
    const under = holdings.filter((h) => h.unrealized_percent !== null && h.unrealized_percent < 0);
    if (under.length) {
        const worst = under.reduce((a, h) => (a === null || h.unrealized_percent < a.unrealized_percent ? h : a), null);
        ins.push(`${under.length} of ${holdings.length} holdings trade below cost; the deepest is ${worst.symbol} at ${worst.unrealized_percent}% (break-even ${worst.break_even_price}).`);
        act.push(`Review ${worst.symbol}: it needs ${worst.break_even_price} per share just to break even; decide whether to hold or cut it.`);
    }
    ins.push(`Cash in the BO account is ${fmt(m.cash_in_bo_account)} (${m.cash_percent_of_equity}% of equity).`);
    if (m.cash_percent_of_equity >= 40) act.push(`${m.cash_percent_of_equity}% of the account is idle cash: invest it gradually or move part to a deposit.`);
    if (m.dividends_receivable > 0) act.push(`Follow up the ${fmt(m.dividends_receivable)} of dividends still receivable.`);
    if (!act.length) act.push('Fetch DSE prices after market close so these figures stay current.');
    return { metrics: m, template: { insights: ins.slice(0, 5), actions: act.slice(0, 3) } };
}

// ---------- validation, as StockPortfolioController ----------

const isInt = (v) => Number.isInteger(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v);

/** Cleans and checks a trade (not the oversold rule). Returns { trade } or { error }. */
export function cleanTrade(r) {
    const t = { date: r.date, side: r.side, symbol: String(r.symbol ?? '').trim().toUpperCase(), market: r.market ?? 'Public', qty: Number(r.qty), rate: Number(r.rate),
        commission: r.commission === '' || r.commission == null ? null : Number(r.commission), note: r.note ? String(r.note).trim().slice(0, 191) : null, lotId: r.lotId ? String(r.lotId) : null };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t.date ?? '') || ymd(parse(t.date)) !== t.date) return { error: 'Enter a valid date.' };
    if (!['Buy', 'Sell'].includes(t.side)) return { error: 'Choose Buy or Sell.' };
    if (!t.symbol || t.symbol.length > 32) return { error: 'Enter the symbol.' };
    if (!['Public', 'Spot'].includes(t.market)) return { error: 'Choose Public or Spot.' };
    if (!isInt(t.qty) || t.qty < 1) return { error: 'Quantity must be a whole number of 1 or more.' };
    if (!num(t.rate) || t.rate <= 0) return { error: 'Rate must be more than 0.' };
    if (t.commission !== null && (!num(t.commission) || t.commission < 0)) return { error: 'Commission cannot be negative.' };
    if (t.commission === null) t.commission = round(t.qty * t.rate * COMMISSION, 4);
    return { trade: t };
}

/** Error text when `trade` (with its id) added to / replacing the existing trades sells more than held, or names a wrong lot. */
export function checkTrade(existing, trade) {
    if (trade.lotId) {
        const lot = existing.find((x) => String(x.id) === trade.lotId);
        if (trade.side !== 'Sell' || !lot || lot.side !== 'Buy' || lot.symbol !== trade.symbol) return `Pick a buy lot of ${trade.symbol}, and only on a sell.`;
    }
    return oversoldError([...existing.filter((x) => x.id !== trade.id), trade], trade.symbol);
}
/** Same check after a trade is deleted. */
export const checkRemove = (existing, id) => { const t = existing.find((x) => x.id === id); return t ? oversoldError(existing.filter((x) => x.id !== id), t.symbol) : null; };
function oversoldError(trades, symbol) {
    const bad = compute(trades.filter((t) => t.symbol === symbol), {}, [], [], '2000-01-01').oversold[0];
    return bad ? `On ${bad.date} you held only ${bad.held} ${bad.symbol} shares, so ${bad.qty} cannot be sold then. Check the date and quantity.` : null;
}

export function cleanCash(r) {
    const c = { date: r.date, type: r.type, particulars: r.particulars ? String(r.particulars).trim().slice(0, 191) : null, amount: Number(r.amount) };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c.date ?? '') || ymd(parse(c.date)) !== c.date) return { error: 'Enter a valid date.' };
    if (![...CASH_IN, ...CASH_OUT].includes(c.type)) return { error: 'Choose a cash type.' };
    if (!num(c.amount) || c.amount <= 0) return { error: 'Amount must be more than 0.' };
    const isIn = CASH_IN.includes(c.type);
    return { cash: { date: c.date, type: c.type, particulars: c.particulars, cashIn: isIn ? c.amount : 0, cashOut: isIn ? 0 : c.amount } };
}

export function cleanDividend(r) {
    const d = { symbol: String(r.symbol ?? '').trim().toUpperCase(), boAccount: r.boAccount ? String(r.boAccount).slice(0, 191) : null, recordDate: r.recordDate,
        percent: r.percent === '' || r.percent == null ? null : Number(r.percent), qty: r.qty === '' || r.qty == null ? null : Number(r.qty), gross: Number(r.gross), tax: Number(r.tax || 0), receivedDate: r.receivedDate || null };
    const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s ?? '') && ymd(parse(s)) === s;
    if (!d.symbol || d.symbol.length > 32) return { error: 'Enter the symbol.' };
    if (!okDate(d.recordDate)) return { error: 'Enter a valid record date.' };
    if (d.receivedDate && !okDate(d.receivedDate)) return { error: 'Enter a valid received date.' };
    if (!num(d.gross) || d.gross <= 0) return { error: 'Gross must be more than 0.' };
    if (!num(d.tax) || d.tax < 0) return { error: 'Tax cannot be negative.' };
    if (d.percent !== null && (!num(d.percent) || d.percent < 0)) return { error: 'Percent cannot be negative.' };
    if (d.qty !== null && (!isInt(d.qty) || d.qty < 0)) return { error: 'Quantity must be a whole number.' };
    d.net = d.gross - d.tax;
    d.status = d.receivedDate ? 'Received' : 'Receivable';
    return { dividend: d };
}

/**
 * What the single "UNREALIZED ..." ledger entry must say (StockPortfolio::syncUnrealizedLedger):
 * a loss sits in category 34 as an EXPENSE / WIDROWS, a gain in category 26 as INCOME / SAVE.
 */
export function unrealizedEntry(p) {
    const value = round(p.totals.unrealized, 2), gain = value > 0;
    const d = parse(p.today);
    return { categoryId: gain ? LEDGER_GAIN : LEDGER_LOSS, type: gain ? 'INCOME' : 'EXPENSE', rule: gain ? '0' : 'SAVINGS', amount: Math.abs(value), date: p.today, cashType: gain ? 'SAVE' : 'WIDROWS',
        name: `UNREALIZED ${gain ? 'GAIN' : 'LOSS'} UP TO ${String(d.getUTCDate()).padStart(2, '0')}-${MONTHS[d.getUTCMonth()].toUpperCase()}-${d.getUTCFullYear()} (LBSL, AFTER SELL COMMISSION)` };
}
