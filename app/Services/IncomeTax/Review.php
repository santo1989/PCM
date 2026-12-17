<?php

namespace App\Services\IncomeTax;

/**
 * Pure: audit-risk checks (NBR "Income Tax Return Audit Guideline 2026", individual taxpayers) and tax-saving tips
 * for one computed return. Each check: [level: danger|warning|info|ok, text]. Tips are plain sentences.
 */
final class Review
{
    public static function run(array $c, array $data, array $rules, array $ledger, ?float $prevNetWealth, string $today): array
    {
        $n = fn($v) => number_format((float) $v, 0);
        $checks = [];
        $tips = [];
        $ayStart = (int) substr($ledger['to'], 0, 4);
        $due = $ayStart . '-11-30'; // Tax Day: 30 November of the assessment year

        $checks[] = $today > $due
            ? ['danger', "Filing deadline ({$due}) has passed. File now: a late return can lose the investment rebate and attract delay interest."]
            : ['info', "File by {$due} (Tax Day), even when no tax is due — the return, not the tax, is the obligation."];
        if (empty($rules['verified'])) {
            $checks[] = ['warning', 'This year\'s rates (threshold, slabs, exemption cap, rebate) are not confirmed yet. Check them against NBR\'s Finance Act figures in Settings.'];
        }

        // 6.1 salary shown must match what reached the bank.
        $expected = $c['gross_salary'] - (float) ($data['tax_deducted'] ?? 0);
        if ($c['gross_salary'] > 0 && $ledger['salary_received'] > 0) {
            $diff = $ledger['salary_received'] - $expected;
            $checks[] = abs($diff) > 0.1 * $expected
                ? ['warning', "Salary in your records ({$n($ledger['salary_received'])}) differs from the certificate less tax ({$n($expected)}) by {$n(abs($diff))}. Auditors match salary to bank deposits (guideline 6.1): keep the bank statement ready or correct the figures."]
                : ['ok', 'Salary on the certificate matches the salary recorded for the year (guideline 6.1).'];
        }

        // Income the ledger knows about but the return leaves out.
        $declared = $data['other_income'] ?? [];
        foreach ($ledger['other_income'] as $name => $o) {
            if ($o['amount'] <= 0) continue;
            if ($o['head'] === 'gift') {
                if ((float) ($data['gifts'] ?? 0) <= 0) $checks[] = ['warning', "{$n($o['amount'])} recorded as {$name} but no gift is declared. Show it as a tax-free gift (with proof) or as income."];
                continue;
            }
            if ((float) ($declared[$o['head']] ?? 0) <= 0) {
                $checks[] = ['warning', "{$n($o['amount'])} recorded as {$name} but " . Calculator::HEADS[$o['head']] . ' is 0 in the return. Undeclared income is the first thing an audit finds.'];
            }
        }

        // 6.11 the wealth statement must reconcile with last year's.
        if (abs($c['wealth_gap']) > 1000) {
            $checks[] = ['danger', "Wealth statement does not reconcile: income and gifts less spending give {$n($c['expected_net_wealth'])}, but assets less liabilities are {$n($c['net_wealth'])} (gap {$n($c['wealth_gap'])}). Fix the lifestyle, assets or opening net wealth before filing (guideline 6.11)."];
        } else {
            $checks[] = ['ok', 'Net wealth reconciles with income, gifts and spending (guideline 6.11).'];
        }
        if ($prevNetWealth !== null && abs($prevNetWealth - (float) ($data['previous_net_wealth'] ?? 0)) > 1) {
            $checks[] = ['warning', "Opening net wealth ({$n($data['previous_net_wealth'] ?? 0)}) is not last year's closing net wealth ({$n($prevNetWealth)})."];
        }

        // 6.12 lifestyle must be consistent with income and with real spending.
        $ledgerLife = array_sum($ledger['lifestyle']);
        $entered = array_sum($c['lifestyle']);
        if ($ledgerLife > 0 && abs($entered - $ledgerLife) > 0.15 * $ledgerLife) {
            $checks[] = ['warning', "Lifestyle in the return ({$n($entered)}) is far from the spending in your records ({$n($ledgerLife)}). Understated living costs are a common audit finding (guideline 6.12)."];
        }
        if ($c['total_outflow'] > $c['sources_of_fund']) {
            $checks[] = ['danger', "Spending ({$n($c['total_outflow'])}) is more than all income and gifts ({$n($c['sources_of_fund'])}). Show where the money came from (loan, gift, asset sale)."];
        }
        if ((float) ($data['gifts'] ?? 0) > 0) {
            $checks[] = ['info', "Gift of {$n($data['gifts'])}: keep a gift deed and the donor's bank proof and TIN (guideline 6.8)."];
        }
        if ($ledger['dps_deposits'] > 0 && $c['investment_dps'] <= 0) {
            $checks[] = ['warning', "{$n($ledger['dps_deposits'])} went into DPS/FD during the year but no DPS is listed in Schedule 5."];
        }

        // Tax-saving tips.
        if ($c['gross_tax'] <= 0) {
            $tips[] = "Taxable income {$n($c['total_income'])} is under the tax-free limit {$n($c['threshold'])}, so no tax is due; you have {$n($c['headroom'])} of room left.";
            $tips[] = 'With no tax due, the investment rebate cannot save anything this year — but list every DPS and savings so the wealth statement still adds up.';
        } else {
            $maxRebate = min($c['total_income'] * $rules['rebate_income_pct'] / 100, $rules['rebate_cap'], $c['gross_tax']);
            $need = $rules['rebate_investment_pct'] > 0 ? $maxRebate * 100 / $rules['rebate_investment_pct'] : 0;
            $extra = max(0, $need - $c['allowable_investment']);
            if ($extra > 1) {
                $save = min($maxRebate, ($c['allowable_investment'] + $extra) * $rules['rebate_investment_pct'] / 100) - $c['rebate'];
                $tips[] = "Investing another {$n($extra)} before 30 June in rebate-eligible schemes (savings certificates, listed shares, life insurance, provident fund, DPS within its cap) would cut tax by about {$n($save)}.";
            } else {
                $tips[] = "Your eligible investment already earns the full rebate ({$n($c['rebate'])}).";
            }
        }
        if ($c['investment_dps'] > $rules['dps_cap']) {
            $tips[] = "DPS above {$n($rules['dps_cap'])} earns no rebate; put the extra into other eligible investments.";
        }
        if ($c['salary_exempt'] >= $rules['salary_exempt_cap']) {
            $tips[] = "Salary exemption has hit its cap ({$n($rules['salary_exempt_cap'])}); higher pay is now fully taxable.";
        }
        if ($c['balance'] < 0) {
            $tips[] = "More tax was deducted than due: claim the {$n(-$c['balance'])} refund in the return.";
        }

        return ['checks' => $checks, 'tips' => $tips, 'due' => $due];
    }
}
