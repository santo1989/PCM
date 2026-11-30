<?php

namespace Tests\Unit;

use App\Services\StockDocumentImport as Import;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** No database. Made-up data only: this repository is public. */
class StockDocumentImportTest extends TestCase
{
    private function note(array $trade = [], array $doc = []): array
    {
        $t = $trade + ['side' => 'Buy', 'market' => 'PUBLIC', 'symbol' => 'AAA', 'qty' => 100, 'rate' => 10, 'amount' => 1000, 'commission' => 4, 'net' => 1004];

        return $doc + ['type' => 'trade_confirmation', 'from' => '2026-01-05', 'to' => '2026-01-05', 'confirmation_no' => '1-2', 'trades' => [$t],
            'total_buy' => $t['side'] === 'Buy' ? $t['amount'] : null, 'total_sell' => $t['side'] === 'Buy' ? null : $t['amount']];
    }

    private function statement(array $doc = []): array
    {
        return $doc + ['type' => 'portfolio', 'as_on' => '2026-01-06', 'printed_at' => '2026-01-05 18:30',
            'holdings' => [['symbol' => 'AAA', 'category' => 'A', 'qty' => 100, 'cost' => '1,004.00', 'price' => 11, 'value' => '1,100.00']],
            'total_cost' => 1004, 'total_value' => 1100, 'cash_balance' => 3996, 'deposit' => 5000, 'withdraw' => 0, 'cash_dividend' => 0,
            'dividends' => [['company' => '<b>SAMPLE</b> LIMITED', 'qty' => 100, 'rate' => 0.2, 'amount' => 20, 'record_date' => '2026-01-04', 'deposit_to' => 'Bank']]];
    }

    public function test_figures_that_add_up_are_accepted()
    {
        $this->assertSame(1004.0, Import::normalize($this->note())['trades'][0]['net']);
        $this->assertSame('Sell', Import::normalize($this->note(['side' => 'Sale', 'net' => 996]))['trades'][0]['side']);
        $d = Import::normalize($this->statement());
        $this->assertSame([1004.0, 100], [$d['total_cost'], $d['holdings']['AAA']['qty']]);
        $this->assertStringNotContainsString('<', $d['dividends'][0]['company']);
    }

    public function test_figures_that_do_not_add_up_are_refused()
    {
        $bad = [
            null, ['type' => 'other'],
            $this->note(['rate' => 11]), $this->note(['net' => 1040]), $this->note(['qty' => 1.5]), $this->note(['symbol' => '<x>']),
            $this->note([], ['total_buy' => 2000]), // a row was skipped
            $this->note([], ['total_buy' => null]), $this->note([], ['from' => '2026-02-31']), $this->note([], ['from' => '2099-01-01', 'to' => '2099-01-01']),
            $this->statement(['total_cost' => 999]), $this->statement(['cash_balance' => null]), $this->statement(['printed_at' => 'yesterday']),
            $this->statement(['dividends' => [['company' => 'X', 'qty' => 100, 'rate' => 0.2, 'amount' => 200, 'record_date' => '2026-01-04']]]),
        ];
        foreach ($bad as $i => $json) {
            try {
                Import::normalize($json);
            } catch (\UnexpectedValueException $e) {
                $this->addToAssertionCount(1);
                continue;
            }
            $this->fail("Case $i should have been refused.");
        }
    }

    public function test_price_date_is_the_last_trading_day()
    {
        $this->assertSame('2026-11-26', Import::priceDate('2026-11-26 18:30')); // Thursday evening
        $this->assertSame('2026-11-26', Import::priceDate('2026-11-28 12:00')); // Saturday
        $this->assertSame('2026-11-26', Import::priceDate('2026-11-29 09:00')); // Sunday before trading
    }

    public function test_an_ai_failure_becomes_a_plain_message()
    {
        config(['services.ai.provider' => 'gemini', 'services.ai.gemini_key' => 'x']);
        Http::fake(['*' => Http::response('busy', 503)]);
        $this->expectException(\UnexpectedValueException::class);
        $this->expectExceptionMessage('Try again');
        Import::read(UploadedFile::fake()->create('note.pdf', 5, 'application/pdf'));
    }
}
