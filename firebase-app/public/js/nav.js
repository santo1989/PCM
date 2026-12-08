// Single source of truth for navigation: port of the Laravel config/navigation.php (same labels, icons, order),
// minus the "Administration" group (single-owner app). Pure data + tiny helpers, so node --test can load it.
//
//   route  hash route name: '#/<route>'. A page lives in js/views/<route>.js (missing file = "Coming soon" placeholder).
//   icon   Bootstrap Icons class.
//   match  routes that make the item "active" (default: [route]) - e.g. the Stock Portfolio item stays active on its sub pages.
//   params query added to the link (quick add): '#/entries?open=entry'. Pages read ctx.params.open and open their form.
//
// To add a page: add an item here, then drop js/views/<route>.js. The router whitelist (logic.js ROUTES) follows automatically.

export const GROUPS = [
    { label: 'Overview', items: [
        { route: 'dashboard', label: 'Dashboard', icon: 'bi-house-door' },
    ] },
    { label: 'Money', items: [
        { route: 'entries', label: 'Income & Expenses', icon: 'bi-receipt' },
        { route: 'accounts', label: 'Cash & Accounts', icon: 'bi-wallet2' },
        { route: 'recurring', label: 'Recurring', icon: 'bi-arrow-repeat' },
        { route: 'stocks', label: 'Stock Portfolio', icon: 'bi-graph-up', match: ['stocks', 'stock-analysis', 'stock-upload'] },
        { route: 'ventures', label: 'Freelance & Business', icon: 'bi-briefcase', match: ['ventures', 'ventures-invoice', 'ventures-print'] },
        { route: 'categories', label: 'Categories & Budgets', icon: 'bi-tags' },
        { route: 'budgets', label: 'Budgets', icon: 'bi-piggy-bank' },
    ] },
    { label: 'Reports', items: [
        { route: 'analytics', label: 'Analytics', icon: 'bi-activity' },
        { route: 'financial-analysis', label: 'Financial Analysis', icon: 'bi-clipboard-data' },
        { route: 'budget-projection', label: 'Budget Projection', icon: 'bi-graph-up-arrow' },
        { route: 'yearly-report', label: 'Yearly Report', icon: 'bi-calendar3' },
        { route: 'income-expense', label: 'Income vs Expense', icon: 'bi-layout-three-columns' },
        { route: 'monthly-report', label: 'Monthly Report', icon: 'bi-calendar-month' },
        { route: 'monthly-invest', label: 'Monthly Investment', icon: 'bi-piggy-bank' },
        { route: 'interactive-dashboard', label: 'Interactive Dashboard', icon: 'bi-speedometer2' },
        { route: 'cost-optimisation', label: 'Cost Optimisation', icon: 'bi-scissors' },
        { route: 'predictive-budget', label: 'Predictive Budget', icon: 'bi-magic' },
        { route: 'bi-report', label: 'BI Report', icon: 'bi-bar-chart-line' },
    ] },
];

/** Phone bottom bar: two links, the centre "+" button, two links (same split as bottom_nav.blade.php). */
export const BOTTOM = [
    { route: 'dashboard', label: 'Home', icon: 'bi-house-door' },
    { route: 'entries', label: 'Expenses', icon: 'bi-receipt' },
    { route: 'accounts', label: 'Cash', icon: 'bi-wallet2' },
    { route: 'financial-analysis', label: 'Reports', icon: 'bi-bar-chart' },
];

/** "New" menu (desktop) and the "+" sheet (phone). Pages open their form when ctx.params.open matches. */
export const QUICK_ADD = [
    { route: 'entries', params: { open: 'entry' }, label: 'Add income / expense', icon: 'bi-receipt' },
    { route: 'accounts', params: { open: 'cash' }, label: 'Add cash entry', icon: 'bi-wallet2' },
    { route: 'accounts', params: { open: 'transfer' }, label: 'Transfer between accounts', icon: 'bi-arrow-left-right' },
    { route: 'recurring', params: { open: 'new' }, label: 'New recurring transaction', icon: 'bi-arrow-repeat' },
    { route: 'categories', params: { open: 'new' }, label: 'New category / budget', icon: 'bi-tag' },
];

/** Pages outside the menu groups: shown in the account menu and the search palette. */
export const EXTRA = [
    { route: 'import', label: 'Import data', icon: 'bi-cloud-upload' },
    { route: 'settings', label: 'Settings', icon: 'bi-gear' },
];

export const ITEMS = [...GROUPS.flatMap((g) => g.items), ...EXTRA];
/** Every route name, in menu order, no duplicates. */
export const ROUTES = [...new Set([...ITEMS, ...BOTTOM, ...QUICK_ADD].flatMap((i) => [i.route, ...(i.match || [])]))];

/** '#/entries?open=entry' for a nav item. */
export function hrefOf(item) {
    const q = item.params ? '?' + new URLSearchParams(item.params) : '';
    return `#/${item.route}${q}`;
}

export const isActive = (item, route) => (item.match || [item.route]).includes(route);
export const titleOf = (route) => ITEMS.find((i) => i.route === route)?.label || 'Personal Cost';
/** The "Reports" group, used for the report tabs. */
export const reportLinks = () => GROUPS.find((g) => g.label === 'Reports').items;
