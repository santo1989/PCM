// Planner Buddy chat panel on every page (port of partials/buddy.blade.php + public/js/planner-buddy.js). Text only via textContent.
import { h, confirmModal } from '../ui.js';
import { makeBuddy } from './buddy.js';
import { makeEnv, brief } from './env.js';
import * as store from '../data/buddy.js';
import { geminiKey } from '../data/prefs.js';
import { unknownNumbers, DEFAULT_MODEL } from '../ai/explain.js';
import { ITEMS } from '../nav.js';

const pref = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const icon = (c) => h('i', { class: `bi ${c}`, 'aria-hidden': 'true' });

export function mountBuddy(db) {
    if (document.getElementById('buddyPanel')) return;
    let buddy = null, env = null, loaded = false, busy = false;
    const d = { store, unknownNumbers, pages: ITEMS.map((i) => i.label), key: null, model: DEFAULT_MODEL, mode: 'calendar', today: '' };
    const log = h('div', { class: 'offcanvas-body p-3', id: 'buddyLog', role: 'log', 'aria-live': 'polite' });
    const chips = h('div', { class: 'd-flex flex-wrap gap-1 mb-2', id: 'buddyChips' });
    const input = h('input', { type: 'text', class: 'form-control', id: 'buddyInput', maxlength: 500, required: true, autocomplete: 'off', 'aria-label': 'Your question', placeholder: 'Ask in English or বাংলা…' });
    const priv = h('input', { class: 'form-check-input', type: 'checkbox', id: 'buddyPrivate' });
    priv.checked = pref('pcm-buddy-private') === '1';
    priv.addEventListener('change', () => pref('pcm-buddy-private', priv.checked ? '1' : '0'));
    const form = h('form', { class: 'border-top p-2', id: 'buddyForm' }, chips,
        h('div', { class: 'input-group' }, input, h('button', { class: 'btn btn-primary', 'aria-label': 'Send' }, icon('bi-send'))),
        h('div', { class: 'form-check mt-1' }, priv, h('label', { class: 'form-check-label small text-muted', for: 'buddyPrivate' },
            'Private: answer in this browser only. Otherwise your question, remembered facts and totals go to Google Gemini (free) when you saved a key in Settings; entry and client names from your records do not.')));
    const panel = h('div', { class: 'offcanvas offcanvas-end no-print', tabindex: '-1', id: 'buddyPanel', 'aria-labelledby': 'buddyTitle', style: 'width:min(420px,100vw)' },
        h('div', { class: 'offcanvas-header border-bottom py-2' }, h('div', { class: 'offcanvas-title fw-semibold', id: 'buddyTitle' }, icon('bi-robot'), ' Planner Buddy'),
            h('button', { type: 'button', class: 'btn btn-sm btn-link text-muted ms-auto', onclick: clear }, 'Clear chat'), h('button', { type: 'button', class: 'btn-close', 'data-bs-dismiss': 'offcanvas', 'aria-label': 'Close' })),
        log, form);
    const open = h('button', { type: 'button', class: 'btn btn-primary rounded-circle shadow no-print', id: 'buddyOpen', 'data-bs-toggle': 'offcanvas', 'data-bs-target': '#buddyPanel', 'aria-controls': 'buddyPanel', 'aria-label': 'Ask Planner Buddy', title: 'Ask Planner Buddy' }, icon('bi-robot fs-5'));
    document.head.append(h('style', null, '#buddyOpen{position:fixed;right:1rem;bottom:1rem;width:52px;height:52px;z-index:1025}@media(max-width:991.98px){#buddyOpen{bottom:calc(5.5rem + env(safe-area-inset-bottom))}}#buddyLog .buddy-text{white-space:pre-line;overflow-wrap:anywhere}'));
    document.body.append(open, panel);

    const table = ([cols, rows]) => h('div', { class: 'table-responsive mt-2' }, h('table', { class: 'table table-sm small mb-0' }, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))));
    function rating(m) {
        const box = h('span', { class: 'ms-2' });
        for (const [v, ic, label] of [[1, 'bi-hand-thumbs-up', 'Helpful'], [-1, 'bi-hand-thumbs-down', 'Not helpful']]) {
            const b = h('button', { type: 'button', class: `btn btn-link btn-sm p-0 me-1 ${m.rating === v ? 'text-primary' : 'text-muted'}`, title: label, 'aria-label': label, onclick: async () => {
                try { await buddy.rate(m.id, v); box.querySelectorAll('button').forEach((o) => o.classList.replace('text-primary', 'text-muted')); b.classList.replace('text-muted', 'text-primary'); } catch { /* ignore */ }
            } }, icon(ic));
            box.append(b);
        }
        return box;
    }
    function bubble(m) {
        const mine = m.role === 'user', b = h('div', { class: `rounded-3 px-3 py-2 ${mine ? 'text-bg-primary' : 'bg-body-tertiary border'}`, style: `max-width:${mine ? '85%' : '100%'}` }, h('div', { class: 'buddy-text' }, m.text));
        (m.tables || []).forEach((t) => b.append(table(t)));
        if (!mine) {
            (m.links || []).forEach((l) => { if (String(l[1]).startsWith('#/')) b.append(h('a', { class: 'btn btn-outline-secondary btn-sm mt-2 me-1', href: l[1], 'data-bs-dismiss': 'offcanvas' }, l[0])); });
            if (m.id) b.append(h('div', { class: 'small text-muted mt-1' }, m.source === 'gemini' ? 'Free AI · numbers checked' : 'Answered in this browser', rating(m)));
        }
        const row = h('div', { class: `d-flex mb-2 ${mine ? 'justify-content-end' : ''}` }, b);
        log.append(row); log.scrollTop = log.scrollHeight;
        return row;
    }
    function suggest(list) {
        chips.replaceChildren(...(list || []).map((s) => h('button', { type: 'button', class: 'btn btn-outline-primary btn-sm rounded-pill', onclick: () => ask(s) }, s)));
    }
    async function setup() {
        env = await makeEnv(db);
        [d.key, d.model] = [await geminiKey().catch(() => null), (await db.settings()).aiModel || DEFAULT_MODEL];
        Object.assign(d, { env, mode: env.mode, today: env.today, brief: () => brief(db, env) });
        buddy ??= makeBuddy(d);
    }
    async function ask(q) {
        q = q.trim();
        if (!q || busy) return;
        busy = true; input.value = ''; suggest([]);
        bubble({ role: 'user', text: q });
        const wait = bubble({ role: 'buddy', text: 'Thinking…' });
        try {
            await setup();
            const a = await buddy.ask(q, priv.checked);
            wait.remove(); bubble({ ...a, role: 'buddy', text: a.text }); suggest(a.choices);
        } catch (e) { wait.remove(); bubble({ role: 'buddy', text: 'Something went wrong. Try again.' }); input.value = q; console.warn('Buddy', e); }
        busy = false; input.focus();
    }
    async function load() {
        try {
            await setup();
            const o = await buddy.open();
            loaded = true; log.replaceChildren(); o.messages.forEach(bubble);
            bubble({ role: 'buddy', text: ['Hi! Ask me about your money, your plans or how this app works.', ...o.brief, ...(o.ai ? [] : ['No Gemini key is saved (Settings), so I answer with my own rules.'])].join('\n') });
            suggest(o.suggestions);
        } catch (e) { log.replaceChildren(); bubble({ role: 'buddy', text: 'I could not load the chat. Check your connection and try again.' }); console.warn('Buddy', e); }
    }
    async function clear() {
        if (!await confirmModal('Delete this conversation and its ratings? What you asked me to remember stays.', { title: 'Clear chat', ok: 'Delete', danger: true })) return;
        try { await setup(); await buddy.clear(); await load(); } catch { /* ignore */ }
    }
    panel.addEventListener('shown.bs.offcanvas', () => { if (!loaded) load(); input.focus(); });
    form.addEventListener('submit', (e) => { e.preventDefault(); ask(input.value); });
}
