// Upload stock documents (stocks/upload.blade.php): Gemini reads broker PDFs in the browser, arithmetic checks, review list, save ticked items.
import { h, spinner, alertBox, confirmModal, toast } from '../ui.js';
import * as S from '../data/stocks.js';
import { geminiKey } from '../data/prefs.js';
import { DEFAULT_MODEL } from '../ai/explain.js';
import { compute } from '../engine/stocks.js';
import { PROMPT, parseReply, normalize, plan, tradesFrom, answerError } from '../engine/stock-docs.js';

const MAX_FILES = 6, MAX_BYTES = 5 * 1024 * 1024, MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

/** One file -> checked document. Throws Error with a message for the owner. */
export async function readFile(file, key, model, today, fetchImpl = fetch) {
    const mime = MIME[file.name.split('.').pop().toLowerCase()];
    if (!mime) throw new Error('Only PDF, JPG or PNG files can be read.');
    if (file.size > MAX_BYTES) throw new Error('The file is bigger than 5 MB.');
    let text;
    for (let i = 0; i < 3 && text === undefined; i++) {
        if (i) await new Promise((r) => setTimeout(r, 1500));
        try {
            const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
                body: JSON.stringify({ contents: [{ parts: [{ inlineData: { mimeType: mime, data: b64(await file.arrayBuffer()) } }, { text: PROMPT }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json' } }) });
            if (!r.ok) throw new Error('busy');
            text = String((await r.json())?.candidates?.[0]?.content?.parts?.[0]?.text ?? '');
        } catch { /* retry; never log: the request holds the document */ }
    }
    if (text === undefined) throw new Error('The AI could not be reached or is busy. Try again in a minute.');
    return normalize(parseReply(text), today);
}

export async function render(el, ctx) {
    const { M, settings } = ctx;
    const today = M.today();
    let docs = [], errors = [], st = null, inputs = {}, busy = false;
    const key = await geminiKey().catch(() => null), model = settings?.aiModel || DEFAULT_MODEL;
    const out = h('div');
    const fileIn = h('input', { type: 'file', id: 'up_files', multiple: true, accept: '.pdf,.jpg,.jpeg,.png', class: 'form-control', style: 'max-width:32rem' });
    const readBtn = h('button', { type: 'button', class: 'btn btn-primary', disabled: !key, onclick: read }, h('i', { class: 'bi bi-file-earmark-arrow-up' }), ' Read with AI');

    el.append(h('div', { class: 'd-flex flex-wrap align-items-center justify-content-between gap-2 mb-3' },
        h('div', null, h('h2', { class: 'h4 mb-0' }, 'Upload stock documents'), h('div', { class: 'text-muted small' }, 'Trade confirmations and portfolio statements. Nothing is saved until you review it.')),
        h('a', { href: '#/stocks', class: 'btn btn-outline-dark btn-sm' }, h('i', { class: 'bi bi-arrow-left' }), ' Portfolio')),
        h('div', { class: 'card mb-3' }, h('div', { class: 'card-body' }, h('label', { class: 'form-label', for: 'up_files' }, `PDF or photo, up to ${MAX_FILES} files of 5 MB`), h('div', { class: 'd-flex flex-wrap gap-2' }, fileIn, readBtn),
            h('div', { class: 'form-text' }, 'The whole file, including your name and BO ID, is sent to Google Gemini to be read, straight from this browser with your own key. This app does not keep the file.'),
            key ? null : alertBox('Add your Gemini key in Settings first: reading documents needs it.', 'warning'))), out);

    async function read() {
        const files = [...fileIn.files];
        if (!files.length) return toast('Choose at least one file.', 'warning');
        if (files.length > MAX_FILES) return toast(`At most ${MAX_FILES} files.`, 'warning');
        if (busy) return; busy = true; readBtn.disabled = true; readBtn.textContent = 'Reading… up to a minute per file';
        docs = []; errors = [];
        for (const f of files) {
            const name = f.name.replace(/[<>&"]/g, '').slice(0, 100);
            try { docs.push({ ...(await readFile(f, key, model, today)), file: name }); } catch (e) { errors.push(`${name}: ${e.message}`); }
        }
        busy = false; readBtn.disabled = false; readBtn.replaceChildren(h('i', { class: 'bi bi-file-earmark-arrow-up' }), ' Read with AI');
        await show();
    }

    async function show(messages = []) {
        out.replaceChildren(spinner());
        st = { ...(await S.load()), today };
        const pl = plan(docs, st);
        inputs = {};
        const nodes = [...messages.map((m) => alertBox(m, 'success')), ...errors.map((e) => alertBox(e, 'danger'))];
        if (docs.length) {
            nodes.push(h('p', { class: 'small text-muted mb-2' }, 'Read: ', docs.map((d) => `${d.file} (${d.type === 'portfolio' ? `portfolio, printed ${d.printed_at}` : `trades of ${d.from}${d.to !== d.from ? ` to ${d.to}` : ''}`})`).join(', ')));
            pl.notes.forEach((x) => nodes.push(alertBox(x, 'info')));
            const cards = Object.entries(pl.items).map(([k, it]) => {
                if (it.done) return h('div', { class: 'card mb-2' }, h('div', { class: 'card-body py-2' }, h('span', { class: 'badge text-bg-success' }, 'Already saved'), ' ', h('span', { class: 'fw-semibold' }, it.title), h('div', { class: 'small text-muted' }, it.detail)));
                const box = h('input', { type: 'checkbox', class: 'form-check-input', id: `it_${k}`, checked: it.checked });
                const fs = {};
                inputs[k] = { box, fs, it };
                const fields = it.fields.map((f) => {
                    const id = `f_${k}_${f.name}`;
                    const c = f.type === 'select' ? h('select', { id, class: 'form-select form-select-sm' }, [...(('' in f.options) ? [] : [h('option', { value: '' }, 'Choose…')]), ...Object.entries(f.options).map(([v, l]) => h('option', { value: v, selected: String(f.value ?? '') === v }, l))])
                        : h('input', { id, type: f.type, value: f.value ?? '', class: 'form-control form-control-sm', step: f.type === 'number' ? 'any' : null, min: f.min, max: f.max });
                    fs[f.name] = c;
                    return h('div', { class: 'col-6 col-md-3' }, h('label', { class: 'form-label small mb-0', for: id }, f.label), c);
                });
                return h('div', { class: 'card mb-2' }, h('div', { class: 'card-body py-2' }, h('div', { class: 'form-check' }, box, h('label', { class: 'form-check-label fw-semibold', for: `it_${k}` }, it.title)),
                    h('div', { class: 'small text-muted' }, it.detail), it.warning ? h('div', { class: 'small text-warning-emphasis fw-semibold' }, h('i', { class: 'bi bi-question-circle' }), ` ${it.warning}`) : null, fields.length ? h('div', { class: 'row g-2 mt-1' }, fields) : null));
            });
            nodes.push(h('div', null, cards));
            nodes.push(Object.values(pl.items).some((i) => !i.done) ? h('button', { type: 'button', class: 'btn btn-success mb-3', onclick: () => save(pl) }, h('i', { class: 'bi bi-check-lg' }), ' Save ticked items') : alertBox('Everything in these documents is already in the app.', 'success'));
            if (pl.checks.length) nodes.push(h('div', { class: 'card' }, h('div', { class: 'card-header' }, 'Check against the statement ', h('span', { class: 'small text-muted' }, '(including the new trades ticked by default)')),
                h('div', { class: 'table-responsive' }, h('table', { class: 'table table-sm mb-0' }, h('thead', { class: 'table-light' }, h('tr', null, h('th', null, 'Figure'), h('th', { class: 'text-end' }, 'Statement'), h('th', { class: 'text-end' }, 'App'), h('th'))),
                    h('tbody', null, pl.checks.map((c) => h('tr', null, h('td', null, c.label), h('td', { class: 'text-end' }, c.statement.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })), h('td', { class: 'text-end' }, c.app.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })),
                        h('td', null, h('span', { class: `badge ${c.ok ? 'text-bg-success' : 'text-bg-danger'}` }, c.ok ? 'Match' : 'Different')))))))));
        }
        out.replaceChildren(...nodes);
    }

    async function save(pl) {
        const answers = {};
        for (const [k, { box, fs, it }] of Object.entries(inputs)) {
            if (!box.checked) continue;
            answers[k] = { save: true, ...Object.fromEntries(Object.entries(fs).map(([n, c]) => [n, c.value.trim()])) };
            const bad = answerError(it, answers[k], today);
            if (bad) return toast(bad, 'warning');
        }
        const keys = Object.keys(answers);
        if (!keys.length) return toast('Nothing new was ticked, so nothing was saved.', 'info');
        const fresh = { ...(await S.load()), today };       // plan again on the data as it is now, so nothing is saved twice
        const now = plan(docs, fresh).items;
        const todo = keys.filter((k) => now[k] && !now[k].done);
        if (!todo.length) return show(['Everything ticked was already saved.']);
        const oversold = compute([...fresh.trades, ...tradesFrom(Object.fromEntries(todo.map((k) => [k, now[k]])), Object.fromEntries(todo.map((k) => [k, answers[k]])))], fresh.symbols, fresh.cash, fresh.dividends, today).oversold[0];
        if (oversold) return toast(`On ${oversold.date} only ${oversold.held} ${oversold.symbol} shares were held, so ${oversold.qty} cannot be sold then. Upload the missing buy first.`, 'danger');
        if (!(await confirmModal(h('div', null, h('p', null, `Save ${todo.length} item(s) to your data?`), h('ul', { class: 'small mb-0' }, todo.map((k) => h('li', null, now[k].title)))), { title: 'Save ticked items', ok: 'Save' }))) return;
        const saved = [];
        try {
            for (const k of todo) { await apply(now[k], answers[k], fresh); saved.push(now[k].title); }
        } catch (e) { toast(`${e.message}${saved.length ? ` (already saved: ${saved.join('; ')})` : ''}`, 'danger'); await show(saved.length ? [`Saved before the problem: ${saved.join('; ')}.`] : []); return; }
        if (saved.length) { await S.syncUnrealized(today).catch(() => {}); ctx.refreshShell?.(); }
        toast('Saved', 'success');
        await show([`Saved: ${saved.join('; ')}.`]);
    }

    // Writes one item through data/stocks.js. Not all-or-nothing (Firestore): the oversold check ran first; a failure names what was saved.
    async function apply(it, a, fresh) {
        const d = it.data;
        switch (it.kind) {
            case 'trade': return S.saveTrade({ date: a.date, side: d.side, symbol: d.symbol, market: a.market, qty: d.qty, rate: d.rate, commission: d.commission, note: `Confirmation ${d.no}`.trim(), lotId: a.lot_id || null, category: a.category });
            case 'prices': return S.updatePrices(d.prices, d.date);
            case 'category': return S.saveSymbol({ ...fresh.symbols[d.symbol], category: d.category });
            case 'dividend': return S.saveDividend({ symbol: a.symbol, boAccount: d.bank ? 'Other than LBSL (paid to bank)' : 'LBSL', recordDate: d.record_date, percent: Math.round(d.amount / d.qty * 100 / 10 * 100) / 100, qty: d.qty, gross: d.amount, tax: 0, receivedDate: null });
            case 'received': {
                const row = fresh.dividends.find((x) => x.id === d.id); if (!row) throw new Error(`${it.title}: dividend not found.`);
                if (Number(a.net) > row.gross + 0.005) throw new Error(`${it.title}: the amount received is more than the dividend.`);
                const { id, ...rest } = row;
                return S.saveDividend({ ...rest, id, tax: Math.round((row.gross - Number(a.net)) * 100) / 100, receivedDate: a.date, boAccount: 'LBSL' });
            }
            case 'cash': return S.saveCash({ date: a.date, type: d.type, amount: d.amount, particulars: a.particulars });
        }
    }
    await show();
}
