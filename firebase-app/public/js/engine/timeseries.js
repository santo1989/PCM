// Port of app/Services/Analytics/TimeSeries.php (monthly money series, oldest first). Pure JS, no Firebase.
// Same models, grids and tie-breaks as PHP so the forecasts match.

/** PHP round(): half away from zero. */
export const round = (v, d = 0) => { const f = 10 ** d; return Math.sign(v) * Math.round(Math.abs(v) * f + 1e-9) / f; };
const sum = (a) => a.reduce((s, v) => s + v, 0);
const asc = (a) => [...a].sort((x, y) => x - y);

export function median(x) {
    if (!x.length) return 0;
    const s = asc(x), n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
export function quantile(x, q) {
    if (!x.length) return 0;
    const s = asc(x), pos = (s.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
export const mad = (x) => { const m = median(x); return 1.4826 * median(x.map((v) => Math.abs(v - m))); };

export function hampel(y, half = 3, k = 3.0) {
    const out = [...y], n = y.length;
    for (let i = 0; i < n; i++) {
        const w = y.slice(Math.max(0, i - half), Math.max(0, i - half) + 2 * half + 1);
        const m = median(w);
        const s = Math.max(mad(w), 0.5 * m / k), limit = k * s;
        const far = (j) => j >= 0 && j < n && Math.abs(y[j] - m) > limit && (y[j] - m) * (y[i] - m) > 0;
        const seasonal = far(i - 12) || far(i + 12);
        if (m > 0 && Math.abs(y[i] - m) > limit && !seasonal) out[i] = m;
    }
    return out;
}

export function theilSen(y) {
    const slopes = [];
    for (let i = 0; i < y.length; i++) for (let j = i + 1; j < y.length; j++) slopes.push((y[j] - y[i]) / (j - i));
    return median(slopes);
}

export function normalCdf(z) {
    const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
    const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z / 2);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

// ---- one-step-ahead forecasters (null = not enough history) ----

export function seasonalNaive(y) {
    const n = y.length;
    if (n < 24) return null;
    const recent = sum(y.slice(-12)), prior = sum(y.slice(-24, -12));
    return y[n - 12] * (prior > 0 ? Math.max(0.5, Math.min(2.0, recent / prior)) : 1.0);
}
export function wma(y, span = 6) {
    const tail = y.slice(-span);
    if (!tail.length) return null;
    let s = 0, w = 0;
    tail.forEach((v, i) => { s += (i + 1) * v; w += i + 1; });
    return s / w;
}
const bestFit = (grid, fit) => {
    let best = null;
    for (const p of grid) { const r = fit(p); if (best === null || r[0] < best[0]) best = r; }
    return best[1];
};
export function ses(y) {
    if (y.length < 3) return null;
    return bestFit([0.1, 0.2, 0.3, 0.5, 0.7], (a) => {
        let level = y[0], sse = 0;
        for (const v of y.slice(1)) { sse += (v - level) ** 2; level = a * v + (1 - a) * level; }
        return [sse, level];
    });
}
export function holtDamped(y) {
    if (y.length < 6) return null;
    const phi = 0.9, grid = [];
    for (const a of [0.2, 0.4, 0.6]) for (const b of [0.05, 0.15]) grid.push([a, b]);
    return bestFit(grid, ([a, b]) => {
        let level = y[0], trend = y[1] - y[0], sse = 0;
        for (const v of y.slice(1)) {
            const f = level + phi * trend;
            sse += (v - f) ** 2;
            const nl = a * v + (1 - a) * f;
            trend = b * (nl - level) + (1 - b) * phi * trend;
            level = nl;
        }
        return [sse, level + phi * trend];
    });
}
export function holtWinters(y, m = 12) {
    const n = y.length;
    if (n < 2 * m) return null;
    const grid = [];
    for (const a of [0.2, 0.5]) for (const g of [0.1, 0.3]) grid.push([a, 0.05, g]);
    return bestFit(grid, ([a, b, g]) => {
        let level = sum(y.slice(0, m)) / m, trend = (sum(y.slice(m, 2 * m)) / m - level) / m;
        const season = [];
        for (let i = 0; i < m; i++) season[i] = y[i] - level;
        let sse = 0;
        for (let t = m; t < n; t++) {
            const s = season[t % m];
            sse += (y[t] - (level + trend + s)) ** 2;
            const nl = a * (y[t] - s) + (1 - a) * (level + trend);
            trend = b * (nl - level) + (1 - b) * trend;
            season[t % m] = g * (y[t] - nl) + (1 - g) * s;
            level = nl;
        }
        return [sse, level + trend + season[n % m]];
    });
}
export function croston(y) {
    if (y.filter((v) => v > 0).length < 2) return null;
    const a = 0.2;
    let size = null, interval = null, gap = 1;
    for (const v of y) {
        if (v > 0) {
            size = size === null ? v : a * v + (1 - a) * size;
            interval = interval === null ? gap : a * gap + (1 - a) * interval;
            gap = 1;
        } else gap++;
    }
    return (1 - a / 2) * size / interval;
}

export const MODELS = { seasonalNaive, wma, ses, holtDamped, holtWinters, croston };

/** Back-tests every model on the last `test` months, blends by 1/MAE^2, 80% interval from the errors. */
export function ensemble(yIn, test = 6) {
    const y = yIn.map(Number), n = y.length;
    const empty = () => ({ forecast: 0, lo: 0, hi: 0, method: 'none', mae: null, weights: {}, errors: [], actuals: [], bias: 0 });
    if (n === 0 || Math.max(...y) <= 0) return empty();
    const clean = hampel(y);
    test = Math.min(test, Math.max(0, n - 4));
    const errors = {}, mae = {};
    for (const [name, fn] of Object.entries(MODELS)) {
        const e = {};
        let count = 0;
        for (let t = n - test; t < n; t++) {
            const f = fn(clean.slice(0, t));
            if (f !== null) { e[t] = y[t] - Math.max(0, f); count++; }
        }
        if (count >= Math.max(1, test - 1) && fn(clean) !== null) {
            errors[name] = e;
            mae[name] = sum(Object.values(e).map(Math.abs)) / count;
        }
    }
    if (!Object.keys(mae).length) {
        const f = Math.max(0, wma(clean) ?? 0);
        return { ...empty(), forecast: f, lo: f, hi: f, method: 'wma' };
    }
    let weights = {}, total = 0;
    for (const [m, v] of Object.entries(mae)) { weights[m] = 1 / Math.max(v, 1) ** 2; total += weights[m]; }
    let forecast = 0;
    for (const m of Object.keys(weights)) { weights[m] /= total; forecast += weights[m] * Math.max(0, MODELS[m](clean)); }
    const mixErrors = [], actuals = [];
    for (const t of Object.keys(Object.values(errors)[0]).map(Number)) {
        actuals.push(y[t]);
        let e = 0;
        for (const [m, w] of Object.entries(weights)) e += w * (errors[m][t] ?? 0);
        mixErrors.push(e);
    }
    weights = Object.fromEntries(Object.entries(weights).sort((a, b) => b[1] - a[1])); // stable, like PHP 8 arsort
    const bias = mixErrors.length >= 4 ? median(mixErrors) : 0;
    forecast = Math.max(0, forecast + bias);
    const centred = mixErrors.map((e) => e - bias);
    return {
        forecast, lo: Math.max(0, forecast + Math.min(0, quantile(centred, 0.1))), hi: forecast + Math.max(0, quantile(centred, 0.9)),
        bias, method: Object.keys(weights)[0], mae: sum(mixErrors.map(Math.abs)) / Math.max(1, mixErrors.length), weights, errors: mixErrors, actuals,
    };
}

/** FinancialAnalyticsService::linearForecast: least-squares line, +/- one standard error. */
export function linearForecast(values, ahead) {
    const n = values.length;
    if (n < 2) { const flat = n === 1 ? values[0] : 0; const a = Array(ahead).fill(flat); return { forecast: a, upper: [...a], lower: [...a], slope: 0, intercept: flat }; }
    const mx = (n - 1) / 2, my = sum(values) / n;
    let num = 0, den = 0;
    values.forEach((v, x) => { num += (x - mx) * (v - my); den += (x - mx) ** 2; });
    const slope = den > 0 ? num / den : 0, intercept = my - slope * mx;
    let ssr = 0;
    values.forEach((v, x) => { ssr += (v - (slope * x + intercept)) ** 2; });
    const se = n > 2 ? Math.sqrt(ssr / (n - 2)) : 0;
    const forecast = [], upper = [], lower = [];
    for (let s = 1; s <= ahead; s++) { const v = slope * (n - 1 + s) + intercept; forecast.push(v); upper.push(v + se); lower.push(Math.max(v - se, 0)); }
    return { forecast, upper, lower, slope, intercept };
}
