// Port of app/Services/AI/ReportExplainer.php + AiRecommendations.php + components/ai-recommendations.blade.php.
// The page shows the rule-based text at once; if the owner saved a Gemini key (data/prefs.js geminiKey()), the browser asks
// Gemini to rewrite it and the answer is used only when every number in it appears in the metrics sent. Only aggregated
// metrics are sent (never entry names, notes or accounts): the caller must build `metrics` that way.
//
// API (all exports pure except explain / aiBox, which call Gemini; no Firestore access besides geminiKey()):
//   aiBox({ page, metrics, template, aliases?, title?, settings? }) -> HTMLElement   the "AI recommendations" card.
//        template = { insights: string[], actions: string[], fixed_actions?: bool }   rule-based text, shown immediately.
//        aliases  = { 'Client 1': 'REAL NAME' }  placeholders sent to the AI, swapped back only in the browser.
//        settings = ctx.settings (model from settings.aiModel, default DEFAULT_MODEL). Append the returned node anywhere.
//   explain(page, metrics, template, { key, model, fetchImpl?, signal? }) -> Promise<{insights, actions, source, model, rejected}>
//        source 'template' (rejected = reason or null) | 'gemini'. Never throws.
//   unknownNumbers(text, metrics) -> string[]   numbers in text that are not in metrics (exact port of the PHP).
//   parse(text) -> {insights, actions} (throws when malformed), prompt(page, metrics), metricsKey(page, metrics)
// Cache: sessionStorage 'pcm-ai:<page(17)>:<hash of metrics>' (a provider error is not cached, so the next visit tries again).
import { h } from '../ui.js';

export const DEFAULT_MODEL = 'gemini-2.5-flash-lite';

export function prompt(report, metrics) {
    return "You explain a personal finance report (currency BDT) to its owner.\n"
        + "Rules:\n"
        + "- Use ONLY the numbers in the JSON below. Do not calculate, estimate or invent any other number.\n"
        + "- Write each number as it appears or rounded to a whole number, with thousands separators allowed (e.g. 12,345). No 'k' or 'lakh'.\n"
        + "- Write 3 to 5 short insights and 1 to 3 concrete actions, in plain English.\n"
        + "- Reply with JSON only: {\"insights\": [\"...\"], \"actions\": [\"...\"]}\n\n"
        + `Report: ${report}\nData:\n${JSON.stringify(metrics, null, 4)}`;
}

/** The model's JSON reply -> { insights: 3-5 strings, actions: 1-3 strings }; throws if malformed. */
export function parse(text) {
    const json = JSON.parse(String(text).replace(/^```(json)?|```$/gm, '').trim());
    const strings = (v) => (Array.isArray(v) ? v.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean) : []);
    const insights = strings(json?.insights), actions = strings(json?.actions);
    if (insights.length < 3 || actions.length < 1) throw new Error('AI reply is not the expected JSON');
    return { insights: insights.slice(0, 5), actions: actions.slice(0, 3) };
}

/** Numbers in `text` that do not appear in `metrics` (rounded to +-1 or +-1%, or shown as a percentage of a ratio). */
export function unknownNumbers(text, metrics) {
    const known = (JSON.stringify(metrics).match(/\d+(?:\.\d+)?/g) || []).map(Number);
    const bad = [], re = /(?<![\w.])-?\d[\d,]*(?:\.\d+)?(?:\s?(k|lakh|lac)\b)?/gi;
    for (const m of String(text).matchAll(re)) {
        const unit = { k: 1e3, lakh: 1e5, lac: 1e5 }[(m[1] || '').toLowerCase()] ?? 1;
        const x = Math.abs(parseFloat(m[0].replace(/,/g, ''))) * unit;
        const ok = known.some((k) => [Math.abs(k), Math.abs(k) * 100].some((v) => Math.abs(x - v) <= Math.max(1, 0.01 * v)));
        if (!ok) bad.push(m[0]);
    }
    return bad;
}

async function gemini(text, model, key, { fetchImpl = fetch, timeout = 20000 } = {}) {
    let last;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 1000));
        const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), timeout);
        try {
            const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
                method: 'POST', signal: ctl.signal,
                headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, // header, so the key never sits in a URL
                body: JSON.stringify({ contents: [{ parts: [{ text }] }], generationConfig: { temperature: 0.2, responseMimeType: 'application/json' } }),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return String((await r.json())?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
        } catch (e) { last = e; } finally { clearTimeout(t); }
    }
    throw last;
}

/** Never throws. Without a key, or on any failure/rejection, returns the template with source 'template'. */
export async function explain(page, metrics, template, { key, model = DEFAULT_MODEL, fetchImpl, timeout } = {}) {
    const fallback = { insights: template.insights, actions: template.actions, source: 'template', model: null, rejected: null };
    if (!key) return fallback;
    try {
        const answer = parse(await gemini(prompt(page, metrics), model, key, { fetchImpl, timeout }));
        const bad = unknownNumbers([...answer.insights, ...answer.actions].join(' '), metrics);
        if (bad.length) return { ...fallback, rejected: `numbers not in the data: ${bad.slice(0, 5).join(', ')}` };
        return { ...answer, source: 'gemini', model, rejected: null };
    } catch (e) {
        return { ...fallback, rejected: 'provider error' }; // never put the message in: it may hold the URL
    }
}

// cyrb53: small stable string hash (the PHP uses md5 for the same job).
function hash(s) {
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
export const metricsKey = (page, metrics) => `pcm-ai:${String(page).slice(0, 17)}:${hash(JSON.stringify(metrics))}`;

const store = () => { try { return globalThis.sessionStorage ?? null; } catch { return null; } };
const sourceText = (r) => (r.source === 'template'
    ? `Rule-based${r.rejected ? ` (AI answer not used: ${r.rejected})` : ''}`
    : `Written by ${r.model} · numbers checked against your data`);

/** The ai-recommendations card (see header). Rule-based text first; replaced when the free AI answers. */
export function aiBox({ page, metrics, template, aliases = {}, title = 'AI recommendations', settings } = {}) {
    // Longest label first, so "Client 10" is not read as "Client 1" + "0".
    const labels = Object.keys(aliases).sort((a, b) => b.length - a.length);
    const real = (s) => labels.reduce((t, k) => t.split(k).join(aliases[k]), String(s));
    const src = h('span', { class: 'small text-muted', 'data-ai-source': '' });
    const ins = h('ul', { class: 'mb-2', 'data-ai-insights': '' }), act = h('ul', { class: 'mb-0 small list-unstyled', 'data-ai-actions': '' });
    const show = (r) => {
        ins.replaceChildren(...r.insights.map((s) => h('li', null, real(s))));
        act.replaceChildren(...r.actions.map((s) => h('li', { class: 'mb-1' }, h('i', { class: 'bi bi-check2-circle text-success' }), ' ', h('strong', null, 'Do:'), ' ', real(s))));
        src.textContent = sourceText(r);
    };
    show({ ...template, source: 'template', rejected: null });
    const box = h('div', { class: 'card mt-3 ai-recommendations' },
        h('div', { class: 'card-header d-flex flex-wrap gap-2 justify-content-between align-items-center' }, h('span', null, h('i', { class: 'bi bi-stars' }), ' ', title), src),
        h('div', { class: 'card-body' }, ins, act));
    (async () => {
        const key = await import('../data/prefs.js').then((p) => p.geminiKey()).catch(() => null); // lazy: keeps this file importable under node --test
        if (!key) return;
        const ck = metricsKey(page, metrics), ss = store();
        const cached = ss?.getItem(ck);
        if (cached) { try { show(JSON.parse(cached)); return; } catch { /* fall through and ask again */ } }
        src.replaceChildren(h('span', { class: 'spinner-border spinner-border-sm', role: 'status', 'aria-hidden': 'true' }), ' Asking the free AI…');
        const e = await explain(page, metrics, template, { key, model: settings?.aiModel || DEFAULT_MODEL });
        if (e.rejected === 'provider error') { src.textContent = 'Rule-based (AI not reachable)'; return; } // not cached: next visit tries again
        if (template.fixed_actions) e.actions = template.actions; // the AI may explain, but a rule-based instruction stays as written
        try { ss?.setItem(ck, JSON.stringify(e)); } catch { /* storage full: fine */ }
        show(e);
    })();
    return box;
}
