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

    public function test_review_flags_undeclared_income_and_wealth_gap_and_suggests_investment()
    {
        $c = Calculator::compute(["salary" => ["basic" => 1500000], "assets" => ["bank" => 100]], $this->rules);
        $ledger = ["to" => "2026-06-30", "salary_received" => 1500000, "other_income" => ["FREELANCING INCOME" => ["head" => "business", "amount" => 5000]],
            "lifestyle" => [1 => 0], "dps_deposits" => 0];
        $r = \App\Services\IncomeTax\Review::run($c, ["salary" => ["basic" => 1500000]], $this->rules + ["verified" => true], $ledger, null, "2026-12-18");
        $text = implode(" | ", array_column($r["checks"], 1));
        $this->assertStringContainsString("deadline (2026-11-30) has passed", $text);
        $this->assertStringContainsString("FREELANCING INCOME", $text);
        $this->assertStringContainsString("does not reconcile", $text);
        $this->assertStringContainsString("matches the salary", $text);
        // max rebate min(3% of 1,000,000, cap) = 30,000 needs 200,000 invested at 15%.
        $this->assertStringContainsString("Investing another 200,000", $r["tips"][0]);
        $this->assertStringContainsString("cut tax by about 30,000", $r["tips"][0]);
    }

    public function test_slab_text_round_trip()
    {
        $s = \App\Http\Controllers\IncomeTaxController::parseSlabs("300000:10, 400000:15, rest:30");
        $this->assertSame([[300000, 10.0], [400000, 15.0], [null, 30.0]], $s);
        $this->assertNull(\App\Http\Controllers\IncomeTaxController::parseSlabs("300000-10"));
        $this->assertSame("300000:10, 400000:15, rest:30", \App\Http\Controllers\IncomeTaxController::slabText($s));
    }
}
