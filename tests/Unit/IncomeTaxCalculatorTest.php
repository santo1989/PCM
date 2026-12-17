<?php

namespace Tests\Unit;

use App\Services\IncomeTax\Calculator;
use PHPUnit\Framework\TestCase;

/** Made-up figures only. */
class IncomeTaxCalculatorTest extends TestCase
{
    private array $rules = [
        'threshold' => 375000, 'slabs' => [[300000, 10], [400000, 15], [500000, 20], [2000000, 25], [null, 30]],
        'salary_exempt_fraction' => 1 / 3, 'salary_exempt_cap' => 500000,
        'rebate_income_pct' => 3, 'rebate_investment_pct' => 15, 'rebate_cap' => 1000000, 'dps_cap' => 120000, 'minimum_tax' => 5000,
    ];

    public function test_salary_below_the_threshold_pays_nothing()
    {
        $r = Calculator::compute(['salary' => ['basic' => 300000, 'house_rent' => 150000, 'festival_bonus' => 50000]], $this->rules);
        $this->assertEquals(500000, $r['gross_salary']);
        $this->assertEquals(166667, $r['salary_exempt']); // one third
        $this->assertEquals(333333, $r['total_income']);
        $this->assertEquals(0, $r['tax_payable']);
        $this->assertEquals(41667, $r['headroom']);
    }

    public function test_slabs_rebate_and_minimum_tax()
    {
        // Salary 1,500,000: exempt 500,000 cap? one third = 500,000 exactly → total 1,000,000.
        $r = Calculator::compute(['salary' => ['basic' => 1500000], 'investments' => [['kind' => 'dps', 'amount' => 200000], ['kind' => 'other', 'amount' => 50000]], 'tax_deducted' => 30000], $this->rules);
        $this->assertEquals(1000000, $r['total_income']);
        // 300,000 @10% + 325,000 @15% = 30,000 + 48,750
        $this->assertEquals(78750, $r['gross_tax']);
        $this->assertEquals(170000, $r['allowable_investment']); // DPS capped at 120,000
        $this->assertEquals(25500, $r['rebate']); // min(30,000, 25,500, cap)
        $this->assertEquals(53250, $r['tax_payable']);
        $this->assertEquals(23250, $r['balance']);

        $low = Calculator::compute(['salary' => ['basic' => 600000]], $this->rules); // total 400,000: tax 2,500 < minimum
        $this->assertEquals(2500, $low['net_tax']);
        $this->assertEquals(5000, $low['tax_payable']);
    }

    public function test_exemption_cap_and_wealth_reconciliation()
    {
        $r = Calculator::compute(['salary' => ['basic' => 3000000], 'gifts' => 60000, 'lifestyle' => [1 => 400000], 'assets' => ['dps' => 60000], 'previous_net_wealth' => 0], $this->rules);
        $this->assertEquals(500000, $r['salary_exempt']); // capped
        $this->assertEquals(2500000 + 500000 + 60000 - 400000 - $r['tax_paid'], $r['expected_net_wealth']);
        $this->assertEquals($r['expected_net_wealth'] - 60000, $r['wealth_gap']);
        $this->assertSame(['2025-07-01', '2026-06-30'], Calculator::incomeYear('2026-2027'));
    }

    private function ledger(array $over = []): array
    {
        $months = [];
        foreach (["2025-07","2025-08","2025-09","2025-10","2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06"] as $m) $months[$m] = ["salary" => 125000, "bonus" => 0];
        return $over + ["from" => "2025-07-01", "to" => "2026-06-30", "salary_received" => 1500000, "months" => $months,
            "income" => ["business" => 5000, "interest" => 0, "share_gain" => 0, "gift" => 0], "dividend_gross" => 0, "dividend_tax" => 0,
            "lifestyle" => [1 => 0], "wealth" => ["bank" => 100, "liabilities" => 0], "deposits" => [], "dps_deposits" => 0, "shares_bought" => 0, "zakat" => 1000];
    }

    public function test_review_flags_late_filing_undeclared_income_and_wealth_gap_and_suggests_investment()
    {
        $data = ["salary" => ["basic" => 1500000], "other_income" => [], "assets" => ["bank" => 100]];
        $c = Calculator::compute($data, $this->rules);
        $r = \App\Services\IncomeTax\Review::run($c, $data, $this->rules + ["verified" => true], $this->ledger(), null, "2026-12-18", ["other_income" => [], "salary" => 1]);
        $text = implode(" | ", array_column($r["checks"], 1));
        $this->assertStringContainsString("due date (2026-11-30) has passed", $text);
        $this->assertStringContainsString("freelance/IT income", $text);
        $this->assertStringContainsString("does not reconcile", $text);
        $this->assertStringContainsString("matches the salary", $text);
        // max rebate min(3% of 1,000,000, cap) = 30,000 needs 200,000 invested at 15%.
        $this->assertStringContainsString("Investing another 200,000", $r["tips"][0]);
        $this->assertStringContainsString("cuts tax by about 30,000", $r["tips"][0]);
        $all = implode(" | ", $r["tips"]);
        $this->assertStringContainsString("Sixth Schedule Part 1 para 21", $all);
        $this->assertStringContainsString("Zakat Fund", $all);

        $filed = \App\Services\IncomeTax\Review::run($c, $data + ["filed_on" => "2026-11-20"], $this->rules, $this->ledger(), null, "2026-12-18");
        $this->assertStringContainsString("filed on 2026-11-20, before the due date", implode(" | ", array_column($filed["checks"], 1)));
    }

    public function test_late_filing_loses_rebate_and_exemptions_and_adds_two_percent_a_month()
    {
        $this->assertSame(0, Calculator::monthsLate("2026-11-30", "2026-11-30"));
        $this->assertSame(1, Calculator::monthsLate("2026-11-30", "2026-12-18"));
        $this->assertSame(2, Calculator::monthsLate("2026-11-30", "2027-01-04"));
        $this->assertSame(24, Calculator::monthsLate("2026-11-30", "2030-01-01"));

        // Salary 1,500,000 (taxable 1,000,000), ITES-exempt 100,000, investment rebate 7,500 on time.
        $d = ["salary" => ["basic" => 1500000], "exempt" => ["ites" => 100000], "investments" => [["kind" => "other", "amount" => 50000]], "tax_deducted" => 20000];
        $ontime = Calculator::compute($d, $this->rules);
        $this->assertEquals(78750 - 7500, $ontime["tax_payable"]);
        $late = Calculator::compute($d, $this->rules, 2);
        // Late: 1,100,000 taxable (ITES exemption lost, salary exemption kept), no rebate: 300,000@10% + 400,000@15% + 25,000@20% = 95,000.
        $this->assertEquals(95000, $late["late"]["tax"]);
        $this->assertEquals(round((95000 - 20000) * 2 * 0.02), $late["late"]["interest"]);
        $this->assertEquals(95000 + 3000, $late["tax_payable"]);
    }

    public function test_received_salary_final_tax_share_gain_cap_and_minimum_tax_by_area()
    {
        // Records stand in for the certificate only until a certificate line is entered.
        $this->assertEquals(600000, Calculator::compute(["salary" => ["received" => 600000]], $this->rules)["gross_salary"]);
        $this->assertEquals(500000, Calculator::compute(["salary" => ["received" => 600000, "basic" => 500000]], $this->rules)["gross_salary"]);

        // Final-tax income is outside the slabs: its TDS is its tax, so the balance does not move.
        $r = Calculator::compute(["salary" => ["basic" => 300000], "final_income" => 50000, "final_tax" => 5000], $this->rules);
        $this->assertEquals(0, $r["balance"]);
        $this->assertEquals(5000, $r["tax_payable"]);

        // Listed-share gain above 50 lakh becomes a taxable capital gain.
        $g = Calculator::compute(["exempt" => ["share_gain" => 5200000]], $this->rules);
        $this->assertEquals(200000, $g["heads"]["capital_gain"]);
        $this->assertEquals(5000000, $g["exempt"]["share_gain"]);

        $area = $this->rules + ["minimum_tax_by_area" => ["dhaka_ctg" => 5000, "other_city" => 4000, "other" => 3000]];
        $this->assertEquals(3000, Calculator::minimumTax(["location" => "other"], $area));
        $this->assertEquals(1000, Calculator::minimumTax(["new_taxpayer" => true], $this->rules + ["minimum_tax_new" => 1000]));
        // Disabled child adds to the tax-free limit.
        $this->assertEquals(425000, Calculator::compute(["disabled_children" => 1], $this->rules + ["disabled_child_extra" => 50000])["threshold"]);

        $this->assertSame("2026-2027", Calculator::assessmentYearOf("2025-2026"));
        $this->assertSame("2025-2026", Calculator::incomeYearOf("2026-2027"));
    }

    public function test_slab_text_round_trip()
    {
        $s = \App\Http\Controllers\IncomeTaxController::parseSlabs("300000:10, 400000:15, rest:30");
        $this->assertSame([[300000, 10.0], [400000, 15.0], [null, 30.0]], $s);
        $this->assertNull(\App\Http\Controllers\IncomeTaxController::parseSlabs("300000-10"));
        $this->assertSame("300000:10, 400000:15, rest:30", \App\Http\Controllers\IncomeTaxController::slabText($s));
    }
}
