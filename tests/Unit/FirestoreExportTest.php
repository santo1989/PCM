<?php

namespace Tests\Unit;

use App\Console\Commands\FirestoreExport;
use PHPUnit\Framework\TestCase;

class FirestoreExportTest extends TestCase
{
    private const ACC = ['CASH' => 'Cash', 'CITY_BANK' => 'City Bank'];

    private function run_(array $ecs, array $hcs, array $proj = []): array
    {
        $cats = [['id' => 5, 'name' => 'Food', 'types' => 'EXPENSE', 'rules' => null, 'monthly_budget' => '1500.00']];
        return FirestoreExport::map($cats, $ecs, $hcs, $proj, self::ACC);
    }

    private function ec(array $o = []): array
    {
        return $o + ['id' => 1, 'date' => '2026-03-04', 'name' => ' Lunch ', 'category_id' => 5, 'types' => 'EXPENSE', 'rules' => null, 'amount' => '1,250.50', 'client' => null];
    }

    private function hc(array $o): array
    {
        return $o + ['name' => 'x', 'date' => '2026-03-04', 'types' => 'SAVE', 'amount' => '10', 'rules' => 'CASH', 'expense_calculation_id' => null, 'transfer_pair_id' => null];
    }

    public function testLinkedCashIsFoldedAndCommasRemoved(): void
    {
        $r = $this->run_([$this->ec()], [$this->hc(['id' => 9, 'types' => 'WIDROWS', 'amount' => '1,250.50', 'expense_calculation_id' => 1])]);
        $this->assertSame([], $r['errors']);
        $this->assertCount(0, $r['data']['cash']);
        $e = $r['data']['entries'][0];
        $this->assertSame(['e1', 'Lunch', '5', '0', 1250.5, 'CASH', 'WIDROWS'], [$e['id'], $e['name'], $e['categoryId'], $e['rule'], $e['amount'], $e['account'], $e['cashType']]);
        $this->assertSame('0', $r['data']['categories'][0]['rule']);
        $this->assertSame(-125050, FirestoreExport::totals($r['data'])['balances']['CASH']);
    }

    public function testTransferPairBecomesOneTransfer(): void
    {
        $r = $this->run_([], [
            $this->hc(['id' => 3, 'types' => 'SAVE', 'rules' => 'CITY_BANK', 'amount' => '500', 'transfer_pair_id' => 4, 'name' => 'in']),
            $this->hc(['id' => 4, 'types' => 'WIDROWS', 'rules' => 'CASH', 'amount' => '500', 'transfer_pair_id' => 3, 'name' => 'out']),
        ]);
        $this->assertSame([], $r['errors']);
        $this->assertCount(1, $r['data']['transfers']);
        $this->assertCount(0, $r['data']['cash']);
        $t = $r['data']['transfers'][0];
        $this->assertSame(['t3', 'CASH', 'CITY_BANK', 500.0, 'out'], [$t['id'], $t['from'], $t['to'], $t['amount'], $t['name']]);
    }

    public function testStandaloneCashAndBudgets(): void
    {
        $r = $this->run_([], [$this->hc(['id' => 7, 'name' => ''])], [
            ['id' => 1, 'category_id' => 5, 'date' => '2026-03-01 00:00:00', 'amount' => '100'],
            ['id' => 2, 'category_id' => 5, 'date' => '2026-03-01 00:00:00', 'amount' => '50.5'],
            ['id' => 3, 'category_id' => 34, 'date' => '2026-03-01 00:00:00', 'amount' => '9'],
            ['id' => 4, 'category_id' => 5, 'date' => '2026-03-01 00:00:00', 'amount' => '0'],
        ]);
        $this->assertSame([], $r['errors']);
        $this->assertSame(['h7', '(no name)', 'CASH', 'SAVE', 10.0], array_values(array_diff_key($r['data']['cash'][0], ['date' => 1])));
        $this->assertSame([['date' => '2026-03-01', 'lines' => ['5' => 150.5]]], $r['data']['budgets']);
    }

    public function testNegativeAmountIsRefused(): void
    {
        $r = $this->run_([$this->ec(['amount' => '-5'])], []);
        $this->assertCount(1, $r['errors']);
        $this->assertStringContainsString('e1', $r['errors'][0]);
    }

    public function testUnknownAccountIsRefused(): void
    {
        $r = $this->run_([], [$this->hc(['id' => 2, 'rules' => 'NOPE'])]);
        $this->assertStringContainsString('h2', implode(' ', $r['errors']));
    }
}
