<?php

namespace Tests\Unit;

use App\Support\Period;
use Tests\TestCase;

class PeriodTest extends TestCase
{
    /** In memory only: never the owner's saved setting. */
    private function mode(string $mode): void
    {
        (function () use ($mode) {
            self::$mode = $mode;
        })->bindTo(null, Period::class)();
    }

    protected function tearDown(): void
    {
        $this->mode(Period::CALENDAR);
        parent::tearDown();
    }

    public function test_official_month_runs_26th_to_25th_labelled_by_end_month()
    {
        $this->mode(Period::OFFICIAL);
        [$a, $b] = Period::monthRange(2026, 11);
        $this->assertSame('2026-10-26', $a->toDateString());
        $this->assertSame('2026-11-25', $b->toDateString());
        $this->assertSame('2026-11', Period::monthKey('2026-10-26'));
        $this->assertSame('2026-11', Period::monthKey('2026-11-25'));
        $this->assertSame('2027-01', Period::monthKey('2026-12-26'));
        [$a, $b] = Period::yearRange(2026);
        $this->assertSame('2025-12-26', $a->toDateString());
        $this->assertSame('2026-12-25', $b->toDateString());
    }

    public function test_calendar_month_is_unchanged()
    {
        $this->mode(Period::CALENDAR);
        [$a, $b] = Period::monthRange(2026, 2);
        $this->assertSame('2026-02-01', $a->toDateString());
        $this->assertSame('2026-02-28', $b->toDateString());
        $this->assertSame('2026-10', Period::monthKey('2026-10-26'));
        $this->assertSame('date', Period::sqlDate('date'));
    }
}
