// DSE stock portfolio data: users/{uid}/stockSymbols/{SYMBOL}, stockTrades/{id}, stockCash/{id}, stockDividends/{id}.
//   stockSymbols   { symbol, company|null, category: A|B|G|N|Z, price|null, prevClose|null, priceDate|null }
//   stockTrades    { date, side: Buy|Sell, symbol, market: Public|Spot, qty, rate, commission, note|null, lotId|null }   (lotId = id of a Buy trade)
//   stockCash      { date, type: Deposit|Withdraw|Fee|Dividend|Other, particulars|null, cashIn, cashOut }
//   stockDividends { symbol, boAccount|null, recordDate, percent|null, qty|null, gross, tax, net, receivedDate|null, status: Received|Receivable }
// Reads: portfolio() reads the four collections once per session (small), then serves them from memory until a write.
import { all, forget, ref, batch, tx, newId, writeEntry, entriesChanged, getDocs, query, where, limit, col, rows } from './store.js';
import * as E from '../engine/stocks.js';
import * as M from '../model.js';

export { advice, SETTLEMENT_DAYS, COMMISSION } from '../engine/stocks.js';
const SYMBOL = /^[A-Z0-9][A-Z0-9._&()-]{0,31}$/;
const fail = (m) => { throw new Error(m); };

/** { trades, symbols, cash, dividends } raw rows (one read per document, once per session). */
export async function load() {
    const [trades, syms, cash, dividends] = await Promise.all([all('stockTrades'), all('stockSymbols'), all('stockCash'), all('stockDividends')]);
    return { trades, symbols: Object.fromEntries(syms.map((s) => [s.symbol ?? s.id, s])), cash, dividends };
}

/** Every portfolio figure (engine/stocks.js compute) for `today`. */
export async function portfolio(today = M.today(), target = 0.03) {
    const d = await load();
    return E.compute(d.trades, d.symbols, d.cash, d.dividends, today, target);
}

export async function saveSymbol(s) {
    const symbol = String(s.symbol ?? '').trim().toUpperCase();
    if (!SYMBOL.test(symbol)) fail('Enter a valid symbol.');
    if (!(s.category in E.SETTLEMENT_DAYS)) fail('Choose a category (A, B, G, N or Z).');
    const b = batch();
    b.set(ref('stockSymbols', symbol), { symbol, company: s.company ? String(s.company).slice(0, 191) : null, category: s.category, price: s.price ?? null, prevClose: s.prevClose ?? null, priceDate: s.priceDate ?? null }, { merge: true });
    await b.commit();
    forget('stockSymbols');
}

/**
 * Add or change a trade. r: { id?, date, side, symbol, market, qty, rate, commission?, note?, lotId?, company?, category? }.
 * Refused when a sell would exceed the shares held on its date (checked with the trade in date order), or a lot is wrong.
 * company/category only matter for a new symbol. Returns the trade id.
 */
export async function saveTrade(r) {
    const c = E.cleanTrade(r);
    if (c.error) fail(c.error);
    if (!SYMBOL.test(c.trade.symbol)) fail('Enter a valid symbol.');
    const d = await load();
    const id = r.id ?? `t${Date.now()}`;
    const bad = E.checkTrade(d.trades, { ...c.trade, id });
    if (bad) fail(bad);
    const b = batch();
    if (!d.symbols[c.trade.symbol]) {
        const category = r.category ?? 'A';
        if (!(category in E.SETTLEMENT_DAYS)) fail('Choose a category (A, B, G, N or Z).');
        b.set(ref('stockSymbols', c.trade.symbol), { symbol: c.trade.symbol, company: r.company ? String(r.company).slice(0, 191) : null, category, price: null, prevClose: null, priceDate: null });
    }
    b.set(ref('stockTrades', id), c.trade);
    await b.commit();
    forget('stockTrades', 'stockSymbols');
    return id;
}

export async function removeTrade(id) {
    const d = await load();
    const bad = E.checkRemove(d.trades, id);
    if (bad) fail(bad);
    if (d.trades.some((t) => t.lotId === id)) fail('A sell is tied to this lot. Change that sell first.');
    const b = batch();
    b.delete(ref('stockTrades', id));
    await b.commit();
    forget('stockTrades');
}

/** r: { date, type, amount, particulars? } -> cashIn/cashOut by type. */
export async function saveCash(r, id = newId('stockCash')) {
    const c = E.cleanCash(r);
    if (c.error) fail(c.error);
    const b = batch();
    b.set(ref('stockCash', id), c.cash);
    await b.commit();
    forget('stockCash');
    return id;
}
export async function removeCash(id) { const b = batch(); b.delete(ref('stockCash', id)); await b.commit(); forget('stockCash'); }

/** A dividend; when it has a received date, its net amount is also booked as BO-account cash in the same transaction. */
export async function saveDividend(r) {
    const c = E.cleanDividend(r);
    if (c.error) fail(c.error);
    const id = r.id ?? newId('stockDividends'), d = c.dividend;
    await tx(async (t) => {
        t.set(ref('stockDividends', id), d);
        if (d.status === 'Received') t.set(ref('stockCash', `div-${id}`), { date: d.receivedDate, type: 'Dividend', particulars: `Cash dividend – ${d.symbol}`, cashIn: d.net, cashOut: 0 });
        else t.delete(ref('stockCash', `div-${id}`));
    });
    forget('stockDividends', 'stockCash');
    return id;
}
/** Mark a receivable dividend received on `date`. */
export async function receiveDividend(id, date) {
    const cur = (await all('stockDividends')).find((x) => x.id === id);
    if (!cur) fail('Dividend not found.');
    const { id: _, ...rest } = cur;
    return saveDividend({ ...rest, id, receivedDate: date });
}
export async function removeDividend(id) {
    await tx(async (t) => { t.delete(ref('stockDividends', id)); t.delete(ref('stockCash', `div-${id}`)); });
    forget('stockDividends', 'stockCash');
}

/**
 * prices: { SYMBOL: price }. The price replaced becomes yesterday's close when it is from an earlier day (StockPortfolioController::updatePrices).
 * Then the "UNREALIZED ..." ledger entry follows the new unrealized figure. Returns how many prices changed.
 */
export async function updatePrices(prices, today = M.today()) {
    const { symbols } = await load(), b = batch();
    let changed = 0;
    for (const [sym, v] of Object.entries(prices)) {
        const s = symbols[sym], price = v === '' || v == null ? null : Number(v);
        if (!s || price === null) continue;
        if (!(price > 0)) fail(`${sym}: price must be more than 0.`);
        if (price === s.price) continue;
        b.update(ref('stockSymbols', sym), { price, priceDate: today, ...(s.priceDate && s.priceDate < today ? { prevClose: s.price } : {}) });
        changed++;
    }
    if (changed) { await b.commit(); forget('stockSymbols'); await syncUnrealized(today); }
    return changed;
}

/**
 * Keep the single "UNREALIZED ..." entry equal to today's unrealized P/L (StockPortfolio::syncUnrealizedLedger).
 * Returns the entry id, or null when no such entry exists (nothing is created). Reads up to 40 entries of categories 26/34.
 */
export async function syncUnrealized(today = M.today()) {
    const found = [];
    for (const cat of [E.LEDGER_GAIN, E.LEDGER_LOSS]) found.push(...rows(await getDocs(query(col('entries'), where('categoryId', '==', cat), limit(20)))));
    const row = found.find((e) => String(e.name).startsWith('UNREALIZED '));
    if (!row) return null;
    const u = E.unrealizedEntry(await portfolio(today));
    const { id, ...before } = row;
    const after = { ...before, categoryId: u.categoryId, type: u.type, rule: u.rule, amount: u.amount, date: u.date, name: u.name, cashType: before.account ? u.cashType : null };
    await tx(async (t) => { writeEntry(t, id, before, after); });
    entriesChanged();
    return id;
}
