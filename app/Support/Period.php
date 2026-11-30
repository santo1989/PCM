<?php

namespace App\Support;

use Carbon\Carbon;
use Illuminate\Support\Facades\Storage;

/**
 * App-wide month definition. Every "month" in the app (filters, reports, modals, charts,
 * analytics) goes through here so the one switch in the top bar changes all of them.
 *
 *  - calendar: 1st .. last day of the month.
 *  - official: 26th of the previous month .. 25th of the month, labelled by the END month
 *              (26 Oct 2026 - 25 Nov 2026 is "Nov 2026"). Year 2026 = 26 Dec 2025 - 25 Dec 2026.
 */
final class Period
{
    public const OFFICIAL = 'official';
    public const CALENDAR = 'calendar';
    public const START_DAY = 26;
    private const FILE = 'period_mode.txt'; // storage/app; a file so cache:clear never resets it

    private static ?string $mode = null;

    public static function mode(): string
    {
        if (self::$mode === null) {
            $m = Storage::disk('local')->exists(self::FILE) ? trim(Storage::disk('local')->get(self::FILE)) : '';
            self::$mode = $m === self::OFFICIAL ? self::OFFICIAL : self::CALENDAR;
        }
        return self::$mode;
    }

    public static function setMode(string $mode): void
    {
        $mode = $mode === self::OFFICIAL ? self::OFFICIAL : self::CALENDAR;
        Storage::disk('local')->put(self::FILE, $mode);
        self::$mode = $mode;
    }

    public static function isOfficial(): bool
    {
        return self::mode() === self::OFFICIAL;
    }

    /** First day of the (label) month a date belongs to: official 26 Oct -> 1 Nov. */
    public static function monthOf($date): Carbon
    {
        $d = Carbon::parse($date)->startOfDay();
        if (self::isOfficial() && $d->day >= self::START_DAY) {
            $d->addMonthNoOverflow();
        }
        return $d->startOfMonth();
    }

    /** 'Y-m' label of the month a date belongs to. */
    public static function monthKey($date): string
    {
        return self::monthOf($date)->format('Y-m');
    }

    /** [start, end] of month $month of $year (end at 23:59:59). */
    public static function monthRange(int $year, int $month): array
    {
        $m = Carbon::create($year, $month, 1)->startOfDay();
        if (!self::isOfficial()) {
            return [$m->copy(), $m->copy()->endOfMonth()];
        }
        return [$m->copy()->subMonthNoOverflow()->day(self::START_DAY), $m->copy()->day(self::START_DAY - 1)->endOfDay()];
    }

    /** [start, end] of the month containing $date (default today). */
    public static function currentMonth($date = null): array
    {
        $m = self::monthOf($date ?? now());
        return self::monthRange($m->year, $m->month);
    }

    /** [start, end] of the month $n months before the one containing $date. */
    public static function monthsAgo(int $n, $date = null): array
    {
        $m = self::monthOf($date ?? now())->subMonthsNoOverflow($n);
        return self::monthRange($m->year, $m->month);
    }

    /** [start, end] of year $year (official: 26 Dec of the year before .. 25 Dec). */
    public static function yearRange(int $year): array
    {
        return [self::monthRange($year, 1)[0], self::monthRange($year, 12)[1]];
    }

    /** Label year a date belongs to (official 27 Dec 2026 -> 2027). */
    public static function yearOf($date): int
    {
        return self::monthOf($date)->year;
    }

    /**
     * MySQL expression that maps a date column onto its label month, for use inside
     * MONTH()/YEAR()/DATE_FORMAT() in GROUP BY. $col must be a trusted column name.
     */
    public static function sqlDate(string $col = 'date'): string
    {
        return self::isOfficial()
            ? "IF(DAY($col) >= " . self::START_DAY . ", DATE_ADD($col, INTERVAL 1 MONTH), $col)"
            : $col;
    }

    /** Constrain a query to label month $month of $year (replaces whereMonth+whereYear). */
    public static function whereMonth($query, int $year, int $month, string $col = 'date')
    {
        [$a, $b] = self::monthRange($year, $month);
        return $query->whereBetween($col, [$a->toDateString(), $b->toDateString()]);
    }

    /** Constrain a query to label year $year (replaces whereYear). */
    public static function whereYear($query, int $year, string $col = 'date')
    {
        [$a, $b] = self::yearRange($year);
        return $query->whereBetween($col, [$a->toDateString(), $b->toDateString()]);
    }

    /** Human label for a range, e.g. "26 Oct 2026 – 25 Nov 2026". */
    public static function label(array $range): string
    {
        return $range[0]->format('d M Y') . ' – ' . $range[1]->format('d M Y');
    }
}
