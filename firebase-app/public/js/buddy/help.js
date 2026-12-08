// app_help: the PHP source is not deployed with this app, so the "code index" is a hand-written map of the app's pages and features.
// Searching works like CodeIndex::search (word overlap with tokens). Update this list when a page or a feature changes.
import { tokens } from './nlp.js';
import { ITEMS, hrefOf } from '../nav.js';

export const HELP = [
    ['Income & Expenses', '#/entries', 'Add, edit and delete income and expense entries; filter by date, category, account; search names. Every report reads these entries.'],
    ['Cash & Accounts', '#/accounts', 'Cash and bank account balances, add a cash entry (savings or withdraw) and transfer money between accounts.'],
    ['Recurring', '#/recurring', 'Monthly income and transfers (DPS, savings). Run due now creates the missed rows; due rules also run once a day when you open the app. Rows have fixed ids so a rerun never duplicates.'],
    ['Stock Portfolio', '#/stocks', 'DSE trades, cash, dividends, holdings, profit and loss, break-even. Upload prices on the stock upload page.'],
    ['Freelance & Business', '#/ventures', 'Income, cost and profit per client for Freelance and AUGUSTA IT; bill reminders; unpaid invoices; letterhead. Invoices open on #/ventures-invoice, the printable copy on #/ventures-print.'],
    ['Invoice, bill and cash memo', '#/ventures-print', 'Print an invoice, bill or cash memo with your letterhead. Record a payment received: it adds an income entry to the chosen account. A cash memo books its own payment when saved.'],
    ['Categories & Budgets', '#/categories', 'Categories with their 50/30/20 rule (needs, wants, savings) and standing monthly budgets.'],
    ['Budgets', '#/budgets', 'Budget per expense category for one month against what was spent; copy standing budgets.'],
    ['Month method', '#/settings', 'Official month runs from the 26th to the 25th and is named after the month it ends in; Regular is the calendar month. Switch in the top bar or in Settings.'],
    ['Settings', '#/settings', 'Month method, Gemini API key and AI model, account. The key is stored in your own account, used from this browser and sent only to Google.'],
    ['Import data', '#/import', 'Import the JSON file from the old app: the main data first (empty account only), then the add-on import for stocks, ventures, recurring and Planner Buddy data.'],
    ['Reports', '#/financial-analysis', 'Analytics, Financial Analysis, Budget Projection, Yearly, Monthly, Income vs Expense, Cost Optimisation, Predictive Budget and BI Report all read the monthly summaries.'],
    ['Planner Buddy', '#/dashboard', 'This chat. It looks up totals with its own tools and never changes data. Private mode answers in the browser only. Say "remember that ...", "forget #1", "what do you remember?" or "when I say chaa I mean FOOD".'],
    ['Backup and export', '#/import', 'Every page has Excel, PDF and Word download buttons. The database is Firebase Firestore in your own account; back it up from the Firebase console.'],
];

/** { pages: [{label, href}], code: [{title, where, text}] } for a question. */
export function search(q, items = ITEMS) {
    const words = tokens(q);
    const pages = items.map((i) => [words.filter((w) => tokens(i.label).includes(w)).length, i]).filter((x) => x[0]).sort((a, b) => b[0] - a[0]).map(([, i]) => ({ label: i.label, href: hrefOf(i) }));
    const code = HELP.map(([title, href, text]) => [words.filter((w) => tokens(`${title} ${text}`).includes(w)).length, { title, where: href, text }]).filter((x) => x[0]).sort((a, b) => b[0] - a[0]).slice(0, 4).map((x) => x[1]);
    return { pages, code };
}
