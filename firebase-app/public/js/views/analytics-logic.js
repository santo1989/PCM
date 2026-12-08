// Pure helpers of the Analytics page (analytics.blade.php script): forecast chart data and the savings-goal chance.
import { nf } from '../engine/analysis.js';

/** The chart's labels and datasets for one series. opts: { real, oneOffs, recent (0 = all), deflate: { ym: factor } } */
export function chartData(raw, { real = false, oneOffs = false, recent = 24, deflate = {} } = {}) {
    const k = (m) => (real ? (deflate[m] ?? 1) : 1), base = oneOffs ? raw.with_one_offs : raw.actual;
    const s = { ...raw, actual: base.map((v, i) => v * k(raw.months[i])), forecast: raw.forecast.map((f) => ({ ...f, mean: f.mean * k(f.month), lo80: f.lo80 * k(f.month), hi80: f.hi80 * k(f.month), lo95: f.lo95 * k(f.month), hi95: f.hi95 * k(f.month) })) };
    const n = recent || s.months.length, months = s.months.slice(-n), actual = s.actual.slice(-n), labels = months.concat(s.forecast.map((f) => f.month));
    const pad = (vals) => new Array(months.length).fill(null).concat(vals);
    const join = (key) => (s.forecast.length ? new Array(Math.max(months.length - 1, 0)).fill(null).concat([actual[actual.length - 1]], s.forecast.map((f) => f[key])) : []);
    const marks = (list) => labels.map((m, i) => (list.some((a) => a.month === m) && i < actual.length ? actual[i] : null));
    const reasons = {};
    s.anomalies.concat(s.changepoints).forEach((a) => { reasons[a.month] = (reasons[a.month] ? `${reasons[a.month]}; ` : '') + a.reason; });
    return { s, reasons, labels, datasets: [
        { label: '95% range', data: pad(s.forecast.map((f) => f.hi95)), borderWidth: 0, pointRadius: 0, fill: false },
        { label: '95% range low', data: pad(s.forecast.map((f) => f.lo95)), borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: 'rgba(13,110,253,.12)' },
        { label: '80% range', data: pad(s.forecast.map((f) => f.hi80)), borderWidth: 0, pointRadius: 0, fill: false },
        { label: '80% range low', data: pad(s.forecast.map((f) => f.lo80)), borderWidth: 0, pointRadius: 0, fill: '-1', backgroundColor: 'rgba(13,110,253,.22)' },
        { label: 'Actual', data: actual, borderColor: '#198754', backgroundColor: '#198754', tension: 0.2, pointRadius: 2 },
        { label: 'Forecast', data: join('mean'), borderColor: '#0d6efd', borderDash: [6, 4], pointRadius: 3 },
        { label: 'Unusual month', data: marks(s.anomalies), showLine: false, pointStyle: 'triangle', pointRadius: 8, borderColor: '#dc3545', backgroundColor: '#dc3545' },
        { label: 'Level change', data: marks(s.changepoints), showLine: false, pointStyle: 'rectRot', pointRadius: 8, borderColor: '#fd7e14', backgroundColor: '#fd7e14' },
    ] };
}

/** "Chance of saving X in N months" from the simulated quantiles (analytics.blade.php goal()). */
export function goalChance(cumulative, quantiles, targetIn, monthsIn) {
    const target = parseFloat(targetIn) || 0, months = Math.min(24, Math.max(1, parseInt(monthsIn, 10) || 1)), q = cumulative[months - 1];
    if (!q) return '';
    let pct;
    if (target <= q[0]) pct = '95% or more';
    else if (target > q[q.length - 1]) pct = 'under 5%';
    else {
        const i = q.findIndex((v) => v >= target), lo = quantiles[i - 1], hi = quantiles[i];
        pct = `${Math.round(100 - (lo + (hi - lo) * (target - q[i - 1]) / (q[i] - q[i - 1])))}%`;
    }
    return `Chance of saving ${nf(target)} in ${months} months: ${pct} (typical: ${nf(q[9])})`;
}

/** 'd M Y, H:i' */
export function stamp(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())} ${d.toLocaleString('en-GB', { month: 'short' })} ${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}
