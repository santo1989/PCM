<?php

namespace App\Services\IncomeTax;

/**
 * Pure: audit-risk checks (NBR "Income Tax Return Audit Guideline 2026", individuals), cross-checks against the app's
 * records, and tax-saving tips for one computed return. Each check: [level: danger|warning|info|ok, text].
 *
 * $saved: keys the owner has saved for this year (lines not saved come from the records and are not "declared" yet).
 */
final class Review
{
    public static function run(array $c, array $data, array $rules, array $ledger, ?float $prevNetWealth, string $today, array $saved = []): array
    {
        $n = fn($v) => number_format((float) $v, 0);
        $checks = [];
        $tips = [];
        $ayStart = (int) substr($ledger['to'], 0, 4);
        $due = $ayStart . '-11-30'; // due date for individuals: 30 November after the income year (s.2(23))
        $filed = $data['filed_on'] ?? null;

        // Filing status and s.174 late tax.
        if ($filed) {
            $checks[] = $filed > $due
                ? ['warning', "Filed on {$filed}, after the {$due} due date: s.174 applies (tax without rebate and most exemptions, plus 2% a month)" . ($c['late'] && $c['late']['interest'] > 0 ? " — {$n($c['late']['interest'])} interest." : '; no tax was due, so no interest.')]
                : ['ok', "Return filed on {$filed}, before the due date."];
        } elseif ($today > $due) {
            $checks[] = [$c['gross_tax'] > 0 ? 'danger' : 'warning', "Not filed and the due date ({$due}) has passed. File now; under s.174 the rebate and most exemptions are lost and 2% a month is added on unpaid tax"
                . ($c['late'] && $c['late']['extra'] > 0 ? " — about {$n($c['late']['extra'])} more if filed today." : '.')];
        } else {
            $checks[] = ['info', "Due {$due}. The return must be filed even when no tax is due; the Commissioner can extend it up to 90 days on application (Finance Ordinance 2025)."];
        }
        if (empty($rules['verified'])) {
            $checks[] = ['warning', 'This year\'s rates are not confirmed (' . ($rules['source'] ?? 'no source') . '). Check them in Settings.'];
        }

        // 6.1 salary shown must match what reached the bank, month by month.
        $certificate = $c['gross_salary'] - ($c['salary']['received'] ?? 0);
        if ($certificate > 0 && $ledger['salary_received'] > 0) {
            $expected = $certificate - (float) ($data['tax_deducted'] ?? 0);
            $diff = $ledger['salary_received'] - $expected;
            $checks[] = abs($diff) > 0.05 * $expected
                ? ['warning', "Salary recorded ({$n($ledger['salary_received'])}) differs from the certificate less tax ({$n($expected)}) by {$n(abs($diff))}. Auditors match salary to bank deposits (guideline 6.1)."]
                : ['ok', 'Certificate salary matches the salary recorded for the year (guideline 6.1).'];
        } elseif ($ledger['salary_received'] > 0 && isset($saved['salary']) && $c['gross_salary'] <= 0) {
            $checks[] = ['danger', "The return shows no salary but {$n($ledger['salary_received'])} of salary is recorded for the year."];
        } elseif (($c['salary']['received'] ?? 0) > 0) {
            $checks[] = ['info', 'Salary is taken from your records. Enter the employer\'s certificate lines for an exact Schedule 1.'];
        }
        $thisMonth = substr($today, 0, 7);
        $missing = array_keys(array_filter($ledger['months'], fn($m, $k) => $m['salary'] <= 0 && $k < $thisMonth, ARRAY_FILTER_USE_BOTH));
        if ($ledger['salary_received'] > 0 && $missing && count($missing) < 12) {
            $checks[] = ['info', 'No salary recorded for ' . implode(', ', $missing) . '. Check the bank statement for those months.'];
        }

        // Income the records know about but the saved return leaves out.
        $declared = $data['other_income'] ?? [];
        if (isset($saved['other_income'])) {
            if ($ledger['income']['business'] > 0 && (float) ($declared['business'] ?? 0) <= 0 && (float) ($data['exempt']['ites'] ?? 0) <= 0) {
                $checks[] = ['warning', "{$n($ledger['income']['business'])} of freelance/IT income (after costs) is recorded but neither declared as business income nor as ITES-exempt."];
            }
            $fin = $ledger['income']['interest'] + $ledger['dividend_gross'];
            if ($fin > 0 && (float) ($declared['financial_assets'] ?? 0) <= 0) {
                $checks[] = ['warning', "{$n($fin)} of bank interest/dividends is recorded but Income from Financial Assets is 0."];
            }
        }
        if ($ledger['income']['gift'] > 0 && (float) ($data['gifts'] ?? 0) <= 0) {
            $checks[] = ['warning', "{$n($ledger['income']['gift'])} of gifts is recorded but none is declared."];
        }
        if ($ledger['income']['share_gain'] > 0 && (float) ($c['exempt']['share_gain'] ?? 0) <= 0 && (float) ($declared['capital_gain'] ?? 0) <= 0) {
            $checks[] = ['warning', "{$n($ledger['income']['share_gain'])} of listed-share gain is recorded: show it as tax-exempt income (up to 50 lakh) so the wealth statement explains it."];
        }

        // 6.11 the wealth statement must reconcile with last year's.
        if (abs($c['wealth_gap']) > 1000) {
            $checks[] = ['danger', "Wealth statement does not reconcile: opening net wealth + income + gifts − spending = {$n($c['expected_net_wealth'])}, but assets − liabilities = {$n($c['net_wealth'])} (gap {$n($c['wealth_gap'])}). Fix it before filing (guideline 6.11)."];
        } else {
            $checks[] = ['ok', 'Net wealth reconciles with income, gifts and spending (guideline 6.11).'];
        }
        if ($prevNetWealth !== null && abs($prevNetWealth - (float) ($data['previous_net_wealth'] ?? 0)) > 1) {
            $checks[] = ['warning', "Opening net wealth ({$n($data['previous_net_wealth'] ?? 0)}) is not last year's closing net wealth ({$n($prevNetWealth)})."];
        }
        if (isset($saved['assets'])) {
            $recorded = array_sum(array_intersect_key($ledger['wealth'], array_flip(['bank', 'cash', 'dps', 'shares', 'loan_given'])));
            $declaredFin = array_sum(array_intersect_key(array_map('floatval', $data['assets'] ?? []), array_flip(['bank', 'cash', 'dps', 'shares', 'loan_given'])));
            if (abs($recorded - $declaredFin) > max(1000, 0.05 * $recorded)) {
                $checks[] = ['warning', "Bank, cash, DPS and shares declared ({$n($declaredFin)}) differ from your account balances on {$ledger['to']} ({$n($recorded)}) — financial assets must all be shown (guideline 6.6)."];
            }
        }

        // 6.12 lifestyle must be consistent with income and with real spending.
        $ledgerLife = array_sum($ledger['lifestyle']);
        $entered = array_sum($c['lifestyle']);
        if ($ledgerLife > 0 && abs($entered - $ledgerLife) > 0.15 * $ledgerLife) {
            $checks[] = ['warning', "Lifestyle in the return ({$n($entered)}) is far from the spending in your records ({$n($ledgerLife)}) (guideline 6.12)."];
        }
        if ($c['total_outflow'] > $c['sources_of_fund'] + (float) ($data['previous_net_wealth'] ?? 0)) {
            $checks[] = ['danger', "Spending ({$n($c['total_outflow'])}) is more than all income, gifts and opening wealth. Show where the money came from (loan, gift, asset sale)."];
        }
        if ((float) ($data['gifts'] ?? 0) > 0) {
            $checks[] = ['info', "Gift of {$n($data['gifts'])}: tax-free only from spouse, parents, children or siblings (siblings from Finance Ordinance 2025), shown in both returns, or remitted from abroad through a bank (guideline 6.8)."];
        }
        if ($ledger['dps_deposits'] > 0 && $c['investment_dps'] <= 0) {
            $checks[] = ['warning', "{$n($ledger['dps_deposits'])} went into DPS during the year but no DPS is in Schedule 5."];
        }

        // Tax-saving tips.
        if ($c['gross_tax'] <= 0) {
            $tips[] = "Taxable income {$n($c['total_income'])} is under the tax-free limit {$n($c['threshold'])}: no tax is due and {$n($c['headroom'])} of room is left.";
            $tips[] = 'With no tax due the investment rebate saves nothing this year, but list every DPS and share purchase so the wealth statement adds up.';
        } else {
            $maxRebate = min($c['total_income'] * $rules['rebate_income_pct'] / 100, $rules['rebate_cap'], $c['gross_tax']);
            $need = $rules['rebate_investment_pct'] > 0 ? $maxRebate * 100 / $rules['rebate_investment_pct'] : 0;
            $extra = max(0, $need - $c['allowable_investment']);
            if ($extra > 1) {
                $save = min($maxRebate, ($c['allowable_investment'] + $extra) * $rules['rebate_investment_pct'] / 100) - $c['rebate'];
                $tips[] = "Investing another {$n($extra)} by 30 June in rebate-eligible schemes (listed shares, savings certificates or govt securities up to 5 lakh, mutual funds up to 5 lakh, life insurance, provident fund, Universal Pension, DPS up to {$n($rules['dps_cap'])}) cuts tax by about {$n($save)}.";
            } else {
                $tips[] = "Eligible investment already earns the full rebate ({$n($c['rebate'])}).";
            }
        }
        if ($ledger['income']['business'] > 0) {
            $tips[] = "Freelance/IT income ({$n($ledger['income']['business'])}) from software development, SaaS, IT support and similar IT-enabled services is tax-exempt until 30 June 2027 if all of it came in through a bank (Sixth Schedule Part 1 para 21): move it to ITES-exempt income if that fits.";
        }
        if ($c['investment_dps'] > $rules['dps_cap']) {
            $tips[] = "DPS above {$n($rules['dps_cap'])} earns no rebate; put the extra into listed shares, savings certificates or Universal Pension.";
        }
        if ($ledger['zakat'] > 0) {
            $tips[] = "Zakat of {$n($ledger['zakat'])} counts for the rebate only if paid to the government Zakat Fund (Sixth Schedule Part 3 para 2(11)).";
        }
        if ($c['salary_exempt'] >= $rules['salary_exempt_cap']) {
            $tips[] = "Salary exemption has hit its cap ({$n($rules['salary_exempt_cap'])}); further raises are fully taxable.";
        }
        if (!$filed && $today <= $due) {
            $tips[] = "Filing by {$due} keeps the rebate and every exemption; a late return loses them (s.174).";
        }
        if ($c['balance'] < 0) {
            $tips[] = "More tax was deducted than due: claim the {$n(-$c['balance'])} refund in the return.";
        }

        return ['checks' => $checks, 'tips' => $tips, 'due' => $due];
    }
}
