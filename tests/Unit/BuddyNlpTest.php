<?php

namespace Tests\Unit;

use App\Services\Buddy\CodeIndex;
use App\Services\Buddy\Nlp;
use App\Support\Period;
use Carbon\Carbon;
use Tests\TestCase;

/** No database, made-up data. */
class BuddyNlpTest extends TestCase
{
    /** In memory only: never the owner's saved setting. */
    private function mode(string $mode): void
    {
        (function () use ($mode) {
            self::$mode = $mode;
        })->bindTo(null, Period::class)();
    }

    protected function setUp(): void
    {
        parent::setUp();
        $this->mode(Period::CALENDAR);
        Carbon::setTestNow('2026-12-10 12:00');
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        $this->mode(Period::CALENDAR);
        parent::tearDown();
    }

    public function test_periods()
    {
        $p = fn($t) => array_slice(Nlp::period($t) ?? [null, null], 0, 2);
        $this->assertSame(['2026-12-01', '2026-12-31'], $p('spend this month'));
        $this->assertSame(['2026-11-01', '2026-11-30'], $p('গত মাস খরচ কত'));
        $this->assertSame(['2026-11-01', '2026-11-30'], $p('goto mash koto khoroch'));
        $this->assertSame(['2027-01-01', '2027-01-31'], $p('budget for next month'));
        $this->assertSame(['2026-03-01', '2026-03-31'], $p('what about March'));
        $this->assertSame(['2025-03-01', '2025-03-31'], $p('march 2025'));
        $this->assertSame(['2025-01-01', '2025-12-31'], $p('income in 2025'));
        $this->assertSame(['2026-12-04', '2026-12-10'], $p('last 7 days'));
        $this->assertSame(['2026-01-02', '2026-01-05'], $p('from 2026-01-02 to 2026-01-05'));
        $this->assertSame([null, null], $p('how may I save'));
        $this->assertSame([null, null], $p('can I buy a 2026 tk thing'));

        $this->mode(Period::OFFICIAL);
        $this->assertSame(['2026-11-26', '2026-12-25'], $p('this month'));
    }

    public function test_amounts()
    {
        $this->assertSame(20000.0, Nlp::amount('can I afford 20,000 tk'));
        $this->assertSame(20000.0, Nlp::amount('a phone for 20k'));
        $this->assertSame(150000.0, Nlp::amount('save 1.5 lakh in 10 months'));
        $this->assertSame(500.0, Nlp::amount('৫০০ টাকা'));
        $this->assertNull(Nlp::amount('plan for 12 months'));
        $this->assertSame(24, Nlp::monthsAhead('in 2 years'));
    }

    public function test_categories()
    {
        $c = [2 => 'HOUSING', 3 => 'FOOD', 6 => 'PHONE AND INTERNET BILL', 11 => 'GROCERIES', 18 => 'EATING OUT AT RESTAURANTS OR CAFES'];
        $this->assertSame(3, Nlp::category('how much on food', $c));
        $this->assertSame(11, Nlp::category('grocerie spending', $c));
        $this->assertSame(2, Nlp::category('housng cost', $c));
        $this->assertNull(Nlp::category('how much did I spend', $c));
        $this->assertSame(18, Nlp::category('khoroch on chaa', $c, ['chaa' => 18]));
        $this->assertNull(Nlp::category('on chaa', $c, ['chaa' => 99]), 'a deleted category is ignored');
    }

    public function test_intents_and_learning()
    {
        foreach (['How much did I spend this month?' => 'spending', 'koto khoroch hoyeche' => 'spending', 'how much on chaa last month' => 'spending', 'Am I over budget?' => 'budget', 'suggest a budget for next month' => 'suggest_budget', 'can I afford a phone for 20000' => 'afford',
            'how are my stocks' => 'stocks', 'what bills are due' => 'bills', 'what are my spending habits' => 'habits', 'plan my month' => 'plan', 'compare with last month' => 'compare', 'what is my city bank balance' => 'balances',
            'explain the code of the backup' => 'app_help'] as $q => $intent) {
            $this->assertSame($intent, Nlp::intent($q)[0], $q);
        }
        $this->assertNull(Nlp::intent('zzz qqq')[0]);
        $this->assertNull(Nlp::intent('hisab dao')[0]);
        $this->assertSame('balances', Nlp::intent('hisab dao', [['hisab dao', 'balances', 1]])[0]);
        $this->assertNotSame('budget', Nlp::intent('over budget', [['over budget', 'budget', -1], ['over budget', 'compare', 1]])[0]);
    }

    public function test_code_is_split_by_method()
    {
        $parts = CodeIndex::split('app/X.php', "<?php\n\nclass X\n{\n    /** Adds. */\n    public function add()\n    {\n        return 1;\n    }\n\n    private static function sub() {}\n}\n");
        $this->assertSame(['X', 'add', 'sub'], array_column($parts, 1));
        $this->assertSame(5, $parts[1][0]);
        $this->assertStringContainsString('Adds.', $parts[1][2]);
        $this->assertSame('page', substr(CodeIndex::split('resources/a.blade.php', '<h2>Hi</h2>')[0][1], -4));
    }
}
