<?php

namespace App\Services\IncomeTax;

/**
 * Pure: one assessment year's figures → the return (IT-11GA statement, Schedule 1(b), Schedule 5 rebate,
 * IT-10BB lifestyle, IT-10B wealth reconciliation). Income Tax Act 2023; the year's rates come in $rules.
 *
 * $d: salary {line => amount}, other_income {head => amount}, exempt_other (tax-free receipts other than salary),
 *     gifts, investments [{name, amount, kind: dps|other}], tax_deducted, advance_tax, lifestyle {line => amount},
 *     other_outflow, assets {key => amount}, liabilities, previous_net_wealth, category (general|women_65plus|...).
 */
final class Calculator
{
    public const HEADS = ['employment' => 'Income from Employment', 'rent' => 'Income from Rent', 'agriculture' => 'Income from Agriculture',
        'business' => 'Income from Business', 'capital_gain' => 'Income from Capital Gain', 'financial_assets' => 'Income from Financial Assets',
        'other' => 'Income from Other Sources', 'firm' => 'Share of Income from Firm or AoP', 'spouse_minor' => 'Income of Minor or Spouse', 'abroad' => 'Taxable Income from Abroad'];

    public static function compute(array $d, array $r): array
    {
        $n = fn($v) => round(max(0, (float) $v), 2);
        $salary = array_map($n, $d['salary'] ?? []);
        $gross = array_sum($salary);
        // Sixth Schedule Part 1: the lesser of a fraction of salary and a fixed cap is exempt.
        $exempt = round(min($gross * $r['salary_exempt_fraction'], $r['salary_exempt_cap']));
        $heads = array_fill_keys(array_keys(self::HEADS), 0.0);
        $heads['employment'] = max(0, $gross - $exempt);
        foreach ($d['other_income'] ?? [] as $k => $v) if (isset($heads[$k]) && $k !== 'employment') $heads[$k] = $n($v);
        $total = round(array_sum($heads));

        $threshold = $r[$d['category'] ?? 'threshold'] ?? $r['threshold'];
        [$gross_tax, $bands] = self::slabTax($total, $threshold, $r['slabs']);

        // Schedule 5: DPS counts up to its cap; rebate = lesser of % of income, % of allowable investment, fixed cap.
        $dps = $other = 0.0;
        foreach ($d['investments'] ?? [] as $i) ($i['kind'] ?? 'other') === 'dps' ? $dps += $n($i['amount'] ?? 0) : $other += $n($i['amount'] ?? 0);
        $allowable = min($dps, $r['dps_cap']) + $other;
        $rebate = round(min($total * $r['rebate_income_pct'] / 100, $allowable * $r['rebate_investment_pct'] / 100, $r['rebate_cap']));
        $rebate = min($rebate, $gross_tax);
        $net = $gross_tax - $rebate;
        $minimum = $total > $threshold ? (float) $r['minimum_tax'] : 0.0;
        $payable = max($net, $minimum);
        $paid = $n($d['tax_deducted'] ?? 0) + $n($d['advance_tax'] ?? 0);

        // IT-10B: sources of fund - outflows = change in net wealth; the gap is what the audit guideline (6.11) looks at.
        $lifestyle = array_map($n, $d['lifestyle'] ?? []);
        $lifestyleTotal = array_sum($lifestyle) + $paid; // tax paid is lifestyle line 8
        $sources = $total + $exempt + $n($d['exempt_other'] ?? 0) + $n($d['gifts'] ?? 0);
        $outflow = $lifestyleTotal + $n($d['other_outflow'] ?? 0);
        $assets = array_sum(array_map($n, $d['assets'] ?? []));
        $netWealth = $assets - $n($d['liabilities'] ?? 0);
        $expectedNetWealth = $n($d['previous_net_wealth'] ?? 0) + $sources - $outflow;

        return [
            'salary' => $salary, 'gross_salary' => $gross, 'salary_exempt' => $exempt, 'heads' => $heads, 'total_income' => $total,
            'threshold' => $threshold, 'bands' => $bands, 'gross_tax' => $gross_tax,
            'investment_dps' => $dps, 'investment_other' => $other, 'allowable_investment' => $allowable, 'rebate' => $rebate,
            'net_tax' => $net, 'minimum_tax' => $minimum, 'tax_payable' => $payable, 'tax_paid' => $paid,
            'balance' => round($payable - $paid, 2), // positive = to pay with the return, negative = refund
            'lifestyle' => $lifestyle, 'lifestyle_total' => $lifestyleTotal,
            'sources_of_fund' => $sources, 'total_outflow' => $outflow, 'assets_total' => $assets, 'net_wealth' => $netWealth,
            'expected_net_wealth' => $expectedNetWealth, 'wealth_gap' => round($expectedNetWealth - $netWealth, 2),
            'headroom' => max(0, $threshold - $total), // taxable income still below the tax-free limit
        ];
    }

    /** Tax per slab above the tax-free threshold: [total, [[from, to, rate, tax], ...]]. A null slab size is "the rest". */
    public static function slabTax(float $income, float $threshold, array $slabs): array
    {
        $left = max(0, $income - $threshold);
        $from = $threshold;
        $bands = [];
        $tax = 0.0;
        foreach ($slabs as [$size, $rate]) {
            if ($left <= 0) break;
            $part = $size === null ? $left : min($left, $size);
            $t = $part * $rate / 100;
            $bands[] = ['from' => $from, 'to' => $from + $part, 'rate' => $rate, 'tax' => round($t, 2)];
            $tax += $t;
            $left -= $part;
            $from += $part;
        }

        return [round($tax), $bands];
    }

    /** "2026-2027" → [income year start, end] = ['2025-07-01', '2026-06-30']. */
    public static function incomeYear(string $assessmentYear): array
    {
        $y = (int) substr($assessmentYear, 0, 4);

        return [($y - 1) . '-07-01', $y . '-06-30'];
    }
}
