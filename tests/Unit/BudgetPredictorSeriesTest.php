<?php

namespace Tests\Unit;

use App\Services\BudgetPredictor;
use App\Support\Period;
use Carbon\Carbon;
use Tests\TestCase;

/** No database. */
class BudgetPredictorSeriesTest extends TestCase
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
        Carbon::setTestNow();
        $this->mode(Period::CALENDAR);
        parent::tearDown();
    }

    private function series(string $now, array $byYm, string $target): array
    {
        $this->mode(Period::CALENDAR);
        Carbon::setTestNow($now);
        $class = new \ReflectionClass(BudgetPredictor::class);
        $predictor = $class->newInstanceWithoutConstructor();
        $p = $class->getProperty('first');
        $p->setAccessible(true);
        $p->setValue($predictor, Carbon::parse('2026-01-01'));
        $m = $class->getMethod('series');
        $m->setAccessible(true);

        return $m->invoke($predictor, $byYm, Carbon::parse($target));
    }

    public function test_a_running_month_is_not_taken_as_a_full_one()
    {
        $months = [];
        for ($i = 1; $i <= 11; $i++) $months[sprintf('2026-%02d', $i)] = 1000.0;

        $this->assertEqualsWithDelta(1000, $this->series('2026-12-01 08:00', $months, '2027-01-01')[11], 20); // nothing spent yet
        $this->assertEqualsWithDelta(1400, $this->series('2026-12-15', $months + ['2026-12' => 1400.0], '2027-01-01')[11], 0.01); // already above
        $this->assertEqualsWithDelta(300, $this->series('2026-12-31 23:00', $months + ['2026-12' => 300.0], '2027-01-01')[11], 5); // as good as over
        $this->assertSame(array_values($months), $this->series('2026-12-15', $months, '2026-12-01')); // finished months untouched
    }
}
