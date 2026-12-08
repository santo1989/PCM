<?php

namespace Tests\Unit;

use App\Console\Commands\FirestoreExport;
use PHPUnit\Framework\TestCase;

/** Add-on part of firestore:export (made-up rows, no database). */
class FirestoreExportExtraTest extends TestCase
{
    public function testVenturePaymentsKeepOnlyInvoiceRowsWithTheirAccount(): void
    {
        $ecs = [
            ['id' => 7, 'invoice_id' => 3, 'date' => '2026-05-10 00:00:00', 'amount' => '1,250.50'],
            ['id' => 8, 'invoice_id' => null, 'date' => '2026-05-11', 'amount' => '10'],
            ['id' => 9, 'invoice_id' => 4, 'date' => '2026-05-12', 'amount' => '400'],
        ];
        $hcs = [
            ['id' => 1, 'expense_calculation_id' => 7, 'rules' => ' city_bank '],
            ['id' => 2, 'expense_calculation_id' => null, 'rules' => 'CASH'],
        ];

        $this->assertSame([
            ['invoice_id' => 3, 'entry_id' => 'e7', 'date' => '2026-05-10', 'amount' => 1250.5, 'account' => 'CITY_BANK'],
            ['invoice_id' => 4, 'entry_id' => 'e9', 'date' => '2026-05-12', 'amount' => 400.0, 'account' => null],
        ], FirestoreExport::venturePayments($ecs, $hcs));
    }

    public function testNoInvoicesGivesNoPayments(): void
    {
        $this->assertSame([], FirestoreExport::venturePayments([['id' => 1, 'invoice_id' => null, 'date' => '2026-01-01', 'amount' => '5']], []));
    }
}
