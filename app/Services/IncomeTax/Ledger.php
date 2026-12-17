<?php

namespace App\Services\IncomeTax;

use Illuminate\Support\Facades\DB;

/** What the app's own records say about one income year (1 July – 30 June): the cross-checks for the return. */
final class Ledger
{
    private const AMOUNT = "CAST(REPLACE(amount, ',', '') AS DECIMAL(15,2))";

    public static function facts(string $assessmentYear): array
    {
        [$from, $to] = Calculator::incomeYear($assessmentYear);
        $cfg = config('income_tax');

        $byCategory = DB::table('expense_calculations as e')->join('categories as c', 'c.id', '=', 'e.category_id')
            ->whereBetween('e.date', [$from, $to])
            ->groupBy('c.name', 'e.types')
            ->selectRaw('c.name, e.types, SUM(' . str_replace('amount', 'e.amount', self::AMOUNT) . ') as total')
            ->get();

        $lifestyle = array_fill_keys(array_keys($cfg['lifestyle_lines']), 0.0);
        $salary = 0.0;
        $other = [];
        $unmapped = [];
        foreach ($byCategory as $r) {
            $name = strtoupper(trim(preg_replace('/\s*\(INCOME\)\s*$/i', '', $r->name)));
            $t = (float) $r->total;
            if ($r->types === 'INCOME') {
                if (in_array($name, $cfg['salary_categories'], true)) $salary += $t;
                elseif (isset($cfg['other_income_map'][$name])) $other[$name] = ['head' => $cfg['other_income_map'][$name], 'amount' => $t];
                continue;
            }
            $line = $cfg['lifestyle_map'][$name] ?? null;
            $line ? $lifestyle[$line] += $t : $unmapped[$name] = $t;
        }

        // Account balances on 30 June (SAVE in, WIDROWS out) and money put into DPS/FD during the year.
        $balances = DB::table('hand_cashes')->where('date', '<=', $to)->groupBy('rules')
            ->selectRaw("rules, SUM(CASE WHEN types = 'SAVE' THEN " . self::AMOUNT . ' ELSE -' . self::AMOUNT . ' END) as bal')
            ->pluck('bal', 'rules')->map(fn($v) => (float) $v)->all();
        $wealth = [];
        foreach ($cfg['wealth_accounts'] as $group => $accounts) {
            $wealth[$group] = round(array_sum(array_map(fn($a) => max(0, $balances[$a] ?? 0), $accounts)));
        }
        // A balance below zero is money owed (DPS loan, borrowed money, card), whatever the account.
        $wealth['liabilities'] = round(-array_sum(array_map(fn($v) => min(0, $v), $balances)));
        $dpsDeposits = (float) DB::table('hand_cashes')->whereIn('rules', $cfg['wealth_accounts']['dps'])->where('types', 'SAVE')
            ->whereBetween('date', [$from, $to])->sum(DB::raw(self::AMOUNT));

        return [
            'from' => $from, 'to' => $to, 'salary_received' => round($salary), 'other_income' => $other,
            'lifestyle' => array_map('round', $lifestyle), 'not_lifestyle' => $unmapped,
            'wealth' => $wealth, 'dps_deposits' => round($dpsDeposits),
        ];
    }
}
