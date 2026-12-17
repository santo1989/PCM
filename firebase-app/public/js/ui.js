// Shared UI kit for the shell and every screen. No innerHTML anywhere: all text goes through textContent / h().
// Look = the Laravel app (css/app-theme.css is a verbatim copy of public/ui/backend/css/app-theme.css; use its classes:
// card, stat-card grad-1..4, gradient-header, report-nav, table-responsive-cards, no-print, text-muted, btn-primary ...).
//
// VIEW CONTRACT (every file in js/views/ exports this; the file name is the route: views/<route>.js, routes are listed in nav.js)
//   export async function render(el, ctx)
//     el  : an empty <div> that the router puts into <main>. Append your DOM to it (or el.replaceChildren(...)).
//     ctx : { db, M, params, settings, navigate(hash), toast, noteEntries(rows), refreshShell() }
//           db       js/db.js (+ whatever the data stage adds)       M  js/model.js
//           params   query of the hash: '#/entries?account=CASH&open=entry' -> { account: 'CASH', open: 'entry' }
//           settings { periodMode: 'calendar'|'official', ... } at the time of rendering (re-read with await db.settings())
//           navigate('#/entries?x=1')   change page          toast('Saved', 'success'|'danger'|'warning'|'info')
//           noteEntries(rows)   hand the entries you loaded to the Ctrl+K search (it searches only what is already loaded)
//           refreshShell()      call after you SAVE or DELETE money data: re-reads the budget bell and the search cache
//     Quick-add links open pages with params.open = 'entry' | 'cash' | 'transfer' | 'new': open your add form when it is set.
//     Throw to show an error: the router prints it in the page and in a toast. A page that needs a re-render on month-method
//     change gets one for free: the shell re-runs render() after the owner switches Official/Regular in the top bar.
//     Download buttons: put dataset { exportRegion: '' } (attribute data-export-region) on the element whose content should be
//     exported; the shell adds Excel / PDF / Word buttons at its top (or inside a [data-export-bar] child) after render.
//     document.title is the export file name; call setTitle('Entries') (done by the router from nav.js, override if you like).
//
// DOM and text
//   h(tag, attrs, ...children)  element. attrs: class, style (string), on* functions (onclick...), dataset {}, booleans (disabled...),
//                               anything else is setAttribute. Children: strings/numbers (text), nodes, arrays, null/false skipped.
//   nextId(prefix)              unique element id.   spinner(text)   loading indicator.
//   field(label, input, hint)   labelled form group (label bound to the input).
//   moneyInput({value,name,required}) / moneyValue(input) -> number|null     money field (decimal keypad) and its value.
//   monthPicker({y,m}, onChange)  prev / next month control; onChange({y,m}).
//   table(columns, rows, {empty}) simple read-only table. columns: [{ label, key | get(row) -> string|Node, right, class }].
//
// Feedback
//   toast(msg, kind)            Bootstrap toast (success 2.5 s like the Laravel SweetAlert, danger 8 s).
//   confirmModal(msg, {title, ok, danger}) -> Promise<boolean>   the delete/confirm dialog (never window.confirm).
//   openModal({title, body, footer, size, tone, onClose}) -> { el, close() }
//        Bootstrap modal for forms/details. body: Node|string|array. footer: Node|array (buttons; data-bs-dismiss="modal" closes).
//        size 'sm'|'md'|'lg'(default)|'xl'; tone 'primary'|'warning'|... gives the coloured header of the Laravel detail modals.
//        Full screen on phones, removed from the DOM when closed.
//   alertBox(msg, kind='danger') one inline .alert (message.blade / errors.blade style).  errorList(messages[]) alert with a bullet list.
//
// Page building blocks (Laravel components)
//   pageHeader(title, subtitle, ...actions)  the gradient-header banner (dashboard style).
//   statCard(label, value, icon, grad=1..4)  the coloured KPI card (col-sm-6 col-lg-3 wrapper included).
//   reportNav(route)            swipeable report tabs from nav.js (report_nav.blade.php); route = the current page for the active state.
//   dateRangeFilter({ from, to, mode, today, min, note, actions, onApply })
//        date-range-filter.blade.php: Start/End dates, Apply, Reset, presets This month / Last month / Last 3 months / This year /
//        Last 12 months / All time (computed with the month method `mode`). onApply({from,to}) on Apply or a preset;
//        onApply(null) on Reset (page goes back to its default range). actions: extra buttons (nodes). Returns the card element.
//   budgetProgress({ rows, limit, monthLabel, href }) budget-progress.blade.php. rows from budgetRows() (shell/calc.js).
//   placeholderCard(title, note) "Available after the data stage" card for widgets whose data does not exist yet.
//   comingSoon(title)           the whole-page placeholder the router shows for a route without a view file.
//
// Libraries (loaded on first use from jsDelivr, exact versions pinned)
//   await dataTable(tableEl, opts)  simple-datatables 9.0.3 on a <table> with <thead>; searchable + sortable + paged. opts: simple-datatables options.
//                                   Use it for tables that are fully in the DOM; keep tables in [data-export-region] unpaged if the
//                                   export must hold every row (an export copies what is on screen).
//   await chart(canvas, config)     Chart.js 4.4.1 chart with the app colours; re-themes itself on dark/light switch; destroy with chart.destroy().
//                                   CHART_COLORS.{income,expense,net,palette(i)} are the Laravel chart colours.
//
// Shell-only things (not for pages): window.pcmToast, the 'pcm:theme' document event (fired on dark/light switch).
import * as M from './model.js';
import { presets, barClass } from './shell/calc.js';
import { reportLinks, hrefOf, isActive } from './nav.js';

export function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
    }
    const add = (c) => {
        if (c == null || c === false) return;
        if (Array.isArray(c)) c.forEach(add);
        else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    };
    children.forEach(add);
    return el;
}

let uid = 0;
export const nextId = (p = 'f') => `${p}${++uid}`;

const ICON = { success: 'check-circle-fill', danger: 'x-circle-fill', warning: 'exclamation-triangle-fill', info: 'info-circle-fill' };
export function toast(msg, kind = 'info') {
    let box = document.getElementById('toasts');
    if (!box) { box = h('div', { id: 'toasts', class: 'toast-container position-fixed start-50 translate-middle-x p-3', 'aria-live': 'polite' }); document.body.append(box); }
    const t = h('div', { class: `toast align-items-center text-bg-${kind} border-0 rounded-4 shadow`, role: 'alert' },
        h('div', { class: 'd-flex' }, h('div', { class: 'toast-body' }, h('i', { class: `bi bi-${ICON[kind] || ICON.info} me-2`, 'aria-hidden': 'true' }), msg), h('button', { type: 'button', class: 'btn-close btn-close-white me-2 m-auto', 'data-bs-dismiss': 'toast', 'aria-label': 'Close' })));
    box.append(t);
    t.addEventListener('hidden.bs.toast', () => t.remove());
    new window.bootstrap.Toast(t, { delay: kind === 'danger' ? 8000 : kind === 'success' ? 2500 : 4000 }).show();
}

/** Bootstrap modal. Returns { el, close }. See the header comment. */
export function openModal({ title, body, footer, size = 'lg', tone, onClose } = {}) {
    const light = !tone || ['warning', 'info', 'light'].includes(tone);
    const el = h('div', { class: 'modal fade', tabindex: '-1', 'aria-hidden': 'true' },
        h('div', { class: `modal-dialog modal-dialog-scrollable modal-fullscreen-sm-down ${{ sm: 'modal-sm', md: '', lg: 'modal-lg', xl: 'modal-xl' }[size] ?? 'modal-lg'}` }, h('div', { class: 'modal-content' },
            h('div', { class: `modal-header ${tone ? `bg-${tone} ${light ? 'text-dark' : 'text-white'}` : ''}` },
                h('h2', { class: 'modal-title fs-5' }, title), h('button', { type: 'button', class: `btn-close ${tone && !light ? 'btn-close-white' : ''}`, 'data-bs-dismiss': 'modal', 'aria-label': 'Close' })),
            h('div', { class: 'modal-body' }, body),
            footer ? h('div', { class: 'modal-footer' }, footer) : null)));
    document.body.append(el);
    const modal = new window.bootstrap.Modal(el);
    el.addEventListener('hidden.bs.modal', () => { modal.dispose(); el.remove(); if (onClose) onClose(); });
    modal.show();
    return { el, close: () => modal.hide() };
}

export function confirmModal(msg, { title = 'Please confirm', ok = 'OK', danger = false } = {}) {
    return new Promise((resolve) => {
        let answer = false, m;
        const okBtn = h('button', { type: 'button', class: `btn btn-${danger ? 'danger' : 'primary'}`, onclick: () => { answer = true; m.close(); } }, ok);
        m = openModal({ title, size: 'sm', body: msg, footer: [h('button', { type: 'button', class: 'btn btn-outline-secondary', 'data-bs-dismiss': 'modal' }, 'Cancel'), okBtn], onClose: () => resolve(answer) });
        m.el.querySelector('.modal-dialog').classList.remove('modal-fullscreen-sm-down');
        m.el.querySelector('.modal-dialog').classList.add('modal-dialog-centered');
    });
}

export const alertBox = (msg, kind = 'danger') => h('div', { class: `alert alert-${kind}`, role: kind === 'danger' ? 'alert' : 'status' }, msg);
export const errorList = (messages) => h('div', { class: 'alert alert-danger', role: 'alert' }, h('ul', { class: 'mb-0' }, messages.map((m) => h('li', null, m))));

export function table(columns, rows, { empty = 'Nothing to show.' } = {}) {
    if (!rows.length) return h('p', { class: 'text-muted' }, empty);
    const cell = (c, r) => (c.get ? c.get(r) : r[c.key]);
    return h('div', { class: 'table-responsive' }, h('table', { class: 'table table-hover table-striped align-middle' },
        h('thead', { class: 'table-light' }, h('tr', null, columns.map((c) => h('th', { class: c.right ? 'text-end' : '' }, c.label)))),
        h('tbody', null, rows.map((r) => h('tr', null, columns.map((c) => h('td', { class: `${c.right ? 'text-end' : ''} ${c.class || ''}`.trim() }, cell(c, r))))))));
}

export const spinner = (text = 'Loading...') => h('div', { class: 'text-center text-muted py-5', role: 'status' }, h('div', { class: 'spinner-border spinner-border-sm me-2' }), text);

export function field(label, input, hint) {
    if (!input.id) input.id = nextId();
    return h('div', { class: 'mb-3' }, h('label', { class: 'form-label', for: input.id }, label), input, hint ? h('div', { class: 'form-text' }, hint) : null);
}

export const moneyInput = ({ value = '', name, required = false } = {}) =>
    h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'form-control', name, required, value: value === null ? '' : String(value), placeholder: '0.00' });

/** Number from a money input, or null when empty / not a valid non-negative amount. */
export function moneyValue(input) {
    const s = input.value.replace(/,/g, '').trim();
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    return Number(s);
}

export function monthPicker(month, onChange) {
    let cur = { ...month };
    const lab = h('span', { class: 'mx-3 fw-semibold text-center', style: 'min-width:9rem' }, M.label(cur));
    const go = (n) => { cur = M.shiftMonth(cur, n); lab.textContent = M.label(cur); onChange({ ...cur }); };
    return h('div', { class: 'd-inline-flex align-items-center' },
        h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', 'aria-label': 'Previous month', onclick: () => go(-1) }, h('i', { class: 'bi bi-chevron-left' })),
        lab,
        h('button', { type: 'button', class: 'btn btn-outline-secondary btn-sm', 'aria-label': 'Next month', onclick: () => go(1) }, h('i', { class: 'bi bi-chevron-right' })));
}

// ---------- Laravel components ----------

export const pageHeader = (title, subtitle, ...actions) => h('div', { class: 'gradient-header mb-4 d-flex flex-wrap justify-content-between align-items-center gap-2' },
    h('div', null, h('h2', { class: 'mb-1' }, title), subtitle ? h('div', { class: 'text-muted small' }, subtitle) : null),
    actions.length ? h('div', { class: 'd-flex gap-2 no-print' }, actions) : null);

export const statCard = (label, value, icon, grad = 1, id) => h('div', { class: 'col-sm-6 col-lg-3' },
    h('div', { class: `stat-card grad-${grad}` }, h('div', { class: 'd-flex justify-content-between align-items-start' },
        h('div', null, h('div', { class: 'small opacity-75' }, label), h('div', { class: 'fs-4 fw-bold', id }, value)),
        h('div', { class: 'stat-icon' }, h('i', { class: `bi ${icon}`, 'aria-hidden': 'true' })))));

export const reportNav = (route) => h('nav', { class: 'd-flex gap-2 report-nav mb-4 no-print', 'aria-label': 'Reports' },
    reportLinks().map((l) => h('a', { href: hrefOf(l), class: `btn btn-sm ${isActive(l, route) ? 'btn-primary' : 'btn-outline-secondary'}`, 'aria-current': isActive(l, route) ? 'page' : null },
        h('i', { class: `bi ${l.icon}`, 'aria-hidden': 'true' }), ` ${l.label}`)));

export function dateRangeFilter({ from, to, mode, today = M.today(), min = null, note, actions = [], onApply } = {}) {
    const sid = nextId('start'), eid = nextId('end');
    const start = h('input', { type: 'date', id: sid, class: 'form-control', value: from || '', min, max: today });
    const end = h('input', { type: 'date', id: eid, class: 'form-control', value: to || '', min, max: today });
    const apply = (r) => onApply && onApply(r);
    return h('div', { class: 'card mb-4 no-print date-range-filter' }, h('div', { class: 'card-body' },
        h('form', { class: 'row g-2 align-items-end', onsubmit: (e) => { e.preventDefault(); if (start.value && end.value && start.value <= end.value) apply({ from: start.value, to: end.value }); } },
            h('div', { class: 'col-6 col-md-3' }, h('label', { for: sid, class: 'form-label small mb-1' }, 'Start date'), start),
            h('div', { class: 'col-6 col-md-3' }, h('label', { for: eid, class: 'form-label small mb-1' }, 'End date'), end),
            h('div', { class: 'col-12 col-md-6 d-flex flex-wrap gap-2 justify-content-md-end' },
                h('button', { type: 'submit', class: 'btn btn-primary flex-fill flex-md-grow-0' }, h('i', { class: 'bi bi-funnel', 'aria-hidden': 'true' }), ' Apply'),
                h('button', { type: 'button', class: 'btn btn-outline-danger flex-fill flex-md-grow-0', onclick: () => apply(null) }, h('i', { class: 'bi bi-arrow-counterclockwise', 'aria-hidden': 'true' }), ' Reset'),
                actions),
            h('div', { class: 'col-12' }, h('div', { class: 'd-flex gap-2 report-nav mb-0 pb-1', role: 'group', 'aria-label': 'Quick date ranges' },
                presets(mode, today, min).map((p) => {
                    const on = p.from === from && p.to === to;
                    return h('button', { type: 'button', class: `btn btn-sm rounded-pill ${on ? 'btn-primary' : 'btn-outline-secondary'}`, 'aria-pressed': on ? 'true' : 'false', onclick: () => apply({ from: p.from, to: p.to }) }, p.label);
                }))),
            note ? h('div', { class: 'col-12' }, h('div', { class: 'small text-muted' }, note)) : null)));
}

export function budgetProgress({ rows, limit, monthLabel = '', href = '#/budgets' } = {}) {
    const shown = limit ? rows.slice(0, limit) : rows;
    return h('div', { class: 'card h-100' },
        h('div', { class: 'card-header d-flex align-items-center justify-content-between' },
            h('span', null, h('i', { class: 'bi bi-bullseye me-1', 'aria-hidden': 'true' }), ` Budgets${monthLabel ? ` · ${monthLabel}` : ''}`),
            h('a', { href, class: 'small fw-normal' }, 'Manage budgets')),
        h('div', { class: 'card-body' },
            shown.length ? shown.map((r) => {
                const pct = Math.min(r.percent, 100);
                return h('div', { class: 'budget-row' },
                    h('div', { class: 'd-flex justify-content-between small mb-1 gap-2' }, h('span', { class: 'fw-semibold text-truncate' }, r.name),
                        h('span', { class: 'text-nowrap text-muted' }, `${Math.round(r.spent).toLocaleString('en-US')} / ${Math.round(r.budget).toLocaleString('en-US')}`)),
                    h('div', { class: 'progress', role: 'progressbar', 'aria-label': `${r.name} budget used`, 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 },
                        h('div', { class: `progress-bar ${barClass(r.percent)}`, style: `width:${pct}%` })),
                    h('div', { class: `small mt-1 ${r.remaining < 0 ? 'text-danger' : 'text-muted'}` },
                        r.remaining < 0 ? `${(-r.remaining).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} over` : `${r.remaining.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} left`));
            }) : h('div', { class: 'text-center text-muted small py-2' }, 'No budgets yet. Add a monthly budget to an expense category to track it here.',
                h('div', { class: 'mt-2' }, h('a', { href, class: 'btn btn-sm btn-outline-primary' }, 'Set a budget'))),
            limit && rows.length > limit ? h('a', { href, class: 'd-block text-center small mt-3' }, `View all ${rows.length} budgets`) : null));
}

export const placeholderCard = (title, note = 'Available after the data stage.') => h('div', { class: 'card h-100' },
    h('div', { class: 'card-header' }, title),
    h('div', { class: 'card-body text-center text-muted small py-4' }, h('i', { class: 'bi bi-hourglass-split fs-3 d-block mb-2', 'aria-hidden': 'true' }), note));

export const comingSoon = (title) => h('div', null,
    h('div', { class: 'gradient-header mb-4' }, h('h2', { class: 'mb-1' }, title), h('div', { class: 'text-muted small' }, 'This page is not built in the Firebase app yet.')),
    h('div', { class: 'card' }, h('div', { class: 'card-body text-center text-muted py-5' },
        h('i', { class: 'bi bi-hourglass-split fs-1 d-block mb-3', 'aria-hidden': 'true' }), h('h3', { class: 'h5' }, 'Coming soon'),
        h('p', { class: 'mb-3' }, 'It will show up here once its data has been moved over.'), h('a', { href: '#/dashboard', class: 'btn btn-outline-primary' }, 'Back to the dashboard'))));

export const setTitle = (t) => { document.title = t ? `${t} · Personal Cost` : 'Personal Cost Management'; };

// ---------- pinned CDN libraries, loaded on first use ----------

export const CDN = {
    chart: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js',
    sdt: 'https://cdn.jsdelivr.net/npm/simple-datatables@9.0.3/dist/umd/simple-datatables.min.js',
    sdtCss: 'https://cdn.jsdelivr.net/npm/simple-datatables@9.0.3/dist/style.min.css',
};
const loading = new Map();
function loadOnce(url, make) {
    if (!loading.has(url)) {
        loading.set(url, new Promise((ok, fail) => {
            const el = make(url);
            el.onload = ok;
            el.onerror = () => { loading.delete(url); el.remove(); fail(new Error('Could not load a library. Check your internet connection.')); };
            document.head.append(el);
        }));
    }
    return loading.get(url);
}
const script = (url) => loadOnce(url, (src) => h('script', { src, crossorigin: 'anonymous' }));
const style = (url) => loadOnce(url, (href) => h('link', { rel: 'stylesheet', href }));

export async function dataTable(tableEl, opts = {}) {
    await Promise.all([script(CDN.sdt), style(CDN.sdtCss)]);
    const o = { perPage: 25, perPageSelect: [10, 25, 50, 100], ...opts };
    // Filter row under the heading (js/table-filter.js); plain tables get it automatically.
    return new window.simpleDatatables.DataTable(tableEl, window.PCMTableFilter ? window.PCMTableFilter.dataTableOptions(tableEl, o) : o);
}

// Colours of the Laravel pages' charts (expenseCalculations/index.blade.php).
const PALETTE = ['255, 99, 132', '54, 162, 235', '255, 206, 86', '75, 192, 192', '153, 102, 255', '255, 159, 64'];
export const CHART_COLORS = {
    income: 'rgba(75, 192, 192, 0.8)', expense: 'rgba(255, 99, 132, 0.8)', net: 'rgba(54, 162, 235, 0.8)',
    palette: (i, a = 0.8) => `rgba(${PALETTE[i % PALETTE.length]}, ${a})`,
};

function themeCharts() {
    const C = window.Chart;
    if (!C) return;
    const dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';
    C.defaults.color = dark ? '#cbd5e1' : '#475569';
    C.defaults.borderColor = dark ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.08)';
    C.defaults.font.family = "'Poppins', system-ui, sans-serif";
    Object.values(C.instances || {}).forEach((c) => c.update('none'));
}
if (typeof document !== 'undefined') document.addEventListener('pcm:theme', themeCharts); // guard: tests import this file in node

export async function chart(canvas, config) {
    await script(CDN.chart);
    themeCharts();
    return new window.Chart(canvas, { ...config, options: { responsive: true, maintainAspectRatio: false, ...(config.options || {}) } });
}
