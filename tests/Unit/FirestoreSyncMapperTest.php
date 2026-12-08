<?php

namespace Tests\Unit;

use App\Services\Firestore\BadDocument;
use App\Services\Firestore\Mapper;
use App\Services\Firestore\Months;
use App\Services\Firestore\Reconcile;
use App\Services\Firestore\Value;
use PHPUnit\Framework\TestCase;

/** Made-up data only. Month cases are the ones in firebase-app/tests/model.test.mjs. */
class FirestoreSyncMapperTest extends TestCase
{
    private const ACC = ['CASH' => 'Cash', 'CITY_BANK' => 'City Bank', 'DPS' => 'DPS', 'PETI' => 'Peti Cash'];

    private array $entry = ['date' => '2026-11-05', 'name' => 'Rent', 'categoryId' => '2', 'type' => 'EXPENSE', 'rule' => 'NEEDS', 'amount' => 9000.1, 'account' => 'CITY_BANK', 'cashType' => 'WIDROWS'];

    // ---------- months: parity with model.js ----------

    public function testDeltaAndChange(): void
    {
        $this->assertSame(['2026-11' => ['e.05.2' => 900010, 'a.CITY_BANK' => -900010]], Months::delta('entry', $this->entry));
        $this->assertSame([], Months::change('entry', $this->entry, $this->entry));
        $moved = ['date' => '2026-12-01', 'amount' => 10] + $this->entry;
        $this->assertEquals(['2026-11' => ['e.05.2' => -900010, 'a.CITY_BANK' => 900010], '2026-12' => ['e.01.2' => 1000, 'a.CITY_BANK' => -1000]], Months::change('entry', $this->entry, $moved));
        $this->assertSame(['2026-11' => ['a.CITY_BANK' => -500, 'a.DPS' => 500]], Months::delta('transfer', ['date' => '2026-11-05', 'name' => 't', 'from' => 'CITY_BANK', 'to' => 'DPS', 'amount' => 5]));
        $this->assertEquals(['e' => ['05' => [2 => 3]], 'a' => ['X' => 1]], Months::nest(['e.05.2' => 3, 'a.X' => 1]));
        $this->assertSame(['2026-11' => ['a.PETI' => 10055]], Months::delta('cash', ['date' => '2026-11-02', 'name' => 'x', 'account' => 'PETI', 'type' => 'SAVE', 'amount' => 100.55]));
        $this->assertSame([], Months::delta('cash', ['date' => '2026-11-02', 'name' => 'x', 'account' => 'PETI', 'type' => 'SAVE', 'amount' => 0]));
    }

    public function testDeleteIsTheExactNegative(): void
    {
        $d = Months::change('entry', $this->entry, null);
        $this->assertSame(['2026-11' => ['e.05.2' => -900010, 'a.CITY_BANK' => 900010]], $d);
        $this->assertSame([], Months::merge($d, Months::delta('entry', $this->entry)));
    }

    public function testBuildMatchesTheJsBalances(): void
    {
        $m = Months::build([
            'entries' => [$this->entry, ['categoryId' => '34', 'amount' => 500, 'account' => null, 'cashType' => null] + $this->entry,
                ['date' => '2026-11-01', 'name' => 'Salary', 'categoryId' => '1', 'type' => 'INCOME', 'rule' => '0', 'amount' => 40000, 'account' => 'CITY_BANK', 'cashType' => 'SAVE']],
            'transfers' => [['date' => '2026-11-02', 'name' => 'to dps', 'from' => 'CITY_BANK', 'to' => 'DPS', 'amount' => 1000]],
            'cash' => [['date' => '2026-10-31', 'name' => 'open', 'account' => 'PETI', 'type' => 'SAVE', 'amount' => 100.55]],
        ]);
        $bal = [];
        foreach ($m as $paths) foreach ($paths as $k => $v) if (str_starts_with($k, 'a.')) $bal[$k] = ($bal[$k] ?? 0) + $v;
        $this->assertSame(['a.CITY_BANK' => 2999990, 'a.DPS' => 100000, 'a.PETI' => 10055], $bal);
        $this->assertSame(['a.CITY_BANK' => 1, 'e.05.2' => 2], Months::flatten(['a' => ['CITY_BANK' => 1], 'e' => ['05' => ['2' => 2]]]));
    }

    // ---------- Firestore values ----------

    public function testValueRoundTrip(): void
    {
        $doc = ['s' => 'x', 'i' => 5, 'f' => 1.5, 'b' => true, 'n' => null, 'l' => [1, 'a'], 'm' => ['k' => 2], 'e' => []];
        $enc = Value::fields($doc);
        $this->assertSame('5', $enc->i['integerValue']);
        $this->assertSame(1.5, $enc->f['doubleValue']);
        $this->assertSame(['nullValue' => null], $enc->n);
        $this->assertSame($doc, Value::decodeFields(json_decode(json_encode($enc), true)));
        $this->assertSame('{}', json_encode(Value::fields([])));
        $this->assertSame(['timestampValue' => '2023-11-14T22:13:20Z'], Value::encode(new \DateTimeImmutable('@1700000000')));
    }

    // ---------- MySQL -> Firestore ----------

    private function ec(array $o = []): array
    {
        return $o + ['id' => 7, 'date' => '2026-03-04', 'name' => 'Lunch', 'category_id' => 5, 'types' => 'EXPENSE', 'rules' => null, 'amount' => '1,250.50', 'client' => null];
    }

    private function hc(array $o): array
    {
        return $o + ['name' => 'x', 'date' => '2026-03-04', 'types' => 'WIDROWS', 'amount' => '1250.50', 'rules' => 'CASH', 'expense_calculation_id' => null, 'transfer_pair_id' => null];
    }

    public function testEntryWithLinkedCashIsOneDocument(): void
    {
        $e = Mapper::entry($this->ec(), [$this->hc(['id' => 9, 'expense_calculation_id' => 7])], self::ACC, fn ($id) => "web$id");
        $this->assertSame('e7', $e['id']);
        $this->assertSame(['date' => '2026-03-04', 'name' => 'Lunch', 'categoryId' => 'web5', 'type' => 'EXPENSE', 'rule' => '0', 'amount' => 1250.5, 'client' => null, 'account' => 'CASH', 'cashType' => 'WIDROWS'], $e['data']);
    }

    public function testTransferPairAndPlainCash(): void
    {
        $a = $this->hc(['id' => 3, 'types' => 'WIDROWS', 'rules' => 'CASH', 'transfer_pair_id' => 4]);
        $b = $this->hc(['id' => 4, 'types' => 'SAVE', 'rules' => 'DPS', 'transfer_pair_id' => 3]);
        foreach ([[$a, $b], [$b, $a]] as [$h, $p]) {
            $t = Mapper::cash($h, $p, self::ACC);
            $this->assertSame(['transfers', 't3'], [$t['collection'], $t['id']]);
            $this->assertSame(['date' => '2026-03-04', 'name' => 'x', 'from' => 'CASH', 'to' => 'DPS', 'amount' => 1250.5], $t['data']);
        }
        $c = Mapper::cash($this->hc(['id' => 11, 'types' => 'SAVE']), null, self::ACC);
        $this->assertSame(['cash', 'h11', 'SAVE'], [$c['collection'], $c['id'], $c['data']['type']]);
    }

    public function testUnmappableRowIsRefused(): void
    {
        $this->expectException(BadDocument::class);
        Mapper::entry($this->ec(['amount' => 'abc']), [], self::ACC);
    }

    public function testBudgetOfOneDate(): void
    {
        $rows = [['id' => 1, 'category_id' => 5, 'date' => '2026-03-01 00:00:00', 'amount' => '100'], ['id' => 2, 'category_id' => 5, 'date' => '2026-03-01', 'amount' => '50.5'],
            ['id' => 3, 'category_id' => 34, 'date' => '2026-03-01', 'amount' => '9'], ['id' => 4, 'category_id' => 6, 'date' => '2026-04-01', 'amount' => '9']];
        $this->assertSame(['date' => '2026-03-01', 'lines' => ['5' => 150.5]], Mapper::budget('2026-03-01', $rows));
        $this->assertNull(Mapper::budget('2026-05-01', $rows));
    }

    public function testLegacyShapesAndIds(): void
    {
        $t = Mapper::legacy('stockTrades', ['id' => 12, 'date' => '2026-01-02', 'side' => 'Buy', 'symbol' => 'abc', 'market' => 'Public', 'qty' => '10', 'rate' => '5.5000000000', 'commission' => '1.2', 'note' => '', 'lot_id' => 3]);
        $this->assertSame('t000012', $t['id']);
        $this->assertSame(['date' => '2026-01-02', 'side' => 'Buy', 'symbol' => 'ABC', 'market' => 'Public', 'qty' => 10, 'rate' => 5.5, 'commission' => 1.2, 'note' => null, 'lotId' => 't000003'], $t['data']);
        $r = Mapper::legacy('recurring', ['id' => 2, 'kind' => 'income', 'name' => 'Pay', 'category_id' => 1, 'from_account' => null, 'to_account' => null, 'amount' => '100.00', 'day_of_month' => 5, 'start_date' => '2026-01-01',
            'end_date' => null, 'next_run_on' => '2026-02-05', 'last_run_on' => null, 'is_active' => 1]);
        $this->assertSame(['x000002', '1', true, 5], [$r['id'], $r['data']['categoryId'], $r['data']['isActive'], $r['data']['dayOfMonth']]);
        $i = Mapper::legacy('ventureInvoices', ['id' => 1, 'venture' => 'freelance', 'type' => 'Invoice', 'number' => 'N1', 'client' => 'C', 'bill_to' => null, 'date' => '2026-01-01', 'due_date' => null,
            'items' => '[{"description":"a","period":"","qty":2,"rate":10}]', 'total' => '20.00', 'notes' => null, 'schedule_id' => null], null, [['date' => '2026-01-09', 'amount' => '5', 'account' => 'CASH', 'entry_id' => 'e4']]);
        $this->assertSame([['date' => '2026-01-09', 'amount' => 5.0, 'account' => 'CASH', 'entryId' => 'e4']], $i['data']['payments']);
        $this->assertSame([['description' => 'a', 'period' => '', 'qty' => 2.0, 'rate' => 10.0]], $i['data']['items']);
        $this->assertSame('e12', Mapper::docId('entries', 12));
        $this->assertSame(12, Mapper::rowId('stockTrades', 't000012'));
        $this->assertNull(Mapper::rowId('stockTrades', 't12'));
        $this->assertNull(Mapper::rowId('entries', 'aB3xK9'));
        $this->assertSame(5, Mapper::rowId('categories', '5'));
    }

    // ---------- Firestore -> MySQL (trust boundary) ----------

    private function ref(): \Closure
    {
        return fn ($coll, $doc) => $coll === 'categories' && in_array((string) $doc, ['5', 'webcat'], true) ? 5 : null;
    }

    public function testEntryFromFirestore(): void
    {
        $d = ['date' => '2026-03-04', 'name' => ' Lunch ', 'categoryId' => 'webcat', 'type' => 'EXPENSE', 'rule' => 'WANTS', 'amount' => 1250.5, 'account' => 'CASH', 'cashType' => 'WIDROWS', 'client' => null];
        $r = Mapper::toRow('entries', 'abc', $d, self::ACC, $this->ref());
        $this->assertSame(['name' => 'Lunch', 'date' => '2026-03-04', 'category_id' => 5, 'types' => 'EXPENSE', 'rules' => 'WANTS', 'amount' => '1250.5', 'client' => null], $r['ec']);
        $this->assertSame(['name' => 'Lunch', 'date' => '2026-03-04', 'amount' => '1250.5', 'types' => 'WIDROWS', 'rules' => 'CASH'], $r['hc']);
        $r = Mapper::toRow('entries', 'abc', ['account' => null, 'cashType' => null, 'amount' => 100, 'rule' => '0'] + $d, self::ACC, $this->ref());
        $this->assertNull($r['hc']);
        $this->assertSame([null, '100'], [$r['ec']['rules'], $r['ec']['amount']]);
    }

    /** @dataProvider badEntries */
    public function testBadEntriesAreRefused(array $patch): void
    {
        $d = ['date' => '2026-03-04', 'name' => 'x', 'categoryId' => '5', 'type' => 'EXPENSE', 'rule' => '0', 'amount' => 10, 'account' => 'CASH', 'cashType' => 'SAVE', 'client' => null];
        $this->expectException(BadDocument::class);
        Mapper::toRow('entries', 'abc', $patch + $d, self::ACC, $this->ref());
    }

    public function badEntries(): array
    {
        return ['date' => [['date' => '2026-02-30']], 'negative' => [['amount' => -1]], 'string amount' => [['amount' => '10']], 'huge' => [['amount' => 1e12]], 'type' => [['type' => 'LOAN']],
            'account' => [['account' => 'NOPE']], 'account without direction' => [['cashType' => null]], 'direction' => [['cashType' => 'X']], 'unknown category' => [['categoryId' => 'zzz']],
            'empty name' => [['name' => '  ']], 'long name' => [['name' => str_repeat('a', 192)]]];
    }

    public function testTransferCashCategoryBudgetFromFirestore(): void
    {
        $t = Mapper::toRow('transfers', 'w', ['date' => '2026-03-04', 'name' => 'mv', 'from' => 'CASH', 'to' => 'DPS', 'amount' => 5], self::ACC, $this->ref());
        $this->assertSame(['WIDROWS', 'CASH', 'SAVE', 'DPS'], [$t['out']['types'], $t['out']['rules'], $t['in']['types'], $t['in']['rules']]);
        $this->assertSame('SAVE', Mapper::toRow('cash', 'w', ['date' => '2026-03-04', 'name' => 'o', 'account' => 'PETI', 'type' => 'SAVE', 'amount' => 0], self::ACC, $this->ref())['types']);
        $c = Mapper::toRow('categories', '9', ['name' => 'Food', 'type' => 'EXPENSE', 'rule' => '0', 'monthlyBudget' => 0], self::ACC, $this->ref());
        $this->assertSame([null, null], [$c['rules'], $c['monthly_budget']]);
        $b = Mapper::toRow('budgets', '2026-03-01', ['date' => '2026-03-01', 'lines' => ['webcat' => 10.5, '5' => 0]], self::ACC, $this->ref());
        $this->assertSame(['date' => '2026-03-01', 'lines' => [5 => 10.5]], $b);
        foreach ([['transfers', ['date' => '2026-03-04', 'name' => 'mv', 'from' => 'CASH', 'to' => 'CASH', 'amount' => 5]], ['cash', ['date' => '2026-03-04', 'name' => 'o', 'account' => 'X', 'type' => 'SAVE', 'amount' => 1]],
            ['categories', ['name' => 'F', 'type' => 'LOAN']], ['budgets', ['date' => '2026-03-02', 'lines' => []]], ['nope', []]] as [$c, $d]) {
            try {
                Mapper::toRow($c, '2026-03-01', $d, self::ACC, $this->ref());
                $this->fail("$c accepted");
            } catch (BadDocument $e) {
                $this->assertStringContainsString($c, $e->getMessage());
            }
        }
    }

    public function testLegacyFromFirestore(): void
    {
        $sym = Mapper::toRow('stockSymbols', 'ABC', ['symbol' => 'ABC', 'company' => null, 'category' => 'A', 'price' => 10.5, 'prevClose' => null, 'priceDate' => '2026-01-01'], self::ACC, $this->ref());
        $this->assertSame(['ABC', 10.5, null], [$sym['symbol'], $sym['price'], $sym['prev_close']]);
        $trade = ['date' => '2026-01-02', 'side' => 'Buy', 'symbol' => 'ABC', 'market' => 'Public', 'qty' => 10, 'rate' => 5.5, 'commission' => 1.2, 'note' => null, 'lotId' => null];
        $this->assertSame(10, Mapper::toRow('stockTrades', 'w', $trade, self::ACC, $this->ref(), ['ABC'])['qty']);
        foreach ([['symbol' => 'ZZZ'], ['qty' => 1.5], ['qty' => 0], ['side' => 'Hold'], ['rate' => 0], ['lotId' => 'ghost']] as $patch) {
            try {
                Mapper::toRow('stockTrades', 'w', $patch + $trade, self::ACC, $this->ref(), ['ABC']);
                $this->fail('bad trade accepted');
            } catch (BadDocument $e) {
                $this->addToAssertionCount(1);
            }
        }
        $inv = ['venture' => 'freelance', 'type' => 'Invoice', 'number' => 'N1', 'client' => 'C', 'billTo' => null, 'date' => '2026-01-01', 'dueDate' => null,
            'items' => [['description' => 'a', 'period' => '', 'qty' => 2, 'rate' => 10]], 'total' => 20, 'notes' => null, 'scheduleId' => null, 'payments' => []];
        $this->assertSame(20, Mapper::toRow('ventureInvoices', 'w', $inv, self::ACC, $this->ref())['total']);
        $this->expectException(BadDocument::class);
        Mapper::toRow('ventureInvoices', 'w', ['venture' => 'other'] + $inv, self::ACC, $this->ref());
    }

    public function testRecurringAndMemoryFromFirestore(): void
    {
        $rec = ['kind' => 'transfer', 'name' => 'Save', 'categoryId' => null, 'fromAccount' => 'CASH', 'toAccount' => 'DPS', 'amount' => 100, 'dayOfMonth' => 31, 'startDate' => '2026-01-01', 'endDate' => null, 'nextRunOn' => null, 'lastRunOn' => null, 'isActive' => true];
        $this->assertSame(['transfer', null, 'CASH'], array_values(array_intersect_key(Mapper::toRow('recurring', 'w', $rec, self::ACC, $this->ref()), array_flip(['kind', 'category_id', 'from_account']))));
        $this->assertSame('5', Mapper::toRow('buddyMemories', 'w', ['kind' => 'alias', 'term' => 'lunch', 'value' => 'webcat'], self::ACC, $this->ref())['value']);
        $this->expectException(BadDocument::class);
        Mapper::toRow('recurring', 'w', ['dayOfMonth' => 32] + $rec, self::ACC, $this->ref());
    }

    // ---------- reconcile ----------

    public function testDiffAndSameIgnoreNullsAndFloatNoise(): void
    {
        $d = Reconcile::diff(['a' => ['x' => 1.0, 'n' => null], 'b' => ['x' => 1], 'c' => ['x' => 1]], ['a' => ['x' => 1.00001], 'b' => ['x' => 2], 'z' => ['x' => 1]]);
        $this->assertSame(['only_pc' => ['c'], 'only_fs' => ['z'], 'differ' => ['b']], $d);
    }
}
