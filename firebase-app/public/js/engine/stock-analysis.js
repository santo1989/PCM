// Port of the pure parts of app/Services/StockAnalysis.php (patterns, analyze, candleCalls, popupAdvice) + parsers for pasted data.
// Bars: { date, open, high, low, close, volume }, oldest first. No network: price history is pasted by the owner (see parseBars).
import { round } from './timeseries.js';
import { COMMISSION } from './stocks.js';

export const CIRCUIT = 0.10;
const sum = (a) => a.reduce((s, v) => s + v, 0);
const sma = (v, n) => (v.length >= n ? sum(v.slice(-n)) / n : null);
function ema(v, n) {
    const k = 2 / (n + 1); let prev = null;
    return v.map((x) => (prev = prev === null ? x : x * k + prev * (1 - k)));
}
function rsi(c, n = 14) {
    if (c.length <= n) return null;
    let gain = 0, loss = 0;
    for (let i = 1; i <= n; i++) { const d = c[i] - c[i - 1]; if (d > 0) gain += d; else loss -= d; }
    gain /= n; loss /= n;
    for (let i = n + 1; i < c.length; i++) { const d = c[i] - c[i - 1]; gain = (gain * (n - 1) + Math.max(d, 0)) / n; loss = (loss * (n - 1) + Math.max(-d, 0)) / n; }
    return loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
}

/** Candlestick pattern names for bar i. */
export function patterns(bars, i) {
    const b = bars[i], range = b.high - b.low;
    if (range <= 0) return [];
    const body = Math.abs(b.close - b.open), upper = b.high - Math.max(b.open, b.close), lower = Math.min(b.open, b.close) - b.low, p = [];
    const prevDown = i >= 3 && bars[i - 1].close < bars[i - 3].close, prevUp = i >= 3 && bars[i - 1].close > bars[i - 3].close;
    const small = Math.max(body, 0.1 * range);
    if (lower >= 0.6 * range && upper <= small) p.push(prevDown ? 'Hammer (bullish)' : 'Hanging man');
    else if (upper >= 0.6 * range && lower <= small) p.push(prevUp ? 'Shooting star (bearish)' : 'Inverted hammer');
    else if (body <= 0.1 * range) p.push('Doji');
    else if (body <= 0.35 * range && upper >= body * 0.6 && lower >= body * 0.6) p.push('Spinning top');
    else if (body >= 0.9 * range) p.push(b.close > b.open ? 'Bullish marubozu' : 'Bearish marubozu');
    if (i > 0) {
        const a = bars[i - 1];
        if (a.close < a.open && b.close > b.open && b.close >= a.open && b.open <= a.close) p.push('Bullish engulfing');
        if (a.close > a.open && b.close < b.open && b.open >= a.close && b.close <= a.open) p.push('Bearish engulfing');
    }
    return p;
}

/** Signals, levels and a trade plan from daily bars. holding: { qty, avg_cost } for the zero-loss sell price. */
export function analyze(bars, fund = {}, holding = null) {
    const n = bars.length;
    if (n < 20) return { ok: false, reason: 'Fewer than 20 trading days of data' };
    const c = bars.map((b) => b.close), v = bars.map((b) => b.volume), last = bars[n - 1], close = last.close;
    const ma14 = sma(c, 14), ma14Prev = sma(c.slice(0, -1), 14);
    const e12 = ema(c, 12), e26 = ema(c, 26), macd = e12.map((x, i) => x - e26[i]), sig = ema(macd, 9);
    const hist = macd[n - 1] - sig[n - 1], histPrev = macd[n - 2] - sig[n - 2], r = rsi(c);
    const tr = [];
    for (let i = Math.max(1, n - 14); i < n; i++) tr.push(Math.max(bars[i].high - bars[i].low, Math.abs(bars[i].high - c[i - 1]), Math.abs(bars[i].low - c[i - 1])));
    const atr = sum(tr) / tr.length, win = bars.slice(-20);
    const support = Math.min(...win.map((b) => b.low)), resistance = Math.max(...win.map((b) => b.high)), volAvg = sma(v, 20);
    let obvUp = 0;
    for (let i = n - 10; i < n; i++) obvUp += c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0;
    const candles = [];
    for (let i = Math.max(1, n - 15); i < n; i++) candles.push({ ...bars[i], change: c[i - 1] ? bars[i].close / c[i - 1] - 1 : 0, patterns: patterns(bars, i) });
    const recent = candles.slice(-3).flatMap((x) => x.patterns);
    const escalating = c[n - 1] > c[n - 2] && c[n - 2] > c[n - 3] && c[n - 3] > c[n - 4] && v[n - 1] >= volAvg;
    const signals = {
        'MA14 buy': ma14 !== null && close > ma14 && ma14 >= ma14Prev,
        'MACD buy': (hist > 0 && histPrev <= 0) || (hist > 0 && macd[n - 1] > macd[n - 2]),
        'Hammer': ['Hammer (bullish)', 'Bullish engulfing'].some((x) => recent.includes(x)),
        'Spinning top': recent.includes('Spinning top') || recent.includes('Doji'),
        'Escalating': escalating,
    };
    const bearish = ['Shooting star (bearish)', 'Bearish engulfing', 'Bearish marubozu'].some((x) => recent.includes(x));
    const techScore = signals['MA14 buy'] * 2 + signals['MACD buy'] * 2 + signals.Hammer * 2 + signals.Escalating + signals['Spinning top'] * 0.5
        + (r !== null && r < 35 ? 1 : 0) - (r !== null && r > 72 ? 2 : 0) - (bearish ? 2 : 0) + (last.volume > 1.5 * volAvg && close > c[n - 2] ? 1 : 0);

    const pb = fund.nav > 0 ? close / fund.nav : null, pe = fund.pe ?? null, cat = fund.category ?? null, notes = [];
    let fundScore = 0;
    if (cat === 'Z') { fundScore -= 4; notes.push('Z category: weak fundamentals or no dividend – avoid'); }
    else if (cat === 'A') { fundScore += 2; notes.push('A category: pays regular dividends'); }
    if (pe !== null) {
        if (pe > 0 && pe <= 12) { fundScore += 2; notes.push(`Cheap P/E ${round(pe, 1)}`); }
        else if (pe > 0 && pe <= 20) { fundScore += 1; notes.push(`Fair P/E ${round(pe, 1)}`); }
        else { fundScore -= 2; notes.push(pe <= 0 ? 'Loss-making (negative P/E)' : `Expensive P/E ${round(pe, 1)}`); }
    }
    if (pb !== null) {
        if (fund.nav < 0) { fundScore -= 3; notes.push('Negative NAV: liabilities exceed assets'); }
        else if (pb < 1) { fundScore += 1; notes.push(`Trades below book value (P/B ${round(pb, 2)})`); }
        else if (pb > 4) { fundScore -= 1; notes.push(`High P/B ${round(pb, 2)}`); }
    }
    if ((fund.sponsor ?? 0) >= 30) { fundScore += 1; notes.push(`Sponsors hold ${fund.sponsor}%`); }
    else if (fund.sponsor != null && fund.sponsor < 30) { fundScore -= 1; notes.push(`Low sponsor holding ${fund.sponsor}%`); }

    const buyLow = round(Math.max(support, Math.min(close, ma14 ?? close) - 0.5 * atr), 1), buyHigh = round(close, 1);
    const stop = round(Math.min(buyLow - atr, support * 0.98), 1), target = round(Math.min(Math.max(resistance, close * 1.03), close * 1.10), 1);
    const sellHigh = round(Math.min(target * 1.03, close * 1.12), 1), risk = buyHigh - stop, reward = target - buyHigh;
    const lg = (x) => Math.log(Math.max(x, 1.0001)) / Math.log(1 + CIRCUIT);
    const days = Math.min(Math.max(Math.max(Math.ceil(lg(target / close)), Math.ceil(reward / Math.max(atr * 0.5, 0.01))), 3), 30);

    let zero = null;
    if (holding && holding.qty > 0) {
        const be = holding.avg_cost / (1 - COMMISSION), zl = be * 1.01;
        zero = { break_even: be, zero_loss_sell: zl, rise_needed: zl / close - 1, circuit_days: Math.ceil(lg(zl / close)), qty: holding.qty, avg_cost: holding.avg_cost };
    }
    const verdict = cat === 'Z' || (fund.nav ?? 1) < 0 ? 'AVOID' : bearish && techScore < 3 ? 'WAIT – bearish candle'
        : techScore >= 4 && fundScore >= 2 && reward / Math.max(risk, 0.01) >= 1.2 ? 'BUY' : techScore >= 3 && fundScore >= 0 ? 'WATCH – near entry' : 'WAIT';
    return { ok: true, date: last.date, close, change: close / c[n - 2] - 1, ma14, macd: macd[n - 1], signal: sig[n - 1], hist, rsi: r, atr, support, resistance,
        volume: last.volume, vol_avg: volAvg, obv10: obvUp, signals, bearish, candles, tech_score: techScore, fund_score: fundScore, score: techScore + fundScore, notes, pb, pe,
        eps: pe ? close / pe : null, fund,
        plan: { buy_low: buyLow, buy_high: buyHigh, stop, target, sell_high: sellHigh, rr: reward / Math.max(risk, 0.01), days, upper_limit: round(close * (1 + CIRCUIT), 1), lower_limit: round(close * (1 - CIRCUIT), 1) },
        zero, verdict };
}

/** Buy / Sell / Hold for each of the last `count` candles, using only the prices known that day. */
export function candleCalls(bars, fund = {}, count = 15) {
    const unknown = !fund.category, weak = fund.category === 'Z' || (fund.nav ?? 1) < 0, out = {};
    for (let i = Math.max(0, bars.length - count); i < bars.length; i++) {
        const a = analyze(bars.slice(0, i + 1));
        if (!a.ok) continue;
        const up = Object.entries({ 'price above MA14': a.signals['MA14 buy'], 'MACD rising': a.signals['MACD buy'], 'bullish candle': a.signals.Hammer, 'three rising days': a.signals.Escalating }).filter(([, on]) => on).map(([k]) => k);
        const why = up.length ? up.join(', ') : 'no buy signal';
        out[bars[i].date] = a.rsi !== null && a.rsi > 72 ? { call: 'Sell', meaning: `Overbought (RSI ${Math.round(a.rsi)}): a pullback is likely, so take profit if you hold.` }
            : a.bearish && a.tech_score < 3 ? { call: 'Sell', meaning: 'Bearish candle with a weak trend: sellers are in control, so reduce or exit.' }
            : a.close < a.ma14 && a.hist < 0 && a.tech_score <= 0 ? { call: 'Sell', meaning: 'Below MA14 with falling momentum: the downtrend continues, so do not add.' }
            : a.tech_score >= 4 && !a.bearish && unknown ? { call: 'Hold', meaning: `Chart looks good (${why}), but company data is missing: do not buy until it loads.` }
            : a.tech_score >= 4 && !a.bearish && weak ? { call: 'Hold', meaning: `Chart looks good (${why}), but the company is weak: do not buy.` }
            : a.tech_score >= 4 && !a.bearish ? { call: 'Buy', meaning: `Momentum is strong (${why}): a possible entry inside the buy range.` }
            : { call: 'Hold', meaning: `No clear edge (${why}): keep what you hold and wait.` };
    }
    return out;
}

/** Today's signal and the "Do" instruction for one share (StockAnalysis::popupAdvice). */
export function popupAdvice(sym, a, calls) {
    const n = (v) => Number(v).toFixed(1), p = a.plan, latest = calls[a.date] ?? null;
    const buyOk = latest?.call === 'Buy' && a.verdict === 'BUY';
    const metrics = { close: a.close, rsi: round(a.rsi ?? 0, 1), ma14: round(a.ma14, 2), support: a.support, resistance: a.resistance, target: p.target, stop: p.stop, signal: latest?.call ?? 'Hold', verdict: a.verdict, buying_allowed_today: buyOk };
    const template = { insights: [`${sym}: today's signal is ${latest?.call ?? 'Hold'}. ${latest?.meaning ?? ''}`],
        actions: [buyOk ? `Buy only inside ${n(p.buy_low)} – ${n(p.buy_high)}, with a stop loss at ${n(p.stop)}.`
            : `${latest?.call === 'Buy' ? 'The chart looks good, but the full check is not a BUY yet, so do not buy today.' : 'Do not buy today.'} If you already hold it, watch the stop loss at ${n(p.stop)}.`], fixed_actions: true };
    return { buy_ok: buyOk, metrics, template };
}

/** Pasted "date,open,high,low,close,volume" lines (header, tabs or semicolons allowed) -> sorted bars. Returns { bars, bad }. */
export function parseBars(text) {
    const bars = [], bad = [];
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const s = line.trim();
        if (!s || /^date/i.test(s)) continue;
        const f = s.split(/[,;\t]/).map((x) => x.trim().replace(/,/g, ''));
        const [date, open, high, low, close, volume] = [f[0], ...f.slice(1, 6).map(Number)];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || [open, high, low, close, volume].some((x) => !Number.isFinite(x)) || high <= 0 || low <= 0 || low > high || volume < 0) { bad.push(s); continue; }
        if (volume > 0) bars.push({ date, open, high, low, close, volume });
    }
    const by = new Map(bars.map((b) => [b.date, b]));
    return { bars: [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1)), bad };
}

/** Pasted "SYMBOL price" lines (also "SYMBOL, price" / "SYMBOL=price") -> { prices: {SYM: n}, bad: [line] }. */
export function parsePrices(text) {
    const prices = {}, bad = [];
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const s = line.trim();
        if (!s) continue;
        const m = s.match(/^([A-Za-z0-9][A-Za-z0-9._&()-]{0,31})[\s,;:=\t]+([\d,]*\.?\d+)$/), v = m ? Number(m[2].replace(/,/g, '')) : NaN;
        if (!m || !(v > 0)) bad.push(s); else prices[m[1].toUpperCase()] = v;
    }
    return { prices, bad };
}
