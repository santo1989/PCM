<?php

namespace App\Services\IncomeTax;

use Illuminate\Support\Facades\DB;

/** What the app's own records say about one income year (1 July – 30 June): pre-fill and cross-checks for the return. */
final class Ledger
{
    private const AMOUNT = "CAST(REPLACE(amount, ',', '') AS DECIMAL(15,2))";

    /** Income years (e.g. "2025-2026") that have any ledger record, newest first, up to the one running today. */
    public static function years(): array
    {
        $first = collect([DB::table('expense_calculations')->min('date'), DB::table('hand_cashes')->min('date')])->filter()->min();
        $now = now();
        $last = $now->month >= 7 ? $now->year : $now->year - 1; // start year of the running income year
        if (!$first) return [$last . '-' . ($last + 1)];
        $d = \Carbon\Carbon::parse($first);
        $y = $d->month >= 7 ? $d->year : $d->year - 1;
        $out = [];
        for (; $last >= $y; $last--) $out[] = $last . '-' . ($last + 1);

        return $out;
    }

    public static function facts(string $assessmentYear): array
    {
        [$from, $to] = Calculator::incomeYear($assessmentYear);
        $cfg = config('income_tax');
        $norm = fn($n) => strtoupper(trim(preg_replace('/\s*\(INCOME\)\s*$/i', '', $n)));

        $rows = DB::table('expense_calculations as e')->join('categories as c', 'c.id', '=', 'e.category_id')
            ->whereBetween('e.date', [$from, $to])
            ->groupBy('c.name', 'e.types', 'm')
            ->selectRaw("c.name, e.types, DATE_FORMAT(e.date, '%Y-%m') as m, SUM(" . str_replace('amount', 'e.amount', self::AMOUNT) . ') as total')
            ->get();

        $lifestyle = array_fill_keys(array_keys($cfg['lifestyle_lines']), 0.0);
        $months = [];
        for ($m = \Carbon\Carbon::parse($from); $m->lte($to); $m->addMonth()) $months[$m->format('Y-m')] = ['salary' => 0.0, 'bonus' => 0.0];
        $income = ['business' => 0.0, 'interest' => 0.0, 'share_gain' => 0.0, 'gift' => 0.0];
        $byCategory = [];
        $unmapped = [];
        $zakat = 0.0;
        foreach ($rows as $r) {
            $name = $norm($r->name);
            $t = (float) $r->total;
            if ($r->types === 'INCOME') {
                if (in_array($name, $cfg['salary_categories'], true)) {
                    $months[$r->m][in_array($name, $cfg['bonus_categories'], true) ? 'bonus' : 'salary'] += $t;
                } elseif (isset($cfg['other_income_map'][$name])) {
                    $income[$cfg['other_income_map'][$name]] += $t;
                    $byCategory[$name] = ($byCategory[$name] ?? 0) + $t;
                }
                continue;
            }
            if (isset($cfg['cost_map'][$name])) {
                $income[$cfg['cost_map'][$name]] -= $t;
                $byCategory[$name] = ($byCategory[$name] ?? 0) - $t;
                continue;
            }
            if (str_starts_with($name, 'ZAKAT')) $zakat += $t;
            $line = $cfg['lifestyle_map'][$name] ?? null;
            $line ? $lifestyle[$line] += $t : $unmapped[$name] = ($unmapped[$name] ?? 0) + $t;
        }

        // Account balances on 30 June (SAVE in, WIDROWS out).
        $balances = DB::table('hand_cashes')->where('date', '<=', $to)->groupBy('rules')
            ->selectRaw("rules, SUM(CASE WHEN types = 'SAVE' THEN " . self::AMOUNT . ' ELSE -' . self::AMOUNT . ' END) as bal')
            ->pluck('bal', 'rules')->map(fn($v) => (float) $v)->all();
        $wealth = [];
        foreach ($cfg['wealth_accounts'] as $group => $accounts) {
            $wealth[$group] = round(array_sum(array_map(fn($a) => max(0, $balances[$a] ?? 0), $accounts)));
        }
        // A balance below zero is money owed (DPS loan, borrowed money, card), whatever the account.
        $wealth['liabilities'] = round(-array_sum(array_map(fn($v) => min(0, $v), $balances)));

        $deposits = DB::table('hand_cashes')->where('types', 'SAVE')->whereBetween('date', [$from, $to])
            ->whereIn('rules', array_merge($cfg['rebate_dps_accounts'], ['FD']))
            ->groupBy('rules')->selectRaw('rules, SUM(' . self::AMOUNT . ') as t')->pluck('t', 'rules')->map(fn($v) => round((float) $v))->all();

        $dividends = DB::table('stock_dividends')->where('status', 'Received')
            ->whereRaw('COALESCE(received_date, record_date) BETWEEN ? AND ?', [$from, $to])
            ->selectRaw('COALESCE(SUM(gross), 0) as gross, COALESCE(SUM(tax), 0) as tax')->first();
        $sharesBought = (float) DB::table('stock_trades')->where('side', 'Buy')->whereBetween('date', [$from, $to])
            ->sum(DB::raw('qty * rate + commission'));

        $salary = array_sum(array_column($months, 'salary')) + array_sum(array_column($months, 'bonus'));

        return [
            'from' => $from, 'to' => $to, 'has_data' => $rows->isNotEmpty() || $balances,
            'salary_received' => round($salary), 'months' => $months,
            'income' => array_map('round', $income), 'by_category' => array_map('round', $byCategory),
            'dividend_gross' => round((float) $dividends->gross), 'dividend_tax' => round((float) $dividends->tax),
            'lifestyle' => array_map('round', $lifestyle), 'not_lifestyle' => array_map('round', $unmapped),
            'wealth' => $wealth, 'deposits' => $deposits,
            'dps_deposits' => array_sum(array_intersect_key($deposits, array_flip($cfg['rebate_dps_accounts']))),
            'shares_bought' => round($sharesBought), 'zakat' => round($zakat),
        ];
    }

    /**
     * The return as the records would fill it: used for every line the owner has not saved yet.
     * Business (freelance/IT) income goes to the business head; whether it is ITES-exempt is the owner's call.
     */
    public static function suggested(array $f): array
    {
        $investments = [];
        foreach (config('income_tax.rebate_dps_accounts') as $acc) {
            if (($f['deposits'][$acc] ?? 0) > 0) $investments[] = ['name' => str_replace('_', ' ', $acc) . ' deposits (records)', 'kind' => 'dps', 'amount' => $f['deposits'][$acc]];
        }
        if ($f['shares_bought'] > 0) $investments[] = ['name' => 'Listed shares bought (records)', 'kind' => 'other', 'amount' => $f['shares_bought']];

        return [
            'salary' => $f['salary_received'] > 0 ? ['received' => $f['salary_received']] : [],
            'other_income' => array_filter(['business' => max(0, $f['income']['business']), 'financial_assets' => $f['income']['interest'] + $f['dividend_gross']]),
            'other_tds' => $f['dividend_tax'],
            'exempt' => array_filter(['share_gain' => max(0, $f['income']['share_gain'])]),
            'gifts' => max(0, $f['income']['gift']),
            'investments' => $investments,
            'lifestyle' => array_diff_key($f['lifestyle'], [8 => 0]),
            'assets' => array_intersect_key($f['wealth'], array_flip(['bank', 'cash', 'dps', 'shares', 'loan_given'])),
            'liabilities' => $f['wealth']['liabilities'],
        ];
    }
}
