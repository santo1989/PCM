import { analyze } from '../engine/stock-analysis.js';
// Pure helpers for the stock pages (number formats of stocks/index.blade.php, form -> data rows, per-symbol history in localStorage).
export const LOT_TARGETS = [0.01, 0.03, 0.05, 0.08, 0.10];
export const tkf = (v, d = 2) => (v === null || v === undefined || Number.isNaN(v) ? '–' : Number(v).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
export const pctf = (v, d = 2) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(d)}%`);
export const tone = (v) => (v === null || v === undefined || Math.abs(v) < 0.005 ? '' : v < 0 ? 'text-danger' : 'text-success');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dmy = (s) => (s ? `${s.slice(8, 10)} ${MON[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : '');
export const dm = (s) => (s ? `${s.slice(8, 10)} ${MON[+s.slice(5, 7) - 1]}` : '');
export const sellable = (l) => l.matured && l.pl > 0;

/** Latest price date among held symbols. */
export const pricedOn = (p, symbols) => { const held = new Set(p.holdings.map((h) => h.symbol)); return Object.values(symbols).filter((s) => held.has(s.symbol ?? s.id) && s.priceDate).map((s) => s.priceDate).sort().at(-1) ?? null; };

/** Price modal rows: held first, then the rest, by symbol. */
export const priceRows = (symbols, holdings) => { const held = new Set(holdings.map((h) => h.symbol)); return Object.values(symbols).sort((a, b) => (held.has(b.symbol) - held.has(a.symbol)) || (a.symbol < b.symbol ? -1 : 1)).map((s) => ({ ...s, held: held.has(s.symbol) })); };

/** Saved price-history text per symbol: kept only in this browser (no Firestore rule exists for it). */
const hkey = (s) => `pcm-stock-history:${s}`;
export const loadHistory = (sym, ls = globalThis.localStorage) => { try { return ls?.getItem(hkey(sym)) ?? ''; } catch { return ''; } };
export const saveHistory = (sym, text, ls = globalThis.localStorage) => { try { if (text.trim()) ls.setItem(hkey(sym), text); else ls.removeItem(hkey(sym)); return true; } catch { return false; } };
export const historySymbols = (ls = globalThis.localStorage) => { try { return Object.keys(ls).filter((k) => k.startsWith('pcm-stock-history:')).map((k) => k.slice(18)); } catch { return []; } };

export const WATCH_KEY = 'pcm-stock-watchlist';
export const DEFAULT_WATCH = 'BSRMSTEEL,BRACBANK,CITYBANK,UTTARABANK,SQURPHARMA';
/** StockAnalysis::watchlist: valid trading codes only, at most 25. */
export const watchlist = (s) => [...new Set(String(s ?? DEFAULT_WATCH).toUpperCase().split(',').map((x) => x.trim()).filter((x) => /^[A-Z0-9\-()&]{2,20}$/.test(x)))].slice(0, 25);

/** One share's analysis from its pasted history, the symbol row and the portfolio holding. */
export function rowFor(sym, bars, symbolRow, holding) {
    const fund = symbolRow?.category ? { category: symbolRow.category } : {};
    const hold = holding ? { qty: holding.qty, avg_cost: holding.avg_cost } : null;
    return { sym, bars, fund, held: !!holding, a: analyze(bars, fund, hold) };
}

