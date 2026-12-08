// The app shell around every page, ported from the Laravel master layout, top_bar, sidebar, bottom_nav and search_palette partials
// plus ui/backend/js/app.js (theme, sidebar collapse, Ctrl+K palette, install button). The static markup is in index.html; this
// file fills in the menus and wires the behaviour. Pages never import it: they get ctx.refreshShell() instead.
import * as M from '../model.js';
import { h } from '../ui.js';
import { GROUPS, BOTTOM, QUICK_ADD, hrefOf, isActive } from '../nav.js';
import { mountBuddy } from '../buddy/panel.js';
import * as Rec from '../data/recurring.js';
import * as Ventures from '../data/ventures.js';
import { runDaily } from '../views/recurring-logic.js';
import { greeting, budgetRows, budgetAlerts, searchPages, searchEntries } from './calc.js';

const $ = (id) => document.getElementById(id);
const pref = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
const bs = () => window.bootstrap;
const icon = (cls) => h('i', { class: `bi ${cls}`, 'aria-hidden': 'true' });

let env = null; // { db, rerender() }

/** Call once after the first sign-in. env: { db, rerender } (rerender re-draws the current page). */
export function mountShell(e) {
    env = e;
    // sidebar groups
    $('sideNav').replaceChildren(...GROUPS.flatMap((g) => [h('div', { class: 'app-nav-heading' }, g.label), ...g.items.map((i) => h('a', { class: 'app-nav-link', href: hrefOf(i), dataset: { route: i.route } }, icon(i.icon), ` ${i.label}`))]));
    // quick add: desktop menu + phone sheet
    $('quickAddMenu').replaceChildren(...QUICK_ADD.map((i) => h('li', null, h('a', { class: 'dropdown-item py-2', href: hrefOf(i) }, icon(`${i.icon} me-2`), i.label))));
    $('quickAddList').replaceChildren(...QUICK_ADD.map((i) => h('a', { href: hrefOf(i), class: 'list-group-item list-group-item-action', 'data-bs-dismiss': 'offcanvas' }, icon(i.icon), ` ${i.label}`)));
    // bottom bar: two links, the + button, two links
    const link = (i) => h('a', { href: hrefOf(i), dataset: { route: i.route } }, icon(i.icon), i.label);
    $('bottomnav').replaceChildren(...BOTTOM.slice(0, 2).map(link),
        h('button', { type: 'button', class: 'app-fab', 'data-bs-toggle': 'offcanvas', 'data-bs-target': '#quickAddSheet', 'aria-controls': 'quickAddSheet', 'aria-label': 'Quick add' }, icon('bi-plus-lg')),
        ...BOTTOM.slice(2).map(link));
    wirePeriod();
    wirePalette();
    refresh(true);
    try { mountBuddy(e.db); } catch (err) { console.warn('Planner Buddy not mounted', err); }
    // The Laravel scheduler ran due recurring rules; here they run once a day when the app is opened (rows have fixed ids, so a rerun never duplicates).
    let storage = null;
    try { storage = localStorage; } catch { /* no storage: skip the daily run */ }
    if (storage) runDaily({ today: M.today(), runDue: Rec.runDue, storage }).then((n) => { if (n) { window.pcmToast?.(`${n} recurring item${n > 1 ? 's' : ''} added for today.`, 'success'); refresh(true); env.rerender(); } }).catch((err) => console.warn('Recurring run failed', err));
}

let wired = false;
/** One-time listeners that must not stack up across sign-outs. */
export function wireOnce({ signOut }) {
    if (wired) return;
    wired = true;
    // theme (same key as Laravel: 'pcm-theme')
    const root = document.documentElement, btn = $('themeToggle');
    const sync = () => { const dark = root.getAttribute('data-bs-theme') === 'dark'; btn.replaceChildren(icon(dark ? 'bi-sun' : 'bi-moon-stars')); btn.setAttribute('aria-pressed', dark ? 'true' : 'false'); };
    btn.addEventListener('click', () => {
        const next = root.getAttribute('data-bs-theme') === 'dark' ? 'light' : 'dark';
        root.setAttribute('data-bs-theme', next); pref('pcm-theme', next); sync();
        document.dispatchEvent(new CustomEvent('pcm:theme', { detail: next }));
    });
    sync();
    // reports and PDFs always print light
    let before = null;
    addEventListener('beforeprint', () => { before = root.getAttribute('data-bs-theme'); root.setAttribute('data-bs-theme', 'light'); });
    addEventListener('afterprint', () => { if (before) root.setAttribute('data-bs-theme', before); });
    // desktop sidebar collapse, remembered
    $('sidebarCollapseBtn').addEventListener('click', () => pref('pcm-sidebar', document.body.classList.toggle('sidebar-collapsed') ? 'collapsed' : 'open'));
    $('signout').addEventListener('click', signOut);
    // install button (PWA)
    let deferred = null;
    addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('installAppBtn').classList.remove('d-none'); });
    $('installAppBtn').addEventListener('click', () => { if (!deferred) return; deferred.prompt(); deferred.userChoice.finally(() => { deferred = null; $('installAppBtn').classList.add('d-none'); }); });
}

/** Signed in or out: shows or hides the whole shell and fills the account bits. */
export function setUser(user) {
    document.body.classList.toggle('signed-out', !user);
    if (!user) return;
    const name = user.displayName || (user.email || '').split('@')[0] || 'You';
    $('accName').textContent = name;
    $('accEmail').textContent = user.email || '';
    $('avatar').textContent = name.charAt(0).toUpperCase();
    $('sideUser').textContent = 'Owner';
    const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Dhaka' }).format(new Date()));
    $('greeting').textContent = `${greeting(hour)}, ${name}`;
}

/** Page changed: active menu state, close the phone drawer, footer for printing. */
export function setRoute(name, title) {
    document.querySelectorAll('[data-route]').forEach((a) => {
        const item = [...GROUPS.flatMap((g) => g.items), ...BOTTOM].find((i) => i.route === a.dataset.route);
        const on = item && isActive(item, name);
        a.classList.toggle('active', !!on);
        if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    const side = $('appSidebar');
    if (side.classList.contains('show')) bs().Offcanvas.getInstance(side)?.hide();
    const d = new Date();
    $('printFooter').textContent = `${title || 'Report'} — Generated on ${d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })} by Personal Cost Management`;
}

// ---------- month method dropdown ----------

function wirePeriod() {
    const menu = $('periodMenu');
    const item = (mode, ic, title, sub) => h('button', { type: 'button', class: 'dropdown-item', dataset: { mode }, onclick: async () => {
        const db = env.db;
        if ((await db.settings()).periodMode === mode) return;
        await db.saveSettings({ periodMode: mode });
        paintPeriod(mode);
        searchCache.at = 0;
        refresh(true);
        env.rerender();
    } }, icon(`${ic} me-2`), title, h('div', { class: 'small text-muted' }, sub));
    menu.replaceChildren(h('div', { class: 'px-2 py-1 small text-muted' }, 'Month calculation'),
        item('official', 'bi-briefcase', 'Official date', '26th to 25th (26 Oct – 25 Nov = Nov)'),
        item('calendar', 'bi-calendar3', 'Regular date', '1st to end of month'));
    env.db.settings().then((s) => paintPeriod(s.periodMode)).catch(() => {});
}

function paintPeriod(mode) {
    const official = mode === 'official';
    $('periodBtn').className = `btn btn-sm ${official ? 'btn-warning' : 'btn-outline-secondary'} me-1`;
    $('periodText').textContent = official ? 'Official 26–25' : 'Regular month';
    $('periodMenu').querySelectorAll('[data-mode]').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === mode);
        b.lastChild.classList.toggle('text-muted', b.dataset.mode !== mode);
    });
}

// ---------- budget bell ----------

let bellAt = 0;
/** Re-read the bell (budget alerts of this month). Throttled to once a minute unless force. */
export async function refresh(force = false) {
    if (!env || (!force && Date.now() - bellAt < 60000)) return;
    bellAt = Date.now();
    if (force) searchCache.at = 0;
    try {
        const { db } = env, mode = (await db.settings()).periodMode, month = M.monthOf(M.today(), mode), [from, to] = M.monthRange(month.y, month.m, mode);
        const [t, bud, cats, bills] = await Promise.all([db.totals(from, to), db.budget(month), db.categories(), Ventures.reminders(M.today()).catch(() => ({ send: [], unpaid: [] }))]);
        paintBell(budgetAlerts(budgetRows(bud.lines, t.expenseBy, cats)), month, bills);
    } catch (e) { console.warn('Budget bell not updated', e); }
}

function paintBell(alerts, month, bills = { send: [], unpaid: [] }) {
    const badge = $('bellBadge'), count = alerts.length + bills.send.length + bills.unpaid.length;
    badge.hidden = !count;
    badge.textContent = count;
    const monthName = new Date(Date.UTC(month.y, month.m - 1, 1)).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
    $('bellMenu').replaceChildren(h('div', { class: 'px-3 py-2 border-bottom fw-semibold small' }, `Budget alerts · ${monthName}`),
        ...(alerts.length ? alerts.map((r) => h('a', { href: '#/budgets', class: 'dropdown-item py-2 text-wrap' },
            h('div', { class: 'd-flex justify-content-between small' }, h('span', { class: 'fw-semibold' }, r.name), h('span', { class: r.percent >= 100 ? 'text-danger' : 'text-warning' }, `${r.percent}%`)),
            h('div', { class: 'text-muted small' }, `${r.spent.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} of ${r.budget.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)))
            : [h('div', { class: 'px-3 py-3 small text-muted' }, 'No categories near their budget. ', h('a', { href: '#/budgets' }, 'Set budgets'))]),
        ...(bills.send.length || bills.unpaid.length ? [h('div', { class: 'px-3 py-2 border-top border-bottom fw-semibold small' }, 'Freelance & business bills'),
            ...bills.send.map((x) => h('a', { href: `#/ventures-invoice?schedule=${x.id}`, class: 'dropdown-item py-2 text-wrap' }, h('div', { class: 'small fw-semibold' }, `Bill to send: ${x.client}`), h('div', { class: 'text-muted small' }, `${x.title} · next bill ${x.nextDue}`))),
            ...bills.unpaid.map((x) => h('a', { href: `#/ventures-print?id=${x.invoice.id}`, class: 'dropdown-item py-2 text-wrap' }, h('div', { class: 'd-flex justify-content-between small' }, h('span', { class: 'fw-semibold' }, `${x.invoice.client} ${x.invoice.number}`), h('span', { class: x.status === 'Overdue' ? 'text-danger' : 'text-warning' }, x.status)),
                h('div', { class: 'text-muted small' }, `Due ${x.due.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`)))] : []));
}

// ---------- Ctrl+K search palette ----------

// Entries are never read in bulk: the pool is what pages loaded (noteEntries) plus the latest 200 of this month.
const pool = new Map();
const searchCache = { at: 0 };
export function noteEntries(rows) {
    for (const r of rows || []) if (r && r.id) pool.set(r.id, r);
    for (const k of pool.keys()) { if (pool.size <= 3000) break; pool.delete(k); }
}

async function loadMonth() {
    if (Date.now() - searchCache.at < 300000) return;
    searchCache.at = Date.now();
    try {
        const { db } = env, mode = (await db.settings()).periodMode, [from, to] = M.currentMonth(mode);
        noteEntries(await db.list('entry', { from, to, limit: 200 }));
    } catch (e) { searchCache.at = 0; console.warn('Search month not loaded', e); }
}

function wirePalette() {
    const palette = $('searchPalette'), input = $('searchPaletteInput'), results = $('searchPaletteResults');
    if (palette.dataset.wired) return;
    palette.dataset.wired = '1';
    const modal = bs().Modal.getOrCreateInstance(palette);
    const hint = () => results.replaceChildren(h('div', { class: 'px-3 py-4 text-center small text-muted' }, 'Type to search. Use ↑ ↓ and Enter.'));
    let active = -1, timer = null, names = {};
    const items = () => results.querySelectorAll('.search-item');
    const setActive = (i) => {
        const list = items();
        if (!list.length) return;
        active = (i + list.length) % list.length;
        list.forEach((el, n) => { el.classList.toggle('active', n === active); el.setAttribute('aria-selected', n === active ? 'true' : 'false'); });
        input.setAttribute('aria-activedescendant', list[active].id);
        list[active].scrollIntoView({ block: 'nearest' });
    };
    const row = (n, ic, title, sub, meta, href) => h('a', { class: 'search-item', role: 'option', id: `sr${n}`, href, 'aria-selected': 'false' }, icon(ic),
        h('span', { class: 'flex-grow-1 text-truncate' }, title, sub ? [h('br'), h('small', null, sub)] : null), meta ? h('small', { class: 'text-nowrap' }, meta) : null);
    const render = (q) => {
        let n = 0;
        const pages = searchPages(q), entries = searchEntries([...pool.values()], q);
        const out = [];
        if (pages.length) out.push(h('div', { class: 'search-group' }, 'Pages'), ...pages.map((p) => row(n++, p.icon, p.label, null, null, hrefOf(p))));
        if (entries.length) out.push(h('div', { class: 'search-group' }, 'Entries'), ...entries.map((e) => row(n++, e.type === 'INCOME' ? 'bi-arrow-down-left-circle' : 'bi-arrow-up-right-circle', e.name,
            `${e.date}${names[e.categoryId] ? ` · ${names[e.categoryId]}` : ''}`, `${e.type === 'INCOME' ? '+' : '-'}${M.tk(e.amount)}`, `#/entries?q=${encodeURIComponent(e.name)}`)));
        results.replaceChildren(...(out.length ? out : [h('div', { class: 'px-3 py-4 text-center small text-muted' }, 'No matches in the loaded entries or pages.')]));
        active = -1;
        if (items().length) setActive(0);
    };
    addEventListener('keydown', (e) => {
        if (document.body.classList.contains('signed-out')) return;
        const typing = /input|textarea|select/i.test(document.activeElement.tagName) || document.activeElement.isContentEditable;
        if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); modal.show(); }
    });
    palette.addEventListener('show.bs.modal', () => { loadMonth().then(() => { if (input.value.trim()) render(input.value); }); env.db.categories().then((c) => { names = Object.fromEntries(c.map((x) => [String(x.id), x.name])); }).catch(() => {}); });
    palette.addEventListener('shown.bs.modal', () => { input.focus(); input.select(); });
    input.addEventListener('input', () => { clearTimeout(timer); const q = input.value.trim(); if (!q) return hint(); timer = setTimeout(() => render(q), 120); });
    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
        else if (e.key === 'Enter' && items()[active]) { e.preventDefault(); const href = items()[active].getAttribute('href'); modal.hide(); location.hash = href; }
    });
    results.addEventListener('click', (e) => { if (e.target.closest('.search-item')) modal.hide(); });
}
