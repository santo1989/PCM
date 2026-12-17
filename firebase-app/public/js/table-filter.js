/*
 * Filter row under every table heading: one input per column, rows filter as you type.
 * Shared by the Laravel app (public/js/table-filter.js) and the Firebase app (firebase-app/public/js/table-filter.js): keep both copies identical.
 *
 * - Plain tables (<table> with <thead> and at least 2 body rows) get the row automatically, also tables added later.
 * - simple-datatables tables can't be changed from outside (they redraw their DOM), so they get the row from the library
 *   itself: pass PCMTableFilter.dataTableOptions(tableEl, options) when creating them. Their filter searches every page.
 * - Opt out with class "no-filter" on the table.
 * Typing: words must all appear in the cell ("city bank"); ">5000", "<=100", "=0" compare numbers ("Tk 1,500.00" -> 1500).
 */
(function (root) {
    'use strict';

    var ROW = 'pcm-filter-row';

    /** Number in a cell's text, or null: "Tk -1,500.50" -> -1500.5. */
    function toNumber(text) {
        var m = String(text).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
        return m ? parseFloat(m[0]) : null;
    }

    /** Pure: does a cell's text pass one filter value? */
    function matches(cellText, filter) {
        var f = String(filter).trim().toLowerCase();
        if (!f) return true;
        var op = f.match(/^(>=|<=|>|<|=)\s*(-?[\d,]*\.?\d+)$/);
        if (op) {
            var n = toNumber(cellText), v = parseFloat(op[2].replace(/,/g, ''));
            if (n === null) return false;
            return { '>': n > v, '<': n < v, '>=': n >= v, '<=': n <= v, '=': n === v }[op[1]];
        }
        var text = String(cellText).toLowerCase();
        return f.split(/\s+/).every(function (w) { return text.indexOf(w) !== -1; });
    }

    if (typeof document === 'undefined') { root.PCMTableFilter = { matches: matches, toNumber: toNumber }; return; }

    function labelOf(th) { return (th.textContent || '').replace(/\s+/g, ' ').trim() || 'column'; }

    // ---------- plain tables ----------

    /** Body cells by column position, so a colspan cell covers each column it spans. */
    function cellsByColumn(tr) {
        var out = [];
        Array.prototype.forEach.call(tr.cells, function (td) {
            for (var i = 0; i < (td.colSpan || 1); i++) out.push(td);
        });
        return out;
    }

    function apply(table) {
        var inputs = table.tHead.querySelectorAll('.' + ROW + ' input');
        var filters = Array.prototype.map.call(inputs, function (i) { return { col: +i.dataset.col, value: i.value }; })
            .filter(function (f) { return f.value.trim(); });
        var shown = 0;
        Array.prototype.forEach.call(table.tBodies, function (tb) {
            Array.prototype.forEach.call(tb.rows, function (tr) {
                if (tr.classList.contains('pcm-filter-empty')) return;
                var cells = cellsByColumn(tr);
                var ok = filters.every(function (f) { return cells[f.col] && matches(cells[f.col].textContent, f.value); });
                tr.hidden = !ok;
                if (ok) shown++;
            });
        });
        var empty = table.querySelector('.pcm-filter-empty');
        if (filters.length && !shown) {
            if (!empty) {
                empty = document.createElement('tr');
                empty.className = 'pcm-filter-empty';
                var td = document.createElement('td');
                td.colSpan = inputs.length;
                td.className = 'text-center text-muted';
                td.textContent = 'No rows match the filter.';
                empty.appendChild(td);
                table.tBodies[0].appendChild(empty);
            }
        } else if (empty) {
            empty.remove();
        }
    }

    function enhance(table) {
        if (table.dataset.pcmFilter || table.classList.contains('no-filter') || !table.tHead || !table.tBodies.length) return;
        if (table.closest('.datatable-wrapper')) return; // the library draws these; see dataTableOptions
        var bodyRows = Array.prototype.reduce.call(table.tBodies, function (n, tb) { return n + tb.rows.length; }, 0);
        if (bodyRows < 2) return;
        var head = table.tHead.rows[table.tHead.rows.length - 1];
        if (!head) return;
        table.dataset.pcmFilter = '1';

        var row = document.createElement('tr');
        row.className = ROW;
        var col = 0;
        Array.prototype.forEach.call(head.cells, function (th) {
            var cell = document.createElement('th');
            cell.colSpan = th.colSpan || 1;
            var input = document.createElement('input');
            input.type = 'search';
            input.className = 'form-control form-control-sm';
            input.placeholder = 'Filter';
            input.dataset.col = col;
            input.setAttribute('aria-label', 'Filter ' + labelOf(th));
            cell.appendChild(input);
            row.appendChild(cell);
            col += th.colSpan || 1;
        });
        table.tHead.appendChild(row);

        var timer;
        row.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { apply(table); }, 80); });
        // Pages that redraw the body (Load more, refresh) keep the current filter.
        table._pcmObserver = new MutationObserver(function (list) {
            if (list.some(function (m) { return m.target !== table.tHead && !(m.target.closest && m.target.closest('.' + ROW)); })) apply(table);
        });
        table._pcmObserver.observe(table, { childList: true, subtree: true });
    }

    /** Undo the plain filter row before a table library takes the table over (it must see one heading row). */
    function release(table) {
        if (table._pcmObserver) table._pcmObserver.disconnect();
        Array.prototype.forEach.call(table.querySelectorAll('.' + ROW + ', .pcm-filter-empty'), function (r) { r.remove(); });
        Array.prototype.forEach.call(table.querySelectorAll('tbody tr[hidden]'), function (r) { r.hidden = false; });
        table.dataset.pcmFilter = 'library';
    }

    function scan(node) {
        if (node.nodeType !== 1) return;
        if (node.tagName === 'TABLE') enhance(node);
        Array.prototype.forEach.call(node.querySelectorAll('table'), enhance);
    }

    // ---------- simple-datatables ----------

    /** Options for new simpleDatatables.DataTable(table, ...): adds the filter row through the library's own column search. */
    function dataTableOptions(table, options) {
        if (table && table.nodeType === 1) release(table); else { options = table; }
        options = options || {};
        var own = options.tableRender;
        return Object.assign({}, options, {
            searchable: true,
            tableRender: function (data, vtable, type) {
                var t = own ? own(data, vtable, type) || vtable : vtable;
                if (type === 'print') return t;
                var thead = (t.childNodes || []).find(function (n) { return n.nodeName === 'THEAD'; });
                if (!thead) return t;
                var headRow = thead.childNodes[thead.childNodes.length - 1];
                var cols = 0;
                thead.childNodes = thead.childNodes.filter(function (n) { return !(n.attributes && n.attributes.class === ROW); });
                thead.childNodes.push({
                    nodeName: 'TR', attributes: { class: ROW },
                    childNodes: (headRow ? headRow.childNodes : []).map(function (th) {
                        var label = (th.childNodes || []).map(function textOf(n) { return n.data || (n.childNodes || []).map(textOf).join(''); }).join('').trim();
                        var index = th.attributes && th.attributes['data-index'] != null ? th.attributes['data-index'] : cols;
                        cols++;
                        return {
                            nodeName: 'TH', childNodes: [{
                                nodeName: 'INPUT', attributes: {
                                    type: 'search', class: 'datatable-input form-control form-control-sm', placeholder: 'Filter',
                                    'data-columns': '[' + index + ']', 'aria-label': 'Filter ' + (label || 'column'),
                                },
                            }],
                        };
                    }),
                });
                return t;
            },
        });
    }

    var css = document.createElement('style');
    css.textContent = '.' + ROW + ' th{padding:.25rem!important;font-weight:normal}.' + ROW + ' input{min-width:4.5rem}' +
        '@media print{.' + ROW + '{display:none!important}}.pcm-exporting .' + ROW + '{display:none!important}';
    document.head.appendChild(css);

    function start() {
        scan(document.body);
        new MutationObserver(function (list) {
            list.forEach(function (m) { Array.prototype.forEach.call(m.addedNodes, scan); });
        }).observe(document.body, { childList: true, subtree: true });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

    root.PCMTableFilter = { matches: matches, toNumber: toNumber, enhance: enhance, release: release, dataTableOptions: dataTableOptions };
})(typeof window !== 'undefined' ? window : globalThis);
