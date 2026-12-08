// Pure helpers for the accounts screen.
export const DEBTS = ['LOAN', 'DPSLOAN', 'CREDITCARD', 'MYLOAN'];

/** balances {ACC: taka} -> { liquid:[{key,amount}], liquidTotal, other:[...], debts:[...] }. Zero balances stay listed only when the account is liquid. */
export function groupBalances(bal, liquidKeys, accountKeys) {
    const pick = (keys) => keys.map((key) => ({ key, amount: bal[key] || 0 }));
    const liquid = pick(liquidKeys);
    const other = pick(accountKeys.filter((k) => !liquidKeys.includes(k) && !DEBTS.includes(k))).filter((r) => r.amount);
    return { liquid, liquidTotal: liquid.reduce((s, r) => s + r.amount, 0), other, debts: pick(DEBTS).filter((r) => r.amount) };
}
const num = (v) => (v === '' || v == null ? NaN : Number(v));
export const transferRow = (f) => ({ ...(f.id ? { id: f.id } : {}), date: f.date, name: f.name, from: f.from, to: f.to, amount: num(f.amount) });
export const cashRow = (f) => ({ ...(f.id ? { id: f.id } : {}), date: f.date, name: f.name, account: f.account, type: f.type, amount: num(f.amount) });
/** Transfers have no account field to query, so the account filter runs on the loaded rows. */
export const transfersOf = (rows, acc) => (acc ? rows.filter((r) => r.from === acc || r.to === acc) : rows);
