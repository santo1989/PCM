<?php

namespace App\Services\Buddy;

use App\Support\Period;
use Carbon\Carbon;

/**
 * Planner Buddy's own language understanding: English, Banglish and Bangla words -> tokens,
 * date range, amount, category and intent. Pure PHP, no service. Intent is the nearest known
 * question (TF-IDF cosine); rated answers add questions of the owner's own.
 */
final class Nlp
{
    /** word => the token it stands for */
    private const SAME = [
        'spent' => 'spend', 'spending' => 'spend', 'expense' => 'spend', 'cost' => 'spend', 'khoroch' => 'spend', 'kharach' => 'spend', 'খরচ' => 'spend', 'ব্যয়' => 'spend',
        'earn' => 'income', 'earned' => 'income', 'earning' => 'income', 'salary' => 'income', 'beton' => 'income', 'ay' => 'income', 'আয়' => 'income', 'বেতন' => 'income',
        'balances' => 'balance', 'cash' => 'balance', 'account' => 'balance', 'bank' => 'balance', 'joma' => 'balance', 'জমা' => 'balance', 'ব্যালেন্স' => 'balance',
        'budgets' => 'budget', 'বাজেট' => 'budget', 'limit' => 'budget', 'suggested' => 'suggest', 'suggestion' => 'suggest', 'recommend' => 'suggest', 'recommended' => 'suggest',
        'share' => 'stock', 'dse' => 'stock', 'portfolio' => 'stock', 'শেয়ার' => 'stock', 'predict' => 'forecast', 'prediction' => 'forecast', 'expected' => 'forecast',
        'versus' => 'compare', 'vs' => 'compare', 'difference' => 'compare', 'compared' => 'compare', 'comparison' => 'compare', 'tulona' => 'compare', 'তুলনা' => 'compare',
        'bills' => 'bill', 'upcoming' => 'due', 'payable' => 'due', 'pending' => 'due', 'purchase' => 'buy', 'kinsi' => 'buy', 'kinbo' => 'buy', 'কিনব' => 'buy', 'bought' => 'buy',
        'saving' => 'save', 'savings' => 'save', 'shonchoy' => 'save', 'সঞ্চয়' => 'save', 'reduce' => 'cut', 'less' => 'cut', 'komabo' => 'cut', 'কমাব' => 'cut', 'tips' => 'advice', 'advise' => 'advice', 'poramorsho' => 'advice', 'পরামর্শ' => 'advice',
        'koto' => 'how', 'কত' => 'how', 'taka' => 'tk', 'টাকা' => 'tk', 'pattern' => 'habit', 'behaviour' => 'habit', 'behavior' => 'habit', 'অভ্যাস' => 'habit', 'transactions' => 'transaction', 'entries' => 'transaction', 'entry' => 'transaction',
    ];

    private const STOP = ['the', 'a', 'an', 'is', 'are', 'was', 'were', 'do', 'does', 'did', 'i', 'my', 'me', 'we', 'of', 'in', 'on', 'for', 'to', 'at', 'by', 'and', 'or', 'it', 'its', 'this', 'that', 'much', 'many', 'please', 'can', 'you', 'have', 'has', 'had', 'with', 'from', 'amar', 'ami', 'koro', 'korechi', 'আমার', 'আমি', 'ki', 'কি', 'tk', 'hoyeche', 'হয়েছে'];

    private const MONTHS = ['january' => 1, 'february' => 2, 'march' => 3, 'april' => 4, 'may' => 5, 'june' => 6, 'july' => 7, 'august' => 8, 'september' => 9, 'october' => 10, 'november' => 11, 'december' => 12,
        'jan' => 1, 'feb' => 2, 'mar' => 3, 'apr' => 4, 'jun' => 6, 'jul' => 7, 'aug' => 8, 'sep' => 9, 'sept' => 9, 'oct' => 10, 'nov' => 11, 'dec' => 12];

    /** Known questions per tool. Period, amount and category words are ignored when comparing. */
    private const EXAMPLES = [
        'spending' => ['how much did i spend', 'total spending by category', 'where did my money go', 'spend on food', 'top spend category', 'koto khoroch hoyeche', 'biggest spend'],
        'income' => ['how much did i earn', 'total income', 'my income sources', 'salary received', 'income by category'],
        'transactions' => ['show transactions', 'list transaction entries', 'find entry named', 'largest transaction', 'what did i buy', 'search transactions'],
        'balances' => ['what is my balance', 'how much cash do i have', 'account balances', 'money in city bank', 'bank balance', 'how much money left', 'loan credit card dps balance'],
        'budget' => ['budget status', 'am i over budget', 'budget vs actual', 'how much budget left', 'which category over budget'],
        'suggest_budget' => ['suggest a budget', 'suggested budget next month', 'what should my budget be', 'recommend budget'],
        'compare' => ['compare with last month', 'difference between months', 'did i spend more than before', 'compare spending this year and last year'],
        'forecast' => ['forecast next month', 'predict my spending', 'what will i spend', 'expected income and spending ahead'],
        'stocks' => ['how are my stocks', 'stock portfolio', 'stock profit loss', 'my shares value', 'holdings', 'dividend receivable', 'dse portfolio gain'],
        'bills' => ['what bills are due', 'upcoming payments', 'recurring payment', 'invoices unpaid', 'who owes me', 'due bill'],
        'afford' => ['can i afford to buy', 'can i buy a phone for', 'should i buy', 'is it ok to spend amount on a purchase'],
        'plan' => ['make a plan', 'plan my month', 'how can i save', 'save money plan', 'how to cut spend', 'give me advice', 'savings goal', 'help me save amount in months', 'financial health'],
        'habits' => ['my spending habits', 'spending pattern', 'which day do i spend most', 'how do i behave with money', 'weekday habit'],
        'app_help' => ['how does this page work', 'where is the page', 'how do i add', 'how to use the app', 'which file code function', 'how is calculated in the code', 'explain the code', 'what can this program do', 'how to upload', 'how to backup'],
    ];

    public static function normalise(string $text): string
    {
        $text = strtr(mb_strtolower($text), array_combine(['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'], range('0', '9')));

        return trim(preg_replace('/[^\p{L}\p{M}\p{N}\-.,]+/u', ' ', $text));
    }

    /** @return string[] */
    public static function tokens(string $text): array
    {
        $out = [];
        foreach (preg_split('/[\s,]+/u', preg_replace('/(?<!\d)[.\-]|[.\-](?!\d)/u', ' ', self::normalise($text)), -1, PREG_SPLIT_NO_EMPTY) as $w) {
            $w = self::SAME[$w] ?? $w;
            if (in_array($w, self::STOP, true)) continue;
            if (strlen($w) > 4 && substr($w, -1) === 's' && substr($w, -2) !== 'ss') $w = substr($w, 0, -1);
            $out[] = self::SAME[$w] ?? $w;
        }

        return $out;
    }

    /** Date range named in the text: [from, to, label], or null. Months and years follow the app's month method. */
    public static function period(string $text): ?array
    {
        $t = self::normalise($text);
        $t = strtr($t, ['ei mash' => 'this month', 'ei mas' => 'this month', 'এই মাস' => 'this month', 'চলতি মাস' => 'this month', 'goto mash' => 'last month', 'goto mas' => 'last month', 'গত মাস' => 'last month',
            'agami mash' => 'next month', 'আগামী মাস' => 'next month', 'ajke' => 'today', 'আজ' => 'today', 'gotokal' => 'yesterday', 'গতকাল' => 'yesterday', 'ei bochor' => 'this year', 'এই বছর' => 'this year', 'গত বছর' => 'last year', 'previous month' => 'last month']);
        $range = fn($a, $b, $label) => [Carbon::parse($a)->toDateString(), Carbon::parse($b)->toDateString(), $label];
        $month = fn(Carbon $m) => $range(...array_merge(Period::monthRange($m->year, $m->month), [$m->format('F Y')]));
        $year = fn(int $y) => $range(...array_merge(Period::yearRange($y), [(string) $y]));
        $now = Period::monthOf(now());

        if (preg_match('/(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/', $t, $m) && strtotime($m[1]) && strtotime($m[2]) && $m[1] <= $m[2]) return $range($m[1], $m[2], "$m[1] to $m[2]");
        if (preg_match('/\b(\d{4}-\d{2}-\d{2})\b/', $t, $m) && strtotime($m[1])) return $range($m[1], $m[1], $m[1]);
        if (preg_match('/\b(20\d\d)-(0[1-9]|1[0-2])\b/', $t, $m)) return $month(Carbon::create($m[1], $m[2], 1));
        if (preg_match('/\btoday\b|today/u', $t)) return $range(now(), now(), 'today');
        if (strpos($t, 'yesterday') !== false) return $range(now()->subDay(), now()->subDay(), 'yesterday');
        if (preg_match('/\b(?:last|past)\s+(\d{1,3})\s+(day|week|month|year)s?\b/', $t, $m) && $m[1] > 0) {
            $n = (int) $m[1];
            if ($m[2] === 'month') return $range(Period::monthsAgo($n - 1)[0], now(), "last $n months");
            if ($m[2] === 'year') return $range(now()->subYears($n)->addDay(), now(), "last $n years");
            return $range(now()->subDays($n * ($m[2] === 'week' ? 7 : 1) - 1), now(), "last $n {$m[2]}s");
        }
        if (strpos($t, 'this week') !== false) return $range(now()->subDays(6), now(), 'the last 7 days');
        if (strpos($t, 'last week') !== false) return $range(now()->subDays(13), now()->subDays(7), 'the 7 days before');
        if (strpos($t, 'this month') !== false) return $month($now);
        if (strpos($t, 'last month') !== false) return $month($now->copy()->subMonthNoOverflow());
        if (strpos($t, 'next month') !== false) return $month($now->copy()->addMonthNoOverflow());
        if (strpos($t, 'this year') !== false) return $year($now->year);
        if (strpos($t, 'last year') !== false) return $year($now->year - 1);
        if (strpos($t, 'all time') !== false) return $range('2000-01-01', now(), 'all time');
        // "may" is also a verb: as a month it needs "in/of/for may" or a year behind it.
        if (preg_match('/\b(' . implode('|', array_keys(self::MONTHS)) . ')\b(?:\s+(20\d\d))?/', $t, $m) && ($m[1] !== 'may' || !empty($m[2]) || preg_match('/\b(in|of|for|and|vs|with) may\b/', $t))) {
            $d = Carbon::create((int) ($m[2] ?? $now->year), self::MONTHS[$m[1]], 1);
            if (empty($m[2]) && $d->gt($now)) $d->subYear(); // "in March" asked in December: the one that has been

            return $month($d);
        }
        if (preg_match('/\b(20[0-4]\d)\b(?!\s*(?:tk|taka))/', $t, $m) && preg_match('/\b(in|of|for|year|during)\s+' . $m[1] . '\b|^' . $m[1] . '$/', $t)) return $year((int) $m[1]);

        return null;
    }

    /** An amount of money in the text ("20,000", "20k", "1.5 lakh"); dates and "3 months" are not amounts. */
    public static function amount(string $text): ?float
    {
        $t = preg_replace('/\d{4}-\d{2}(-\d{2})?|\b\d+\s+(day|week|month|year)s?\b/', ' ', self::normalise($text));
        if (!preg_match_all('/(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s*(k|lakh|lac|crore)?\b/u', $t, $m, PREG_SET_ORDER)) return null;
        $best = null;
        foreach ($m as $x) {
            $v = (float) str_replace(',', '', $x[1]) * (['k' => 1e3, 'lakh' => 1e5, 'lac' => 1e5, 'crore' => 1e7][$x[2] ?? ''] ?? 1);
            if ($v >= 10 && ($best === null || $v > $best)) $best = $v;
        }

        return $best;
    }

    public static function monthsAhead(string $text): ?int
    {
        return preg_match('/\b(\d{1,3})\s+(month|year)s?\b/', self::normalise($text), $m) && $m[1] > 0 ? (int) $m[1] * ($m[2] === 'year' ? 12 : 1) : null;
    }

    /**
     * Category named in the text. $categories: [id => name]; $aliases: [the owner's word => id].
     * Exact words first, then one typing mistake in a longer word.
     */
    public static function category(string $text, array $categories, array $aliases = []): ?int
    {
        $t = ' ' . self::normalise($text) . ' ';
        uksort($aliases, fn($a, $b) => mb_strlen($b) <=> mb_strlen($a));
        foreach ($aliases as $word => $id) {
            if (isset($categories[$id]) && strpos($t, ' ' . self::normalise($word) . ' ') !== false) return (int) $id;
        }
        $words = array_values(array_unique(array_filter(preg_split('/[\s,.\-]+/u', $t), fn($w) => mb_strlen($w) >= 4 && !isset(self::SAME[$w]) && !in_array($w, self::STOP, true))));
        $best = null;
        $score = 0;
        foreach ($categories as $id => $name) {
            $mine = array_filter(preg_split('/[^\p{L}\p{M}\p{N}]+/u', mb_strtolower($name)), fn($w) => mb_strlen($w) >= 4 && !isset(self::SAME[$w]));
            if (!$mine) continue;
            $hits = 0;
            foreach ($mine as $n) {
                foreach ($words as $w) {
                    $a = rtrim($n, 's');
                    $b = rtrim($w, 's');
                    if ($a === $b) $hits += 1;
                    elseif (strlen($b) >= 5 && abs(strlen($a) - strlen($b)) <= 1 && levenshtein(substr($a, 0, 60), substr($b, 0, 60)) === 1) $hits += 0.8;
                }
            }
            // Shorter names win a tie: "food" is FOOD, not a long name that also mentions food.
            $s = $hits > 0 ? $hits + 1 / (1 + count($mine)) : 0;
            if ($s > $score) [$best, $score] = [(int) $id, $s];
        }

        return $best;
    }

    /**
     * Nearest known question. $learned: [[question, intent, +1|-1], …] from rated answers.
     * @return array{0: ?string, 1: float} intent and similarity (0-1)
     */
    public static function intent(string $text, array $learned = []): array
    {
        // When a question is about says nothing of what it asks.
        $words = fn(string $t) => array_values(array_diff(self::tokens($t), ['last', 'next', 'month', 'year', 'week', 'day', 'today', 'yesterday', 'previous', 'mash', 'goto', 'ei'], array_keys(self::MONTHS)));
        $docs = [];
        foreach (self::EXAMPLES as $intent => $examples) {
            foreach ($examples as $e) $docs[] = [$words($e), $intent, 1];
        }
        foreach ($learned as [$q, $intent, $rating]) {
            if (isset(self::EXAMPLES[$intent])) $docs[] = [$words($q), $intent, $rating];
        }
        $df = [];
        foreach ($docs as $d) foreach (array_unique($d[0]) as $w) $df[$w] = ($df[$w] ?? 0) + 1;
        $n = count($docs);
        $vector = function (array $tokens) use ($df, $n) {
            $v = [];
            foreach ($tokens as $w) if (isset($df[$w])) $v[$w] = ($v[$w] ?? 0) + log(1 + $n / $df[$w]);
            $len = sqrt(array_sum(array_map(fn($x) => $x * $x, $v))) ?: 1;

            return array_map(fn($x) => $x / $len, $v);
        };
        $q = $vector($words($text));
        $best = [];
        $bad = [];
        foreach ($docs as [$tokens, $intent, $rating]) {
            $s = 0;
            foreach ($vector($tokens) as $w => $x) $s += $x * ($q[$w] ?? 0);
            if ($rating > 0) $best[$intent] = max($best[$intent] ?? 0, $s);
            elseif ($s > 0.8) $bad[$intent] = true; // this very question went wrong with this intent before
        }
        foreach ($bad as $intent => $x) $best[$intent] = ($best[$intent] ?? 0) * 0.4;
        arsort($best);
        $intent = array_key_first($best);

        return $best[$intent] >= 0.3 ? [$intent, round($best[$intent], 2)] : [null, round($best[$intent], 2)];
    }
}
