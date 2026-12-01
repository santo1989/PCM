/* Planner Buddy chat panel. Everything is written with textContent: answers and entry names are never HTML. */
(function () {
    var panel = document.getElementById('buddyPanel');
    if (!panel) return;
    var log = document.getElementById('buddyLog'), form = document.getElementById('buddyForm'), input = document.getElementById('buddyInput');
    var chips = document.getElementById('buddyChips'), priv = document.getElementById('buddyPrivate');
    var token = document.querySelector('meta[name="csrf-token"]').content;
    var loaded = false, busy = false;

    try { priv.checked = localStorage.getItem('pcm-buddy-private') === '1'; } catch (e) {}
    priv.addEventListener('change', function () { try { localStorage.setItem('pcm-buddy-private', priv.checked ? '1' : '0'); } catch (e) {} });

    function el(tag, cls, text) {
        var n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text !== undefined) n.textContent = text;
        return n;
    }

    function call(url, method, body) {
        return fetch(url, { method: method, headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'X-CSRF-TOKEN': token }, body: body ? JSON.stringify(body) : undefined })
            .then(function (r) {
                if (r.ok) return r.json();
                throw new Error(r.status === 429 ? 'Too many questions at once. Wait a minute.' : (r.status === 419 || r.status === 401) ? 'Your session ended. Reload the page.' : 'Something went wrong. Try again.');
            });
    }

    function table(t) {
        var wrap = el('div', 'table-responsive mt-2'), tb = el('table', 'table table-sm small mb-0'), tr = el('tr');
        t[0].forEach(function (h) { tr.appendChild(el('th', '', h)); });
        tb.appendChild(el('thead')).appendChild(tr);
        var body = tb.appendChild(el('tbody'));
        t[1].forEach(function (row) {
            var r = body.appendChild(el('tr'));
            row.forEach(function (c) { r.appendChild(el('td', '', c)); });
        });
        wrap.appendChild(tb);
        return wrap;
    }

    function rating(m) {
        var box = el('span', 'ms-2');
        [[1, 'bi-hand-thumbs-up', 'Helpful'], [-1, 'bi-hand-thumbs-down', 'Not helpful']].forEach(function (x) {
            var b = el('button', 'btn btn-link btn-sm p-0 me-1 ' + (m.rating === x[0] ? 'text-primary' : 'text-muted'));
            b.type = 'button';
            b.title = x[2];
            b.setAttribute('aria-label', x[2]);
            b.appendChild(el('i', 'bi ' + x[1]));
            b.addEventListener('click', function () {
                call(panel.dataset.rate + '/' + m.id + '/rate', 'POST', { rating: x[0] }).then(function () {
                    box.querySelectorAll('button').forEach(function (o) { o.classList.replace('text-primary', 'text-muted'); });
                    b.classList.replace('text-muted', 'text-primary');
                }).catch(function () {});
            });
            box.appendChild(b);
        });
        return box;
    }

    function bubble(m) {
        var mine = m.role === 'user';
        var row = el('div', 'd-flex mb-2 ' + (mine ? 'justify-content-end' : ''));
        var b = el('div', 'rounded-3 px-3 py-2 ' + (mine ? 'text-bg-primary' : 'bg-body-tertiary border'));
        b.style.maxWidth = mine ? '85%' : '100%';
        b.appendChild(el('div', 'buddy-text', m.text));
        (m.tables || []).forEach(function (t) { b.appendChild(table(t)); });
        if (!mine) {
            (m.links || []).forEach(function (l) {
                var a = el('a', 'btn btn-outline-secondary btn-sm mt-2 me-1', l[0]);
                // Only pages of this app.
                if (new URL(l[1], location.href).protocol.indexOf('http') === 0) a.href = l[1];
                b.appendChild(a);
            });
            if (m.id) {
                var foot = el('div', 'small text-muted mt-1', m.source === 'gemini' ? 'Free AI · numbers checked' : 'Answered on this server');
                foot.appendChild(rating(m));
                b.appendChild(foot);
            }
        }
        row.appendChild(b);
        log.appendChild(row);
        log.scrollTop = log.scrollHeight;
        return row;
    }

    function suggest(list) {
        chips.replaceChildren();
        (list || []).forEach(function (s) {
            var c = el('button', 'btn btn-outline-primary btn-sm rounded-pill', s);
            c.type = 'button';
            c.addEventListener('click', function () { ask(s); });
            chips.appendChild(c);
        });
    }

    function ask(q) {
        q = q.trim();
        if (!q || busy) return;
        busy = true;
        input.value = '';
        suggest([]);
        bubble({ role: 'user', text: q });
        var wait = bubble({ role: 'buddy', text: 'Thinking…' });
        call(panel.dataset.ask, 'POST', { question: q, private: priv.checked })
            .then(function (a) { wait.remove(); a.role = 'buddy'; bubble(a); suggest(a.choices); })
            .catch(function (e) { wait.remove(); bubble({ role: 'buddy', text: e.message }); input.value = q; })
            .then(function () { busy = false; input.focus(); });
    }

    function open() {
        call(panel.dataset.url, 'GET').then(function (d) {
            loaded = true;
            log.replaceChildren();
            d.messages.forEach(bubble);
            bubble({ role: 'buddy', text: ['Hi! Ask me about your money, your plans or how this app works.'].concat(d.brief, d.ai ? [] : ['The free AI is off, so I answer with my own rules.']).join('\n') });
            suggest(d.suggestions);
        }).catch(function (e) { log.replaceChildren(); bubble({ role: 'buddy', text: e.message }); });
    }

    panel.addEventListener('shown.bs.offcanvas', function () { if (!loaded) open(); input.focus(); });
    form.addEventListener('submit', function (e) { e.preventDefault(); ask(input.value); });
    document.getElementById('buddyClear').addEventListener('click', function () {
        if (window.confirm('Delete this conversation and its ratings? What you asked me to remember stays.')) call(panel.dataset.clear, 'DELETE').then(open).catch(function () {});
    });
})();
