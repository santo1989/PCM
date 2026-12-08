// Port of `php artisan analytics:run`: Engine.php (back-tested forecasts, decomposition, unusual months, change-points, unusual
// transactions), CashFlow.php (regular payments, hand-cash and savings Monte Carlo, Eid sinking funds), ReportMetrics.php (the numbers
// and rule-based text for the five explanations) and LedgerSeries::accounts. Pure JS; the page calls run() on demand and keeps the result
// for the session (the "Recompute" button just drops it). Random parts use PHP's own mt_rand (MT19937, seed 42), so reruns match the PHP.
import * as M from '../model.js';
import { median, mad, quantile, round } from './timeseries.js';
import { monthFlags, monthsBetween, shiftYm } from './reports.js';
import { nf, addDays, daysBetween } from './analysis.js';

const sum = (a) => a.reduce((s, v) => s + v, 0);
export const H = 3, MIN_TRAIN = 24, MIN_FOLDS = 6, MAX_FOLDS = 12, SEED = 42, PATHS = 5000;
// LedgerSeries::LIQUID_ACCOUNTS (no MOBILE_NAGAD, unlike budget.js)
export const LIQUID = ['PETI', 'CASH', 'CITY_BANK', 'CITY_BANK_ISLAMIC', 'MOBILE_BKASH', 'MOBILE_ROCKET', 'SONALI_BANK_GULSHAN', 'SONALI_BANK_TONGI', 'DBBL', 'PBL'];

// ---------- PHP mt_rand ----------
export class Mt {
    constructor(seed) {
        this.s = new Uint32Array(624); this.s[0] = seed >>> 0;
        for (let i = 1; i < 624; i++) this.s[i] = (Math.imul(1812433253, this.s[i - 1] ^ (this.s[i - 1] >>> 30)) + i) >>> 0;
        this.i = 624;
    }
    u32() {
        const s = this.s;
        if (this.i >= 624) {
            for (let k = 0; k < 624; k++) {
                const y = (s[k] & 0x80000000) | (s[(k + 1) % 624] & 0x7fffffff);
                s[k] = (s[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)) >>> 0;
            }
            this.i = 0;
        }
        let y = s[this.i++];
        y ^= y >>> 11; y ^= (y << 7) & 0x9d2c5680; y ^= (y << 15) & 0xefc60000; y ^= y >>> 18;
        return y >>> 0;
    }
    /** mt_rand() */ rand() { return this.u32() >>> 1; }
    /** mt_rand(min, max) */
    range(min, max) {
        let umax = max - min, r = this.u32();
        if (umax === 0xffffffff) return min + r;
        umax++;
        if ((umax & (umax - 1)) === 0) return min + (r & (umax - 1));
        if (r > 0xffffffff - (0xffffffff % umax) - 1) while (r > 0xffffffff - (0xffffffff % umax) - 1) r = this.u32();
        return min + (r % umax);
    }
}

// ---------- candidate models ----------
const seasonalNaive = (y, h) => { const n = y.length; return n < 12 ? null : Array.from({ length: h }, (_, k) => y[n - 12 + (k % 12)]); };
function sesFit(y) {
    let best = null;
    for (const a of [0.05, 0.1, 0.2, 0.3, 0.5, 0.7, 0.9]) {
        let level = y[0], sse = 0;
        for (let t = 1; t < y.length; t++) { sse += (y[t] - level) ** 2; level = a * y[t] + (1 - a) * level; }
        if (best === null || sse < best[0]) best = [sse, a, level];
    }
    return [best[1], best[2]];
}
const ses = (y, h) => (y.length < 3 ? null : Array(h).fill(sesFit(y)[1]));
function holtDamped(y, h) {
    if (y.length < 6) return null;
    let best = null;
    for (const a of [0.1, 0.2, 0.4, 0.6]) for (const b of [0.05, 0.15]) for (const phi of [0.8, 0.9, 0.98]) {
        let level = y[0], trend = y[1] - y[0], sse = 0;
        for (let t = 1; t < y.length; t++) {
            const f = level + phi * trend; sse += (y[t] - f) ** 2;
            const nw = a * y[t] + (1 - a) * f; trend = b * (nw - level) + (1 - b) * phi * trend; level = nw;
        }
        if (best === null || sse < best[0]) best = [sse, level, trend, phi];
    }
    const [, level, trend, phi] = best, out = [];
    for (let k = 1, damp = 0; k <= h; k++) { damp += phi ** k; out.push(level + damp * trend); }
    return out;
}
function holtWinters(y, h, m = 12) {
    const n = y.length;
    if (n < 2 * m) return null;
    let best = null;
    for (const a of [0.1, 0.3, 0.5]) for (const b of [0.01, 0.05]) for (const g of [0.1, 0.3]) {
        let level = sum(y.slice(0, m)) / m, trend = (sum(y.slice(m, 2 * m)) / m - level) / m;
        const season = Array.from({ length: m }, (_, i) => y[i] - level);
        let sse = 0;
        for (let t = m; t < n; t++) {
            const s = season[t % m];
            sse += (y[t] - (level + trend + s)) ** 2;
            const nw = a * (y[t] - s) + (1 - a) * (level + trend);
            trend = b * (nw - level) + (1 - b) * trend; season[t % m] = g * (y[t] - nw) + (1 - g) * s; level = nw;
        }
        if (best === null || sse < best[0]) best = [sse, level, trend, season];
    }
    const [, level, trend, season] = best;
    return Array.from({ length: h }, (_, i) => level + (i + 1) * trend + season[(n + i) % m]);
}
function olsSlope(y) {
    const n = y.length, tm = (n - 1) / 2, ym = sum(y) / n;
    let num = 0, den = 0;
    y.forEach((v, t) => { num += (t - tm) * (v - ym); den += (t - tm) ** 2; });
    return den > 0 ? num / den : 0;
}
function theta(y, h) {
    const n = y.length;
    if (n < 6) return null;
    const [a, level] = sesFit(y), slope = olsSlope(y);
    return Array.from({ length: h }, (_, i) => level + slope / 2 * (i + 1 / a - (1 - a) ** n / a));
}
function leastSquares(A, y, ridge) {
    const p = A[0].length, Mx = Array.from({ length: p }, () => Array(p + 1).fill(0));
    A.forEach((row, r) => { for (let i = 0; i < p; i++) { for (let j = 0; j < p; j++) Mx[i][j] += row[i] * row[j]; Mx[i][p] += row[i] * y[r]; } });
    for (let i = 0; i < p; i++) Mx[i][i] += ridge * Math.max(1, Mx[i][i]);
    for (let c = 0; c < p; c++) {
        let piv = c;
        for (let r = c + 1; r < p; r++) if (Math.abs(Mx[r][c]) > Math.abs(Mx[piv][c])) piv = r;
        [Mx[c], Mx[piv]] = [Mx[piv], Mx[c]];
        for (let r = 0; r < p; r++) if (r !== c && Mx[c][c] !== 0) { const f = Mx[r][c] / Mx[c][c]; for (let k = c; k <= p; k++) Mx[r][k] -= f * Mx[c][k]; }
    }
    return Array.from({ length: p }, (_, i) => (Mx[i][i] !== 0 ? Mx[i][p] / Mx[i][i] : 0));
}
function linearEvents(y, h, X, Xf) {
    const n = y.length;
    if (n < 12) return null;
    const row = (t, x) => [1, t, ...x.map(Number)], coef = leastSquares(y.map((_, t) => row(t, X[t])), y, 1e-6);
    return Array.from({ length: h }, (_, k) => sum(row(n + k, Xf[k]).map((v, i) => v * coef[i])));
}
function croston(y, h, corr, a = 0.1) {
    let size = null, interval = null, gap = 1;
    for (const v of y) { if (v > 0) { size = size === null ? v : a * v + (1 - a) * size; interval = interval === null ? gap : a * gap + (1 - a) * interval; gap = 1; } else gap++; }
    return size === null ? null : Array(h).fill(corr * size / interval);
}
function tsb(y, h, ad = 0.2, ap = 0.2) {
    const first = y.find((v) => v > 0);
    if (first === undefined) return null;
    let p = y.filter((v) => v > 0).length / y.length, z = first;
    for (const v of y) { p += ad * ((v > 0 ? 1 : 0) - p); if (v > 0) z += ap * (v - z); }
    return Array(h).fill(p * z);
}
function adida(y, h) {
    const nz = y.filter((v) => v > 0).length;
    if (!nz) return null;
    const size = Math.max(1, Math.round(y.length / nz)), rest = y.slice(y.length % size), buckets = [];
    for (let i = 0; i < rest.length; i += size) buckets.push(sum(rest.slice(i, i + size)));
    if (buckets.length < 3) return null;
    return Array(h).fill(sesFit(buckets)[1] / size);
}
export function candidates(intermittent) {
    const c = { 'Seasonal Naive': (y, h) => seasonalNaive(y, h) };
    if (intermittent) return { ...c, Croston: (y, h) => croston(y, h, 1.0), SBA: (y, h) => croston(y, h, 0.95), TSB: (y, h) => tsb(y, h), ADIDA: (y, h) => adida(y, h) };
    return { ...c, 'ETS(A,N,N)': ses, 'ETS(A,Ad,N)': holtDamped, 'ETS(A,A,A)': (y, h) => holtWinters(y, h), Theta: theta, 'Linear + Eid': linearEvents };
}

// ---------- back-test and selection ----------
/** numpy method="higher" */
export function quantileHigher(x, q) { const s = [...x].sort((a, b) => a - b); return s[Math.ceil(q * (s.length - 1))]; }
export function maseScale(y) {
    for (const lag of [12, 1]) if (y.length > lag) { const d = []; for (let i = lag; i < y.length; i++) d.push(Math.abs(y[i] - y[i - lag])); const s = sum(d) / d.length; if (s > 0) return s; }
    return 0;
}
export function score(actual, scales, pred) {
    const abs = [], mases = [], sm = [];
    let sq = 0;
    actual.forEach((a, i) => {
        abs[i] = [];
        a.forEach((v, h) => { const e = v - pred[i][h]; abs[i][h] = Math.abs(e); sq += e * e; const dd = Math.abs(v) + Math.abs(pred[i][h]); sm.push(dd === 0 ? 0 : 200 * Math.abs(e) / dd); });
        if (scales[i] > 0) mases.push(sum(abs[i]) / abs[i].length / scales[i]);
    });
    const cov = {};
    for (const level of [80, 95]) {
        const hits = [];
        for (let i = 5; i < actual.length; i++) abs[i].forEach((e, h) => hits.push(e <= quantileHigher(abs.slice(0, i).map((r) => r[h]), level / 100) ? 1 : 0));
        cov[level] = hits.length ? sum(hits) / hits.length : null;
    }
    return { mase: mases.length ? sum(mases) / mases.length : null, smape: sum(sm) / sm.length, rmse: Math.sqrt(sq / sm.length), cover80: cov[80], cover95: cov[95] };
}
const ranked = (metrics) => Object.entries(metrics).filter(([, m]) => m.mase !== null).sort((a, b) => a[1].mase - b[1].mase).map((x) => x[0]);
const medianOf = (list) => list[0].map((row, i) => row.map((_, h) => median(list.map((m) => m[i][h]))));

export function decompose(y) {
    const n = y.length, trend = Array(n).fill(null);
    for (let i = 6; i < n - 6; i++) trend[i] = (0.5 * y[i - 6] + sum(y.slice(i - 5, i + 6)) + 0.5 * y[i + 6]) / 12;
    for (let i = 0; i < 6; i++) { trend[i] = trend[6]; trend[n - 1 - i] = trend[n - 7]; }
    const by = Array.from({ length: 12 }, () => []);
    y.forEach((v, i) => by[i % 12].push(v - trend[i]));
    const effect = by.map((d) => (d.length ? sum(d) / d.length : 0)), centre = sum(effect) / 12;
    const seasonal = y.map((_, i) => effect[i % 12] - centre);
    return { trend, seasonal, remainder: y.map((v, i) => v - trend[i] - seasonal[i]) };
}
export function monthAnomalies(y, limit = 3.5) {
    const floor = 0.1 * median(y.filter((v) => v > 0)), out = [];
    for (let i = 12; i < y.length; i++) {
        const w = y.slice(i - 12, i), med = median(w), scale = Math.max(mad(w), floor);
        const expected = Math.abs(y[i] - med) <= Math.abs(y[i] - y[i - 12]) ? med : y[i - 12], z = scale > 0 ? (y[i] - expected) / scale : 0;
        if (Math.abs(z) > limit) out.push({ idx: i, value: y[i], expected, z });
    }
    return out;
}
export function changepoints(y, minSize = 3) {
    const n = y.length, mean = sum(y) / n, sd = Math.sqrt(sum(y.map((v) => (v - mean) ** 2)) / n) || 1, s1 = [0], s2 = [0];
    y.forEach((v, i) => { const z = (v - mean) / sd; s1.push(s1[i] + z); s2.push(s2[i] + z * z); });
    const cost = (a, b) => s2[b] - s2[a] - (s1[b] - s1[a]) ** 2 / (b - a), pen = 2 * Math.log(n), F = new Map([[0, -pen]]), prev = {};
    for (let t = minSize; t <= n; t++) {
        let best = Infinity;
        for (const [s, fs] of F) if (s <= t - minSize && fs < Infinity) { const c = fs + cost(s, t) + pen; if (c < best) { best = c; prev[t] = s; } }
        F.set(t, best);
    }
    const bk = [];
    for (let t = n; t > 0; t = prev[t]) bk.push(t);
    bk.reverse();
    const out = [], seg = (a, c) => sum(y.slice(a, c)) / (c - a);
    let start = 0;
    bk.slice(0, -1).forEach((b, i) => { out.push({ idx: b, before: seg(start, b), after: seg(b, bk[i + 1]) }); start = b; });
    return out;
}

export function runSeries(name, yIn, XIn, Xf, wantCP) {
    let first = 0;
    while (first < yIn.length && yIn[first] <= 0) first++;
    const y = yIn.slice(first), X = XIn.slice(first), n = y.length;
    const res = { name, offset: first, n, models: [], chosen: null, note: null, forecast: [], decomposition: null, anomalies: [], changepoints: [], intermittent: false };
    const nz = y.filter((v) => v > 0).length;
    res.intermittent = nz > 0 && n / nz > 1.32;
    if (nz === 0 || sum(y.slice(-12)) === 0) { res.note = 'no spend in the last 12 months'; return res; }
    const folds = Math.min(MAX_FOLDS, n - H - MIN_TRAIN + 1);
    if (folds < MIN_FOLDS) { res.note = `not enough history to forecast (${n} months; needs ${MIN_TRAIN + H + MIN_FOLDS - 1})`; res.average = sum(y.slice(-12)) / Math.min(12, n); return res; }
    const fns = candidates(res.intermittent), origins = Array.from({ length: folds }, (_, i) => n - H - folds + 1 + i);
    const actual = origins.map((t) => y.slice(t, t + H)), scales = origins.map((t) => maseScale(y.slice(0, t))), preds = {};
    for (const [k, f] of Object.entries(fns)) {
        const rows = [];
        let ok = true;
        for (const t of origins) {
            const p = f(y.slice(0, t), H, X.slice(0, t), X.slice(t, t + H));
            if (p === null || p.length !== H || p.some((v) => !Number.isFinite(v))) { ok = false; break; }
            rows.push(p.map((v) => Math.max(0, v)));
        }
        if (ok) preds[k] = rows;
    }
    const metrics = {};
    for (const [k, p] of Object.entries(preds)) metrics[k] = score(actual, scales, p);
    const top = ranked(metrics).slice(0, 3);
    if (top.length >= 2) { preds.Ensemble = medianOf(top.map((k) => preds[k])); metrics.Ensemble = score(actual, scales, preds.Ensemble); }
    let chosen = ranked(metrics)[0] ?? 'Seasonal Naive';
    if ((metrics[chosen]?.mase ?? Infinity) >= 1) { res.note = `no model beat seasonal naive (best MASE ${(metrics[chosen]?.mase ?? 0).toFixed(2)}), so seasonal naive is used`; chosen = 'Seasonal Naive'; }
    res.chosen = chosen;
    for (const [k, m] of Object.entries(metrics)) res.models.push({ model: k, ...m, chosen: k === chosen });
    const point = chosen === 'Ensemble' ? medianOf(top.map((k) => [fns[k](y, H, X, Xf)]))[0] : fns[chosen](y, H, X, Xf);
    for (let hh = 0; hh < H; hh++) {
        const err = actual.map((a, i) => Math.abs(a[hh] - preds[chosen][i][hh])), q80 = quantileHigher(err, 0.8), q95 = quantileHigher(err, 0.95), mean = Math.max(0, point[hh]);
        res.forecast.push({ h: hh + 1, mean, lo80: Math.max(mean - q80, 0), hi80: mean + q80, lo95: Math.max(mean - q95, 0), hi95: mean + q95 });
    }
    if (!res.intermittent && n >= 24) { res.decomposition = decompose(y); res.anomalies = monthAnomalies(y); }
    if (wantCP) res.changepoints = changepoints(y);
    return res;
}

// ---------- unusual transactions ----------
export function isolationForest(X, trees = 200, sampleIn = 256) {
    const rng = new Mt(SEED), n = X.length, sample = Math.min(sampleIn, n), depthLimit = Math.ceil(Math.log2(sample));
    const c = (m) => (m > 2 ? 2 * (Math.log(m - 1) + 0.5772156649) - 2 * (m - 1) / m : m === 2 ? 1 : 0);
    const build = (idx, depth) => {
        if (depth >= depthLimit || idx.length <= 1) return { size: idx.length };
        const f = rng.range(0, X[idx[0]].length - 1), vals = idx.map((i) => X[i][f]), lo = Math.min(...vals), hi = Math.max(...vals);
        if (lo === hi) return { size: idx.length };
        const split = lo + rng.rand() / 2147483647 * (hi - lo);
        return { f, split, l: build(idx.filter((i) => X[i][f] < split), depth + 1), r: build(idx.filter((i) => X[i][f] >= split), depth + 1) };
    };
    const forest = [], all = Array.from({ length: n }, (_, i) => i);
    for (let t = 0; t < trees; t++) {
        const pick = [...all];
        for (let i = 0; i < sample; i++) { const j = rng.range(i, n - 1); [pick[i], pick[j]] = [pick[j], pick[i]]; }
        forest.push(build(pick.slice(0, sample), 0));
    }
    return X.map((x) => {
        let total = 0;
        for (let node of forest) { let depth = 0; while (node.f !== undefined) { node = x[node.f] < node.split ? node.l : node.r; depth++; } total += depth + c(node.size); }
        return 2 ** (-(total / trees) / c(sample));
    });
}
/** rows: [{ id, cat, date, amount }] -> [{ id, z, score, reason }] */
export function transactionAnomalies(rows) {
    if (rows.length < 50) return [];
    const amt = rows.map((r) => Math.max(Number(r.amount), 1)), logs = amt.map(Math.log), byCat = {};
    rows.forEach((r, i) => (byCat[r.cat] ??= []).push(i));
    const z = Array(rows.length).fill(0), med = {};
    for (const [cat, idx] of Object.entries(byCat)) {
        med[cat] = median(idx.map((i) => amt[i]));
        if (idx.length >= 5) { const l = idx.map((i) => logs[i]), m = median(l), s = mad(l); for (const i of idx) z[i] = s > 0 ? (logs[i] - m) / s : 0; }
    }
    const feats = rows.map((r, i) => { const dt = M.parse(r.date); return [z[i], logs[i], dt.getUTCDay() === 0 ? 7 : dt.getUTCDay(), dt.getUTCDate()]; });
    const sc = isolationForest(feats), cut = quantile(sc, 0.99), out = [];
    rows.forEach((r, i) => {
        const flagged = sc[i] >= cut;
        if (z[i] > 5 || (z[i] > 3 && flagged)) out.push({ id: r.id, z: z[i], score: sc[i], reason: `${(amt[i] / med[r.cat]).toFixed(1)}x the usual amount for this category (median ${nf(med[r.cat])})${flagged ? '; also unusual in day, weekday and size together' : ''}` });
    });
    return out;
}

// ---------- CashFlow ----------
const MONTH_WORDS = 'JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER|JAN|FEB|MAR|APR|JUN|JUL|AUG|SEPT|SEP|OCT|NOV|DEC';
export function nameKey(name) {
    let s = String(name ?? '').toUpperCase();
    s = s.replace(/\b\d+(ST|ND|RD|TH)\b/g, ' ').replace(new RegExp(`\\b(${MONTH_WORDS})\\b`, 'g'), ' ').replace(/(?<!\d)\d{1,5}(?!\d)/g, ' ').replace(/[^A-Z0-9 ]/g, ' ');
    return s.replace(/\s+/g, ' ').trim();
}
const cv = (x) => { const m = sum(x) / x.length; return m > 0 ? Math.sqrt(sum(x.map((v) => (v - m) ** 2)) / x.length) / m : Infinity; };
const CADENCES = { monthly: [25, 35], quarterly: [80, 100], yearly: [350, 380] };
/** rows [{ src, group, name, date, amount }] -> regular payments (CashFlow::recurring) */
export function recurring(rows, today) {
    const groups = new Map();
    for (const r of rows) { const k = nameKey(r.name); if (k !== '') { const gk = `${r.src}\0${r.group}\0${k}`; const g = groups.get(gk) ?? groups.set(gk, {}).get(gk); g[r.date] = (g[r.date] || 0) + Number(r.amount); } }
    const out = [];
    for (const [gk, byDay] of groups) {
        const [src, group, name] = gk.split('\0'), days = Object.keys(byDay).sort();
        if (days.length < 4 || new Set(days.map((d) => d.slice(0, 7))).size < 4) continue;
        const gaps = days.slice(1).map((d, i) => daysBetween(days[i], d)), gap = median(gaps);
        let cadence = null;
        for (const [c, [lo, hi]] of Object.entries(CADENCES)) if (gap >= lo && gap <= hi) cadence = c;
        const amounts = days.map((d) => byDay[d]), last = days.at(-1);
        if (!cadence || cv(gaps) >= 0.35 || cv(amounts) >= 0.3 || daysBetween(last, today) > 1.5 * gap) continue;
        const step = Math.round(gap);
        let next = addDays(last, step);
        while (next < today) next = addDays(next, step);
        const calendar = [];
        for (let dd = next; dd < addDays(today, 365); dd = addDays(dd, step)) calendar.push(dd);
        const amount = median(amounts.slice(-3));
        out.push({ src, group, name, cadence, count: days.length, median_gap_days: gap, amount, last_date: last, next_date: next, monthly_equivalent: amount * 30.44 / gap, calendar });
    }
    return out.map((r, i) => [r, i]).sort((a, b) => (a[0].next_date < b[0].next_date ? -1 : a[0].next_date > b[0].next_date ? 1 : a[1] - b[1])).map((x) => x[0]);
}

export function handCash(burn, balance, withdrawals) {
    const rng = new Mt(SEED), recent = burn.slice(-180), blocks = [];
    for (let i = 0; i + 7 <= recent.length; i++) blocks.push(recent.slice(i, i + 7));
    const horizon = 182, empty = [], need30 = [], week = [];
    for (let p = 0; p < PATHS; p++) {
        let cum = 0, day = 0, emptyAt = horizon + 1;
        while (day < horizon) for (const v of blocks[rng.range(0, blocks.length - 1)]) {
            cum += v; day++;
            if (day === 7) week.push(cum);
            if (day === 30) need30.push(cum);
            if (cum >= balance && emptyAt > horizon) emptyAt = day;
        }
        empty.push(emptyAt);
    }
    const q = quantile, out = { balance, avg_daily_burn_90d: sum(burn.slice(-90)) / Math.min(90, burn.length), avg_daily_burn_180d: sum(recent) / recent.length,
        days_until_empty: { p10: Math.trunc(q(empty, 0.1)), p50: Math.trunc(q(empty, 0.5)), p90: Math.trunc(q(empty, 0.9)) },
        prob_empty_within: Object.fromEntries([7, 14, 30].map((d) => [d, empty.filter((e) => e <= d).length / PATHS])),
        spend_next_30d: { p50: q(need30, 0.5), p80: q(need30, 0.8), p95: q(need30, 0.95) }, paths: PATHS };
    const topUp = (need) => Math.max(0, Math.ceil((need - balance) / 500) * 500);
    out.suggested_withdrawal = { 7: topUp(q(week, 0.8)), 30: topUp(out.spend_next_30d.p80) };
    out.reorder_point = Math.ceil(q(week, 0.9) / 100) * 100;
    if (withdrawals.length >= 2) {
        const w = [...withdrawals].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
        out.history = { median_withdrawal: median(w.map((x) => x[1])), median_days_between: median(w.slice(1).map((x, i) => daysBetween(w[i][0], x[0]))) };
    }
    return out;
}

export function savings(netIn, spendIn, liquid) {
    const rng = new Mt(SEED), net = netIn.slice(-24), spend = spendIn.slice(-24), byH = Array.from({ length: 24 }, () => []), months = [];
    for (let p = 0; p < PATHS; p++) {
        let cum = 0;
        for (let hh = 0; hh < 24; hh++) { cum += net[rng.range(0, net.length - 1)]; byH[hh].push(cum); }
        let burn = 0, m = 121;
        for (let i = 1; i <= 120; i++) { burn += spend[rng.range(0, spend.length - 1)]; if (burn >= liquid) { m = i; break; } }
        months.push(m);
    }
    const qs = Array.from({ length: 19 }, (_, i) => 5 + 5 * i), med = median(spend);
    return { quantiles: qs, cumulative_net: byH.map((v) => qs.map((q) => quantile(v, q / 100))), liquid, median_monthly_spend: med, emergency_months_simple: med > 0 ? liquid / med : null,
        emergency_months: { p10: Math.trunc(quantile(months, 0.1)), p50: Math.trunc(quantile(months, 0.5)), p90: Math.trunc(quantile(months, 0.9)) }, paths: PATHS };
}

export function events(months, spend, flags, ahead) {
    const kinds = { Ramadan: (f) => f[0] >= 15, 'Eid-ul-Fitr': (f) => f[1] > 0, 'Eid-ul-Adha': (f) => f[2] > 0 };
    const any = flags.map((f) => Object.values(kinds).some((k) => k(f))), out = [];
    for (const [name, is] of Object.entries(kinds)) {
        const past = [];
        flags.forEach((f, i) => {
            if (!is(f)) return;
            const near = [];
            for (let j = Math.max(0, i - 6); j < Math.min(spend.length, i + 7); j++) if (!any[j]) near.push(spend[j]);
            const base = median(near);
            past.push({ month: months[i], spend: spend[i], normal: base, extra: spend[i] - base });
        });
        const next = ahead.findIndex(([, f]) => is(f)), nx = next >= 0 ? next : null, extra = past.length ? median(past.map((p) => p.extra)) : null, left = nx !== null ? nx + 1 : null;
        out.push({ event: name, past, median_extra: extra, next_month: nx !== null ? ahead[nx][0] : null, months_left: left, monthly_saving: extra !== null && left ? Math.max(extra, 0) / left : null });
    }
    return out;
}

// ---------- LedgerSeries::accounts ----------
/**
 * Hand-cash rows [{ date, account, sign: 1|-1, amount, transfer }] -> per account { opening, months: { ym: { in, out, transfer_in, transfer_out, opening, closing } }, closing }.
 * Rows after `to` are ignored; months run from the label month of `from` to that of `to`.
 */
export function accounts(rows, from, to, mode) {
    const months = monthsBetween(M.monthKey(from, mode), M.monthKey(to, mode)), out = {};
    for (const r of rows) {
        if (r.date > to) continue;
        const ym = M.monthKey(r.date, mode), acc = (out[r.account] ??= { opening: 0, months: Object.fromEntries(months.map((m) => [m, { in: 0, out: 0, transfer_in: 0, transfer_out: 0 }])) });
        if (ym < months[0]) { acc.opening += r.sign * r.amount; continue; }
        acc.months[ym][`${r.transfer ? 'transfer_' : ''}${r.sign > 0 ? 'in' : 'out'}`] += r.amount;
    }
    for (const acc of Object.values(out)) {
        let bal = round(acc.opening, 2);
        for (const [ym, m] of Object.entries(acc.months)) { m.opening = bal; bal = round(bal + m.in + m.transfer_in - m.out - m.transfer_out, 2); m.closing = bal; }
        acc.closing = bal;
    }
    return out;
}

/** Hand-cash rows from the Firestore documents (entries with an account, cash rows, both sides of every transfer). */
export function handCashRows({ entries = [], transfers = [], cash = [] }) {
    const rows = [];
    for (const e of entries) if (e.account) rows.push({ date: e.date, account: e.account, sign: e.cashType === 'SAVE' ? 1 : -1, amount: e.amount, transfer: false, name: e.name, linked: true });
    for (const c of cash) rows.push({ date: c.date, account: c.account, sign: c.type === 'SAVE' ? 1 : -1, amount: c.amount, transfer: false, name: c.name, linked: false });
    for (const t of transfers) { rows.push({ date: t.date, account: t.from, sign: -1, amount: t.amount, transfer: true, name: t.name, linked: false }); rows.push({ date: t.date, account: t.to, sign: 1, amount: t.amount, transfer: true, name: t.name, linked: false }); }
    return rows;
}

// ---------- the whole run ----------
const r0 = (v) => round(Number(v), 0);
/**
 * input: { monthly (reports.monthly), catMonthly (reports.categoryMonthly), oneOffByCat: { cat: { ym: amount } }, cats, mode, today,
 *          detail: null | { entries, transfers, cash } (per-entry documents; null = summaries only), closings: { ACCOUNT: balance } }
 * Returns { series, models, ..., hand_cash, savings, events, recurring, transactions, reports } like the analytics_* tables.
 */
export function run(input) {
    const { monthly, catMonthly, oneOffByCat = {}, cats, mode, today, detail, closings } = input;
    const months = Object.keys(monthly), cur = M.monthKey(today, mode), future = [0, 1, 2].map((i) => shiftYm(cur, i));
    const flags = (f) => [f.ramadan_days / 30, +f.eid_fitr, +f.eid_adha];
    const X = [...months.map((m) => flags(monthly[m])), ...future.map((ym) => flags(monthFlags(ym, mode)))], n = months.length;
    const series = { income: months.map((m) => monthly[m].income), expense: months.map((m) => monthly[m].expense), core: months.map((m) => monthly[m].core) };
    const withOne = { core: months.map((m) => round(monthly[m].core + monthly[m].one_off, 2)) }, names = { income: 'Income', expense: 'Total spending', core: 'Everyday spending' };
    for (const [id, c] of Object.entries(catMonthly.categories)) if (c.type === 'EXPENSE') {
        series[`category:${id}`] = months.map((m) => round(c.months[m] - (oneOffByCat[id]?.[m] || 0), 2)); withOne[`category:${id}`] = months.map((m) => c.months[m]); names[`category:${id}`] = c.name;
    }
    const Xh = X.slice(0, n), Xf = X.slice(n, n + H), out = [];
    for (const [name, values] of Object.entries(series)) out.push(runSeries(name, values, Xh.slice(n - values.length), Xf, ['income', 'expense', 'core'].includes(name)));
    // ----- cash flow
    const spend = months.map((m) => monthly[m].needs + monthly[m].wants + monthly[m].other), net = months.map((m, i) => monthly[m].income - spend[i]);
    const liquid = sum(LIQUID.map((a) => closings[a] || 0));
    const ahead = Array.from({ length: 13 }, (_, i) => { const ym = shiftYm(cur, i), f = monthFlags(ym, mode); return [ym, [f.ramadan_days, +f.eid_fitr, +f.eid_adha]]; });
    const res = { series: out, names, months, future, actual: series, with_one_offs: withOne, savings: savings(net, spend, liquid),
        events: events(months, months.map((m) => monthly[m].needs + monthly[m].wants), months.map((m) => [monthly[m].ramadan_days, +monthly[m].eid_fitr, +monthly[m].eid_adha]), ahead),
        liquid, hand_cash: null, recurring: [], transactions: [], accountsByName: null };
    if (detail) {
        const hc = handCashRows(detail).filter((r) => r.date <= today), yearAgo = addDays(today, -365);
        const burnBy = {}, wd = {};
        for (const r of hc) if (r.account === 'PETI' && r.date >= yearAgo) { if (r.sign < 0 && !r.transfer) burnBy[r.date] = (burnBy[r.date] || 0) + r.amount; if (r.sign > 0) wd[r.date] = (wd[r.date] || 0) + r.amount; }
        const days = []; for (let d = yearAgo; d <= today; d = addDays(d, 1)) days.push(burnBy[d] || 0);
        const peti = sum(hc.filter((r) => r.account === 'PETI').map((r) => r.sign * r.amount));
        res.hand_cash = handCash(days, round(peti, 2), Object.entries(wd).sort().map(([d, a]) => [d, a]));
        const rows = detail.entries.filter((e) => e.type === 'EXPENSE' && e.date <= today).map((e) => ({ src: 'ledger', group: String(e.categoryId), name: e.name, date: e.date, amount: e.amount }));
        for (const r of hc) if (r.account !== 'PETI' && !r.linked && (!r.transfer || (r.sign > 0 && !LIQUID.includes(r.account)))) rows.push({ src: 'account', group: `${r.sign > 0 ? 'SAVE' : 'WIDROWS'}|${r.account}`, name: r.name, date: r.date, amount: r.amount });
        res.recurring = recurring(rows, today);
        res.transactions = transactionAnomalies(detail.entries.filter((e) => e.type === 'EXPENSE' && e.date <= today).map((e) => ({ id: e.id, cat: String(e.categoryId), date: e.date, amount: e.amount })));
    }
    res.future = future;
    res.reports = reportMetrics(res, monthly, future, names);
    return res;
}

// ---------- ReportMetrics ----------
export function reportMetrics(o, monthly, future, labels) {
    const series = Object.fromEntries(o.series.map((s) => [s.name, s])), months = Object.keys(monthly), r = r0, F = (v) => nf(v);
    const fc = (name) => {
        const s = series[name];
        if (!s || !s.forecast.length) return null;
        const m = s.models.find((x) => x.model === s.chosen) || {};
        return { month: future[0], expected: r(s.forecast[0].mean), range_80: [r(s.forecast[0].lo80), r(s.forecast[0].hi80)], model: s.chosen, backtest_mase: round(m.mase ?? 0, 2) };
    };
    const ym = months.at(-1), m = monthly[ym], pct = (v) => (m.income > 0 ? round(100 * v / m.income) : null), spent = m.needs + m.wants + m.other;
    const exec = { month: ym, income: r(m.income), spending: r(spent), kept: r(m.income - spent), savings_rate_percent: pct(m.income - spent), needs_percent_of_income: pct(m.needs), wants_percent_of_income: pct(m.wants),
        benchmark_50_30_20: { needs: 50, wants: 30, savings: 20 }, one_off_spending: r(m.one_off), next_month_income: fc('income'), next_month_core_spending: fc('core'),
        liquid_money: r(o.savings.liquid), emergency_months_covered: o.savings.emergency_months.p50, hand_cash: o.hand_cash ? r(o.hand_cash.balance) : null };
    const t = [exec.kept >= 0 ? `In ${ym} you earned ${F(exec.income)} and spent ${F(exec.spending)}, keeping ${F(exec.kept)} (${exec.savings_rate_percent ?? 0}% of income).`
        : `In ${ym} you spent ${F(exec.spending)} against income of ${F(exec.income)}, so you spent ${F(-exec.kept)} more than you earned.`];
    if (exec.one_off_spending > 0) t.push(`One-off purchases made up ${F(exec.one_off_spending)} of that spending.`);
    t.push(`Needs took ${exec.needs_percent_of_income ?? 0}% and wants ${exec.wants_percent_of_income ?? 0}% of income, against a 50/30/20 guide.`);
    if (exec.next_month_core_spending) { const f = exec.next_month_core_spending; t.push(`Everyday spending for ${f.month} is expected around ${F(f.expected)} (likely ${F(f.range_80[0])} to ${F(f.range_80[1])}; model ${f.model}, MASE ${f.backtest_mase}).`); }
    t.push(`Your liquid money of ${F(exec.liquid_money)} would cover about ${exec.emergency_months_covered} months of spending if income stopped.`);
    const reports = { executive: { metrics: exec, template: { insights: t, actions: [(exec.savings_rate_percent ?? 0) < 20 ? 'Aim to keep at least 20% of income; review the largest wants first.' : 'You are above the 20% savings guide; consider moving the surplus into a DPS or FD.'] } } };

    if (o.hand_cash) {
        const h = o.hand_cash, c = { balance: r(h.balance), average_daily_spend_90d: r(h.avg_daily_burn_90d), days_until_empty: h.days_until_empty, chance_empty_within_7_days_percent: round(100 * h.prob_empty_within[7]),
            suggested_withdrawal_for_7_days: r(h.suggested_withdrawal[7]), suggested_withdrawal_for_30_days: r(h.suggested_withdrawal[30]), withdraw_again_below: r(h.reorder_point),
            usual_withdrawal: h.history ? r(h.history.median_withdrawal) : null, usual_days_between_withdrawals: h.history?.median_days_between ?? null };
        reports.hand_cash = { metrics: c, template: { insights: [`You have ${F(c.balance)} in hand and spend about ${F(c.average_daily_spend_90d)} a day from it.`,
            `At that pace it lasts about ${c.days_until_empty.p50} days (between ${c.days_until_empty.p10} and ${c.days_until_empty.p90} in most simulations).`, `There is a ${c.chance_empty_within_7_days_percent}% chance it runs out within 7 days.`],
            actions: [`Withdraw ${F(c.suggested_withdrawal_for_7_days)} to cover the next 7 days, or ${F(c.suggested_withdrawal_for_30_days)} for 30 days.`] } };
        const typeName = (x) => (x.src === 'ledger' ? labels[`category:${x.group}`] ?? 'expense' : `${x.group.split('|')[1].replace(/_/g, ' ')} deposit`);
        const items = o.recurring.map((x) => ({ what: typeName(x), cadence: x.cadence, amount: r(x.amount), next_date: x.next_date })), total = r(sum(o.recurring.map((x) => x.monthly_equivalent))), byType = {};
        for (const i of items) byType[i.what] = (byType[i.what] || 0) + i.amount;
        reports.recurring = { metrics: { payments: items.length, committed_per_month: total, total_per_payment_type: byType, items }, template: { insights: [`${items.length} regular payments commit about ${F(total)} a month.`,
            ...items.slice(0, 4).map((i) => `${i.what}: ${F(i.amount)} ${i.cadence}, next due ${i.next_date}.`)], actions: ['Keep the committed amount in the bank before each due date.'] } };
    }
    const ev = o.events.map((e) => ({ event: e.event, usual_extra_spend: e.median_extra !== null ? r(e.median_extra) : null, next_month: e.next_month, months_left: e.months_left, save_per_month: e.monthly_saving !== null ? r(e.monthly_saving) : null }));
    const saveTotal = r(sum(ev.map((e) => e.save_per_month ?? 0)));
    reports.events = { metrics: { events: ev, save_per_month_for_all: saveTotal }, template: { insights: ev.map((e) => `${e.event} usually costs ${F(e.usual_extra_spend ?? 0)} extra; next in ${e.next_month ?? 'over a year'}.`), actions: [`Set aside ${F(saveTotal)} a month from now for the coming events.`] } };
    const since = months[Math.max(0, months.length - 12)];
    let unusual = [];
    const shifts = [], label = (s) => labels[s] ?? s;
    for (const s of o.series) {
        for (const x of s.anomalies) { const mo = months[s.offset + x.idx]; if (mo >= since) unusual.push({ what: label(s.name), month: mo, actual: r(x.value), usual: r(x.expected) }); }
        for (const c of s.changepoints) shifts.push({ what: label(s.name), from_month: months[s.offset + c.idx], level_before: r(c.before), level_after: r(c.after) });
    }
    unusual = unusual.map((u, i) => [u, i]).sort((a, b) => Math.abs(b[0].actual - b[0].usual) - Math.abs(a[0].actual - a[0].usual) || a[1] - b[1]).map((x) => x[0]).slice(0, 5);
    reports.anomalies = { metrics: { unusual_months: unusual, level_shifts: shifts, unusual_transactions: o.transactions.length }, template: { insights: [...unusual.slice(0, 3).map((u) => `${u.what} in ${u.month} was ${F(u.actual)} against a usual ${F(u.usual)}.`),
        ...shifts.map((c) => `${c.what} moved from about ${F(c.level_before)} to ${F(c.level_after)} a month starting ${c.from_month}.`), `${o.transactions.length} individual transactions look unusual for their category.`].slice(0, 5),
        actions: ['Check the unusual transactions and mark genuine one-offs so forecasts ignore them.'] } };
    return reports;
}

/** The page's `series` structure (AnalyticsReportController::pageData): chosen series that have a forecast, plus income/expense/core. */
export function pageSeries(o) {
    const out = {};
    for (const s of o.series) {
        if (!s.forecast.length && !['income', 'expense', 'core'].includes(s.name)) continue;
        const sm = o.months.slice(s.offset), chosen = s.models.find((m) => m.chosen);
        out[s.name] = { label: o.names[s.name] ?? s.name, model: s.chosen ?? (s.average !== undefined ? 'Average' : 'None'), mase: chosen && Number.isFinite(chosen.mase) ? round(chosen.mase, 4) : null, note: s.note,
            months: o.months, actual: o.actual[s.name] ?? [], with_one_offs: o.with_one_offs[s.name] ?? o.actual[s.name] ?? [],
            forecast: s.forecast.map((f) => ({ month: o.future[f.h - 1], mean: round(f.mean, 2), lo80: round(f.lo80, 2), hi80: round(f.hi80, 2), lo95: round(f.lo95, 2), hi95: round(f.hi95, 2) })),
            anomalies: s.anomalies.map((a) => ({ month: sm[a.idx], reason: `${a.z.toFixed(1)} robust SDs from the usual level (previous 12 months or same month last year)` })),
            changepoints: s.changepoints.map((c) => ({ month: sm[c.idx], reason: `monthly level moved from ${nf(c.before)} to ${nf(c.after)}` })) };
    }
    return out;
}

/** Back-test table rows grouped by series, in the PHP order (income, expense, core, then the rest). */
export function backtest(o) {
    const rank = (s) => (s === 'income' ? 0 : s === 'expense' ? 1 : s === 'core' ? 2 : 3), groups = [];
    for (const s of o.series) {
        const rows = s.models.length ? s.models.map((m) => ({ series: s.name, label: o.names[s.name] ?? s.name, ...m, n_points: s.n, note: m.chosen ? s.note : null }))
            : [{ series: s.name, label: o.names[s.name] ?? s.name, model: s.average !== undefined ? 'Average' : 'None', n_points: s.n, chosen: true, note: s.note, mase: null, smape: null, cover80: null, cover95: null }];
        groups.push({ name: s.name, rows: rows.sort((a, b) => (a.mase ?? Infinity) - (b.mase ?? Infinity)) });
    }
    return groups.sort((a, b) => rank(a.name) - rank(b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
