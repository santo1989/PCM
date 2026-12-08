// Port of app/Services/Buddy/Nlp.php: English / Banglish / Bangla words -> tokens, date range, amount, category, intent. Pure.
// period(text, { mode, today }) uses the month method. Intent = nearest known question (TF-IDF cosine); rated answers add examples.
import * as M from '../model.js';
import { addDays, addMonths } from '../engine/ventures.js';

const SAME = {
    spent: 'spend', spending: 'spend', expense: 'spend', cost: 'spend', khoroch: 'spend', kharach: 'spend', 'খরচ': 'spend', 'ব্যয়': 'spend',
    earn: 'income', earned: 'income', earning: 'income', salary: 'income', beton: 'income', ay: 'income', 'আয়': 'income', 'বেতন': 'income',
    balances: 'balance', cash: 'balance', account: 'balance', bank: 'balance', joma: 'balance', 'জমা': 'balance', 'ব্যালেন্স': 'balance',
    budgets: 'budget', 'বাজেট': 'budget', limit: 'budget', suggested: 'suggest', suggestion: 'suggest', recommend: 'suggest', recommended: 'suggest',
    share: 'stock', dse: 'stock', portfolio: 'stock', 'শেয়ার': 'stock', predict: 'forecast', prediction: 'forecast', expected: 'forecast',
    versus: 'compare', vs: 'compare', difference: 'compare', compared: 'compare', comparison: 'compare', tulona: 'compare', 'তুলনা': 'compare',
    bills: 'bill', upcoming: 'due', payable: 'due', pending: 'due', purchase: 'buy', kinsi: 'buy', kinbo: 'buy', 'কিনব': 'buy', bought: 'buy',
    saving: 'save', savings: 'save', shonchoy: 'save', 'সঞ্চয়': 'save', reduce: 'cut', less: 'cut', komabo: 'cut', 'কমাব': 'cut', tips: 'advice', advise: 'advice', poramorsho: 'advice', 'পরামর্শ': 'advice',
    koto: 'how', 'কত': 'how', taka: 'tk', 'টাকা': 'tk', pattern: 'habit', behaviour: 'habit', behavior: 'habit', 'অভ্যাস': 'habit', transactions: 'transaction', entries: 'transaction', entry: 'transaction',
};
const STOP = ['the', 'a', 'an', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'i', 'my', 'me', 'we', 'of', 'in', 'on', 'for', 'to', 'at', 'by', 'and', 'or', 'it', 'its', 'this', 'that', 'much', 'many', 'please', 'can', 'you', 'have', 'has', 'had', 'with', 'from', 'amar', 'ami', 'koro', 'korechi', 'আমার', 'আমি', 'ki', 'কি', 'tk', 'hoyeche', 'হয়েছে'];
const MONTHS = { january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12, jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
export const EXAMPLES = {
    spending: ['how much did i spend', 'total spending by category', 'where did my money go', 'spend on food', 'top spend category', 'koto khoroch hoyeche', 'biggest spend'],
    income: ['how much did i earn', 'total income', 'my income sources', 'salary received', 'income by category'],
    transactions: ['show transactions', 'list transaction entries', 'find entry named', 'largest transaction', 'what did i buy', 'search transactions'],
    balances: ['what is my balance', 'how much cash do i have', 'account balances', 'money in city bank', 'bank balance', 'how much money left', 'loan credit card dps balance'],
    budget: ['budget status', 'am i over budget', 'budget vs actual', 'how much budget left', 'which category over budget'],
    suggest_budget: ['suggest a budget', 'suggested budget next month', 'what should my budget be', 'recommend budget'],
    compare: ['compare with last month', 'difference between months', 'did i spend more than before', 'compare spending this year and last year'],
    forecast: ['forecast next month', 'predict my spending', 'what will i spend', 'expected income and spending ahead'],
    stocks: ['how are my stocks', 'stock portfolio', 'stock profit loss', 'my shares value', 'holdings', 'dividend receivable', 'dse portfolio gain'],
    bills: ['what bills are due', 'upcoming payments', 'recurring payment', 'invoices unpaid', 'who owes me', 'due bill'],
    afford: ['can i afford to buy', 'can i buy a phone for', 'should i buy', 'is it ok to spend amount on a purchase'],
    plan: ['make a plan', 'plan my month', 'how can i save', 'save money plan', 'how to cut spend', 'give me advice', 'savings goal', 'help me save amount in months', 'financial health'],
    habits: ['my spending habits', 'spending pattern', 'which day do i spend most', 'how do i behave with money', 'weekday habit'],
    app_help: ['how does this page work', 'where is the page', 'how do i add', 'how to use the app', 'which file code function', 'how is calculated in the code', 'explain the code', 'what can this program do', 'how to upload', 'how to backup'],
};
const DIGITS = { '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4', '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9' };
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

export const normalise = (text) => String(text).toLowerCase().replace(/[০-৯]/g, (d) => DIGITS[d]).replace(/[^\p{L}\p{M}\p{N}\-.,]+/gu, ' ').trim();

export function tokens(text) {
    const out = [];
    for (let w of normalise(text).replace(/(?<!\d)[.\-]|[.\-](?!\d)/gu, ' ').split(/[\s,]+/u).filter(Boolean)) {
        if (has(SAME, w)) w = SAME[w];
        if (STOP.includes(w)) continue;
        if (w.length > 4 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
        out.push(has(SAME, w) ? SAME[w] : w);
    }
    return out;
}

const yearRange = (y, mode) => [M.monthRange(y, 1, mode)[0], M.monthRange(y, 12, mode)[1]];

/** [from, to, label] named in the text, or null. Months and years follow the month method `mode`. */
export function period(text, { mode = 'calendar', today = M.today() } = {}) {
    let t = normalise(text);
    for (const [a, b] of [['ei mash', 'this month'], ['ei mas', 'this month'], ['এই মাস', 'this month'], ['চলতি মাস', 'this month'], ['goto mash', 'last month'], ['goto mas', 'last month'], ['গত মাস', 'last month'],
        ['agami mash', 'next month'], ['আগামী মাস', 'next month'], ['ajke', 'today'], ['আজ', 'today'], ['gotokal', 'yesterday'], ['গতকাল', 'yesterday'], ['ei bochor', 'this year'], ['এই বছর', 'this year'], ['গত বছর', 'last year'], ['previous month', 'last month']]) t = t.split(a).join(b);
    const range = (a, b, label) => [a, b, label];
    const now = M.monthOf(today, mode);
    const month = ({ y, m }) => [...M.monthRange(y, m, mode), M.label({ y, m })];
    const year = (y) => [...yearRange(y, mode), String(y)];
    let m;
    if ((m = /(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/.exec(t)) && M.isDate(m[1]) && M.isDate(m[2]) && m[1] <= m[2]) return range(m[1], m[2], `${m[1]} to ${m[2]}`);
    if ((m = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t)) && M.isDate(m[1])) return range(m[1], m[1], m[1]);
    if ((m = /\b(20\d\d)-(0[1-9]|1[0-2])\b/.exec(t))) return month({ y: +m[1], m: +m[2] });
    if (t.includes('today')) return range(today, today, 'today');
    if (t.includes('yesterday')) { const y = addDays(today, -1); return range(y, y, 'yesterday'); }
    if ((m = /\b(?:last|past)\s+(\d{1,3})\s+(day|week|month|year)s?\b/.exec(t)) && +m[1] > 0) {
        const n = +m[1];
        if (m[2] === 'month') return range(M.monthRange(...Object.values(M.shiftMonth(now, -(n - 1))), mode)[0], today, `last ${n} months`);
        if (m[2] === 'year') return range(addDays(addMonths(today, -12 * n), 1), today, `last ${n} years`);
        return range(addDays(today, -(n * (m[2] === 'week' ? 7 : 1) - 1)), today, `last ${n} ${m[2]}s`);
    }
    if (t.includes('this week')) return range(addDays(today, -6), today, 'the last 7 days');
    if (t.includes('last week')) return range(addDays(today, -13), addDays(today, -7), 'the 7 days before');
    if (t.includes('this month')) return month(now);
    if (t.includes('last month')) return month(M.shiftMonth(now, -1));
    if (t.includes('next month')) return month(M.shiftMonth(now, 1));
    if (t.includes('this year')) return year(now.y);
    if (t.includes('last year')) return year(now.y - 1);
    if (t.includes('all time')) return range('2000-01-01', today, 'all time');
    // "may" is also a verb: as a month it needs "in/of/for may" or a year behind it.
    if ((m = new RegExp(`\\b(${Object.keys(MONTHS).join('|')})\\b(?:\\s+(20\\d\\d))?`).exec(t)) && (m[1] !== 'may' || m[2] || /\b(in|of|for|and|vs|with) may\b/.test(t))) {
        let y = m[2] ? +m[2] : now.y;
        if (!m[2] && y * 12 + MONTHS[m[1]] > now.y * 12 + now.m) y--; // "in March" asked in December: the one that has been
        return month({ y, m: MONTHS[m[1]] });
    }
    if ((m = /\b(20[0-4]\d)\b(?!\s*(?:tk|taka))/.exec(t)) && new RegExp(`\\b(in|of|for|year|during)\\s+${m[1]}\\b|^${m[1]}$`).test(t)) return year(+m[1]);
    return null;
}

/** An amount of money ("20,000", "20k", "1.5 lakh"); dates and "3 months" are not amounts. */
export function amount(text) {
    const t = normalise(text).replace(/\d{4}-\d{2}(-\d{2})?|\b\d+\s+(day|week|month|year)s?\b/g, ' ');
    let best = null;
    for (const x of t.matchAll(/(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lac|crore)?\b/gu)) {
        const v = parseFloat(x[1].replace(/,/g, '')) * ({ k: 1e3, lakh: 1e5, lac: 1e5, crore: 1e7 }[x[2]] ?? 1);
        if (v >= 10 && (best === null || v > best)) best = v;
    }
    return best;
}

export function monthsAhead(text) {
    const m = /\b(\d{1,3})\s+(month|year)s?\b/.exec(normalise(text));
    return m && +m[1] > 0 ? +m[1] * (m[2] === 'year' ? 12 : 1) : null;
}

export function levenshtein(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        const cur = [i];
        for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = cur;
    }
    return prev[b.length];
}

/** Category id (string key) named in the text. categories: { id: name }; aliases: { word: id }. Exact words first, then one typing mistake. */
export function category(text, categories, aliases = {}) {
    const t = ` ${normalise(text)} `;
    for (const [word, id] of Object.entries(aliases).sort((a, b) => b[0].length - a[0].length)) if (has(categories, id) && t.includes(` ${normalise(word)} `)) return String(id);
    const words = [...new Set(t.split(/[\s,.\-]+/u).filter((w) => w.length >= 4 && !has(SAME, w) && !STOP.includes(w)))];
    let best = null, score = 0;
    for (const [id, name] of Object.entries(categories)) {
        const mine = name.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((w) => w.length >= 4 && !has(SAME, w));
        if (!mine.length) continue;
        let hits = 0;
        for (const n of mine) for (const w of words) {
            const a = n.replace(/s+$/, ''), b = w.replace(/s+$/, '');
            if (a === b) hits += 1;
            else if (b.length >= 5 && Math.abs(a.length - b.length) <= 1 && levenshtein(a.slice(0, 60), b.slice(0, 60)) === 1) hits += 0.8;
        }
        const s = hits > 0 ? hits + 1 / (1 + mine.length) : 0; // shorter names win a tie
        if (s > score) [best, score] = [id, s];
    }
    return best;
}

const SKIP = ['last', 'next', 'month', 'year', 'week', 'day', 'today', 'yesterday', 'previous', 'mash', 'goto', 'ei', ...Object.keys(MONTHS)];
/** Nearest known question. learned: [[question, intent, +1|-1]]. Returns [intent|null, similarity 0-1]. */
export function intent(text, learned = []) {
    const words = (s) => tokens(s).filter((w) => !SKIP.includes(w));
    const docs = [];
    for (const [i, ex] of Object.entries(EXAMPLES)) for (const e of ex) docs.push([words(e), i, 1]);
    for (const [q, i, r] of learned) if (has(EXAMPLES, i)) docs.push([words(q), i, r]);
    const df = {};
    for (const d of docs) for (const w of new Set(d[0])) df[w] = (df[w] || 0) + 1;
    const n = docs.length;
    const vector = (toks) => {
        const v = {};
        for (const w of toks) if (has(df, w)) v[w] = (v[w] || 0) + Math.log(1 + n / df[w]);
        const len = Math.sqrt(Object.values(v).reduce((s, x) => s + x * x, 0)) || 1;
        return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x / len]));
    };
    const q = vector(words(text)), best = {}, bad = {};
    for (const [toks, i, r] of docs) {
        let s = 0;
        for (const [w, x] of Object.entries(vector(toks))) s += x * (q[w] || 0);
        if (r > 0) best[i] = Math.max(best[i] || 0, s);
        else if (s > 0.8) bad[i] = true; // this very question went wrong with this intent before
    }
    for (const i of Object.keys(bad)) best[i] = (best[i] || 0) * 0.4;
    const top = Object.entries(best).sort((a, b) => b[1] - a[1])[0];
    if (!top) return [null, 0];
    const r = Math.round(top[1] * 100) / 100;
    return top[1] >= 0.3 ? [top[0], r] : [null, r];
}
