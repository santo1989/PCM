// App entry: sign-in gate, hash router (views/<route>.js loaded lazily, "Coming soon" when the file does not exist yet),
// and the shell (js/shell/shell.js). Pages are described in the header comment of ui.js.
import * as M from './model.js';
import { h, toast, spinner, field, comingSoon, setTitle } from './ui.js';
import { friendlyError, parseHash } from './logic.js';
import { titleOf } from './nav.js';
import * as shell from './shell/shell.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
window.pcmToast = toast; // used by page-export.js

const syncOnline = () => { $('offline').hidden = navigator.onLine; };
addEventListener('online', syncOnline); addEventListener('offline', syncOnline); syncOnline();

addEventListener('unhandledrejection', (e) => { e.preventDefault(); toast(friendlyError(e.reason), 'danger'); });
addEventListener('error', (e) => toast(friendlyError(e.error || e), 'danger'));

let db = null, user = null, token = 0;
const ctx = { M, navigate: (hash) => { location.hash = hash; }, toast, noteEntries: shell.noteEntries, refreshShell: () => shell.refresh(true) };

function loginForm() {
    const email = h('input', { type: 'email', class: 'form-control', autocomplete: 'username', required: true });
    const pass = h('input', { type: 'password', class: 'form-control', autocomplete: 'current-password', required: true });
    const msg = h('div', { class: 'alert alert-danger py-2', hidden: true, role: 'alert' });
    const go = h('button', { type: 'submit', class: 'btn btn-primary w-100' }, 'Sign in');
    const say = (t, kind = 'danger') => { msg.textContent = t; msg.className = `alert alert-${kind} py-2`; msg.hidden = !t; };
    const form = h('form', { class: 'card card-body login-card', novalidate: true },
        h('h1', { class: 'h4 mb-3 text-center' }, h('span', { class: 'app-brand-mark d-inline-grid me-2 align-middle' }, h('i', { class: 'bi bi-wallet2' })), 'Personal Cost'),
        msg, field('Email', email), field('Password', pass), go,
        h('button', { type: 'button', class: 'btn btn-link mt-2', onclick: async () => {
            if (!email.value.trim()) return say('Type your email first, then press "Forgot password".');
            try { await db.resetPassword(email.value.trim()); say('If that email has an account, a reset link is on its way.', 'success'); } catch (e) { say(friendlyError(e)); }
        } }, 'Forgot password?'));
    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        say(''); go.disabled = true;
        try { await db.signIn(email.value.trim(), pass.value); } catch (e) { say(friendlyError(e)); go.disabled = false; }
    });
    setTitle('Sign in');
    view.replaceChildren(form);
    email.focus();
}

/** The view module, or null when js/views/<name>.js does not exist (hosting answers a missing file with index.html). */
async function loadView(name) {
    try { return await import(`./views/${name}.js`); } catch (e) {
        const r = await fetch(`js/views/${name}.js`, { method: 'HEAD' }).catch(() => null);
        if (r && (r.status === 404 || /html/i.test(r.headers.get('content-type') || ''))) return null;
        throw e;
    }
}

async function route() {
    if (!user) return;
    const { name, params } = parseHash(location.hash), mine = ++token, title = titleOf(name);
    shell.setRoute(name, title);
    setTitle(title);
    view.replaceChildren(spinner());
    try {
        const mod = await loadView(name);
        const el = h('div');
        if (mod) await mod.render(el, { ...ctx, db, params, settings: await db.settings() }); else el.append(comingSoon(title));
        if (mine !== token) return; // user navigated on meanwhile
        view.replaceChildren(el);
        window.PCMExport?.attach(el.querySelector('[data-export-region]'));
        view.focus({ preventScroll: true });
        scrollTo(0, 0);
        shell.refresh();
    } catch (e) {
        if (mine !== token) return;
        console.error(e);
        view.replaceChildren(h('div', { class: 'alert alert-danger' }, friendlyError(e)));
        toast(friendlyError(e), 'danger');
    }
}

addEventListener('hashchange', route);

try {
    db = await import('./db.js');
    shell.wireOnce({ signOut: () => db.signOut() });
    db.onUser((u) => {
        user = u;
        shell.setUser(u);
        if (!u) { token++; return loginForm(); }
        shell.mountShell({ db, rerender: route });
        route();
    });
} catch (e) {
    console.error(e);
    view.replaceChildren(h('div', { class: 'alert alert-danger m-3' }, 'The app could not start. Check your internet connection and that js/config.js has your Firebase settings.'));
}
