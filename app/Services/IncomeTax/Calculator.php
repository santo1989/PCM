<?php

namespace App\Services\IncomeTax;

/**
 * Pure: one assessment year's figures → the return (IT-11GA statement, Schedule 1(b), Schedule 5 rebate,
 * IT-10BB lifestyle, IT-10B wealth reconciliation, s.174 late-filing tax). Income Tax Act 2023; rates in $rules.
 *
 * $d: salary {line => yearly amount}, other_income {head => amount}, exempt {share_gain|ites|other => amount},
 *     final_income / final_tax (income whose tax at source is the final tax, e.g. savings-certificate interest),
 *     gifts, investments [{name, amount, kind: dps|other}], tax_deducted, other_tds, advance_tax,
 *     lifestyle {line => amount}, other_outflow, assets {key => amount}, liabilities, previous_net_wealth,
 *     category (threshold key), disabled_children, location (dhaka_ctg|other_city|other), new_taxpayer.
 */
final class Calculator
{
    public const HEADS = ['employment' => 'Income from Employment', 'rent' => 'Income from Rent', 'agriculture' => 'Income from Agriculture',
        'business' => 'Income from Business', 'capital_gain' => 'Income from Capital Gain', 'financial_assets' => 'Income from Financial Assets',
        'other' => 'Income from Other Sources', 'firm' => 'Share of Income from Firm or AoP', 'spouse_minor' => 'Income of Minor or Spouse', 'abroad' => 'Taxable Income from Abroad'];

    public const EXEMPT = ['share_gain' => 'Capital gain on listed shares (Sixth Sch. Part 1 para 36)',
        'ites' => 'IT-enabled services income (Sixth Sch. Part 1 para 21)', 'other' => 'Other tax-exempt income'];

    public const SHARE_GAIN_EXEMPT_CAP = 5000000; // Sixth Schedule Part 1 para 36
    public const LATE_RATE = 0.02;                 // s.174, per month
    public const LATE_MAX_MONTHS = 24;

    public static function compute(array $d, array $r, int $monthsLate = 0): array
    {
        $n = fn($v) => round(max(0, (float) $v), 2);
        $salary = array_map($n, $d['salary'] ?? []);
        // "received" (salary from the records) stands in only while no certificate line is entered.
        if (array_sum(array_diff_key($salary, ['received' => 0])) > 0) unset($salary['received']);
        $gross = array_sum($salary);
        // Sixth Schedule Part 1 para 27: the lesser of a fraction of salary and a fixed cap is exempt.
        $salaryExempt = round(min($gross * $r['salary_exempt_fraction'], $r['salary_exempt_cap']));
        $heads = array_fill_keys(array_keys(self::HEADS), 0.0);
        $heads['employment'] = max(0, $gross - $salaryExempt);
        foreach ($d['other_income'] ?? [] as $k => $v) if (isset($heads[$k]) && $k !== 'employment') $heads[$k] = $n($v);

        $exempt = array_map($n, array_intersect_key($d['exempt'] ?? [], self::EXEMPT));
        $exempt['other'] = ($exempt['other'] ?? 0) + $n($d['exempt_other'] ?? 0); // older saved years
        $cap = self::SHARE_GAIN_EXEMPT_CAP;
        if (($exempt['share_gain'] ?? 0) > $cap) { // the part above the cap is a taxable capital gain
            $heads['capital_gain'] += $exempt['share_gain'] - $cap;
            $exempt['share_gain'] = $cap;
        }
        $exemptTotal = array_sum($exempt);
        $total = round(array_sum($heads));

        $threshold = (float) ($r[$d['category'] ?? 'threshold'] ?? $r['threshold'])
            + (int) ($d['disabled_children'] ?? 0) * (float) ($r['disabled_child_extra'] ?? 0);
        [$grossTax, $bands] = self::slabTax($total, $threshold, $r['slabs']);

        // Schedule 5: DPS counts up to its cap; rebate = lesser of % of income, % of allowable investment, fixed cap.
        $dps = $other = 0.0;
        foreach ($d['investments'] ?? [] as $i) ($i['kind'] ?? 'other') === 'dps' ? $dps += $n($i['amount'] ?? 0) : $other += $n($i['amount'] ?? 0);
        $allowable = min($dps, $r['dps_cap']) + $other;
        $rebate = min(round(min($total * $r['rebate_income_pct'] / 100, $allowable * $r['rebate_investment_pct'] / 100, $r['rebate_cap'])), $grossTax);
        $net = $grossTax - $rebate;
        $minimum = $total > $threshold ? self::minimumTax($d, $r) : 0.0;
        $regular = max($net, $minimum);

        // Income whose tax at source is the final tax (Ordinance 52/2025 s.163(11)): outside the slabs, its TDS is its tax.
        $finalIncome = $n($d['final_income'] ?? 0);
        $finalTax = $n($d['final_tax'] ?? 0);
        $payable = $regular + $finalTax;
        $paid = $n($d['tax_deducted'] ?? 0) + $n($d['other_tds'] ?? 0) + $n($d['advance_tax'] ?? 0) + $finalTax;

        // s.174 late return: tax without the rebate and without exemptions other than salary and family gifts,
        // plus 2% a month on the unpaid part. A = B + (B - C) x D x 0.02.
        $late = null;
        if ($monthsLate > 0) {
            $lateIncome = $total + $exemptTotal;
            [$b] = self::slabTax($lateIncome, $threshold, $r['slabs']);
            $b = max($b, $lateIncome > $threshold ? self::minimumTax($d, $r) : 0) + $finalTax;
            $interest = round(max(0, $b - $paid) * $monthsLate * self::LATE_RATE);
            $late = ['months' => $monthsLate, 'income' => $lateIncome, 'tax' => $b, 'interest' => $interest, 'payable' => $b + $interest,
                'extra' => $b + $interest - $payable];
            $payable = $b + $interest;
        }

        // IT-10B: sources of fund - outflows = change in net wealth; the gap is what the audit guideline (6.11) looks at.
        $lifestyle = array_map($n, $d['lifestyle'] ?? []);
        $lifestyleTotal = array_sum($lifestyle) + $paid; // tax paid is lifestyle line 8
        $sources = $total + $salaryExempt + $exemptTotal + $finalIncome + $n($d['gifts'] ?? 0);
        $outflow = $lifestyleTotal + $n($d['other_outflow'] ?? 0);
        $assets = array_sum(array_map($n, $d['assets'] ?? []));
        $netWealth = $assets - $n($d['liabilities'] ?? 0);
        $expectedNetWealth = (float) ($d['previous_net_wealth'] ?? 0) + $sources - $outflow;

        return [
            'salary' => $salary, 'gross_salary' => $gross, 'salary_exempt' => $salaryExempt, 'heads' => $heads, 'total_income' => $total,
            'exempt' => $exempt, 'exempt_total' => $exemptTotal, 'final_income' => $finalIncome, 'final_tax' => $finalTax,
            'threshold' => $threshold, 'bands' => $bands, 'gross_tax' => $grossTax,
            'investment_dps' => $dps, 'investment_other' => $other, 'allowable_investment' => $allowable, 'rebate' => $rebate,
            'net_tax' => $net, 'minimum_tax' => $minimum, 'regular_tax' => $regular, 'tax_payable' => $payable, 'tax_paid' => $paid,
            'late' => $late,
            'balance' => round($payable - $paid, 2), // positive = to pay with the return, negative = refund
            'lifestyle' => $lifestyle, 'lifestyle_total' => $lifestyleTotal,
            'sources_of_fund' => $sources, 'total_outflow' => $outflow, 'assets_total' => $assets, 'net_wealth' => $netWealth,
            'expected_net_wealth' => $expectedNetWealth, 'wealth_gap' => round($expectedNetWealth - $netWealth, 2),
            'headroom' => max(0, $threshold - $total), // taxable income still below the tax-free limit
        ];
    }

    /** Minimum tax: by area before AY 2026-27, one flat amount after (1,000 for a first return). */
    public static function minimumTax(array $d, array $r): float
    {
        if (!empty($d['new_taxpayer']) && !empty($r['minimum_tax_new'])) return (float) $r['minimum_tax_new'];
        if (!empty($r['minimum_tax_by_area'])) return (float) ($r['minimum_tax_by_area'][$d['location'] ?? 'dhaka_ctg'] ?? $r['minimum_tax']);

        return (float) $r['minimum_tax'];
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

    /** Assessment year "2026-2027" → its income year [start, end] = ['2025-07-01', '2026-06-30']. */
    public static function incomeYear(string $assessmentYear): array
    {
        $y = (int) substr($assessmentYear, 0, 4);

        return [($y - 1) . '-07-01', $y . '-06-30'];
    }

    /** Income year "2025-2026" ↔ assessment year "2026-2027". */
    public static function assessmentYearOf(string $incomeYear): string
    {
        $y = (int) substr($incomeYear, 0, 4) + 1;

        return $y . '-' . ($y + 1);
    }

    public static function incomeYearOf(string $assessmentYear): string
    {
        $y = (int) substr($assessmentYear, 0, 4) - 1;

        return $y . '-' . ($y + 1);
    }

    /** s.174 D: months after the due date (part of a month counts as a full one), at most 24; 0 when on time. */
    public static function monthsLate(string $due, string $filedOrToday): int
    {
        if ($filedOrToday <= $due) return 0;
        $diff = (new \DateTime($due))->diff(new \DateTime($filedOrToday));
        $m = $diff->y * 12 + $diff->m + ($diff->d > 0 ? 1 : 0);

        return min(max(1, $m), self::LATE_MAX_MONTHS);
    }
}
