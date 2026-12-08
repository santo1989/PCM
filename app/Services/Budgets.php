<?php

namespace App\Services;

use App\Models\Category;
use App\Models\ProjectedExpense;
use App\Support\Period;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

/**
 * The budget of a month, one rule for every page: the budget saved for that month
 * (projected_expenses), else the standing monthly budget of each category
 * (categories.monthly_budget). Suggestions come from BudgetPredictor.
 */
class Budgets
{
    /** Valuation entries, not spending: never budgeted or counted as spend. */
    public const NOT_SPENDING = [StockPortfolio::LEDGER_LOSS];

    /** @return array{0: array<int, float>, 1: string} [category_id => amount], source saved|standing|none */
    public static function for(Carbon $month): array
    {
        $month = Period::monthOf($month);
        $saved = Period::whereMonth(ProjectedExpense::query(), $month->year, $month->month)->whereNotIn('category_id', self::NOT_SPENDING)
            ->get(['category_id', 'amount'])->mapWithKeys(fn($r) => [(int) $r->category_id => (float) str_replace(',', '', (string) $r->amount)])->all();
        if ($saved) {
            return [$saved, 'saved'];
        }
        $standing = Category::where('types', 'EXPENSE')->where('monthly_budget', '>', 0)->whereNotIn('id', self::NOT_SPENDING)
            ->pluck('monthly_budget', 'id')->map(fn($v) => (float) $v)->all();

        return [$standing, $standing ? 'standing' : 'none'];
    }

    /** Replace the month's saved budget. $amounts: [category_id => amount]; empty or 0 lines are dropped. */
    public static function save(Carbon $month, array $amounts): int
    {
        $month = Period::monthOf($month);
        $valid = Category::where('types', 'EXPENSE')->whereNotIn('id', self::NOT_SPENDING)->pluck('id')->map(fn($id) => (int) $id)->all();
        $rows = [];
        foreach ($amounts as $id => $amount) {
            if (!in_array((int) $id, $valid, true)) {
                throw ValidationException::withMessages(['budgets' => 'Unknown expense category.']);
            }
            $amount = is_string($amount) ? str_replace([',', ' '], '', $amount) : $amount;
            if ($amount === null || $amount === '') continue;
            if (!is_numeric($amount) || $amount < 0 || $amount > 1e10) {
                throw ValidationException::withMessages(['budgets' => 'Budgets must be amounts of 0 or more.']);
            }
            if ($amount > 0) {
                // Stored on the 1st of the label month: inside that month in both month methods.
                $rows[] = ['category_id' => (int) $id, 'date' => $month->toDateString(), 'amount' => (string) round($amount, 2),
                    'user_id' => auth()->id(), 'created_at' => now(), 'updated_at' => now()];
            }
        }
        $touched = array_column($rows, 'date');
        DB::transaction(function () use ($month, $rows, &$touched) {
            $old = ProjectedExpense::where(fn($q) => Period::whereMonth($q, $month->year, $month->month));
            $touched = array_merge($touched, (clone $old)->pluck('date')->all());
            $old->delete();
            ProjectedExpense::insert($rows);
        });
        \App\Services\Firestore\Sync::enqueueBudgetDates($touched); // bulk writes skip model events
        FinancialAnalyticsService::forgetAll();
        FinancialAnalysisService::forgetAll();

        return count($rows);
    }

    /**
     * One month for the Budgets page: per category the budget, the model's suggestion with its
     * likely range, the actual spend and, for the running month, where it is heading.
     */
    public static function month(Carbon $month): array
    {
        $month = Period::monthOf($month);
        [$start, $end] = Period::monthRange($month->year, $month->month);
        [$budgets, $source] = self::for($month);
        $plan = BudgetPredictor::cached('predict', $month, fn() => (new BudgetPredictor())->predict($month));
        $actual = DB::table('expense_calculations')->where('types', 'EXPENSE')->whereNotIn('category_id', self::NOT_SPENDING)
            ->whereBetween('date', [$start->toDateString(), $end->toDateString()])->groupBy('category_id')
            ->selectRaw("category_id, SUM(REPLACE(amount, ',', '')) total")->pluck('total', 'category_id')->map(fn($v) => (float) $v)->all();

        $today = now()->startOfDay();
        $days = $start->diffInDays($end->copy()->startOfDay()) + 1;
        $elapsed = $today->lt($start) ? 0 : min($days, $start->diffInDays($today) + 1);
        $categories = Category::where('types', 'EXPENSE')->whereNotIn('id', self::NOT_SPENDING)->get(['id', 'name', 'rules'])->keyBy('id');

        $rows = [];
        foreach ($categories as $id => $c) {
            $p = $plan['rows'][$id] ?? null;
            $b = $budgets[$id] ?? null;
            $a = $actual[$id] ?? 0.0;
            if ($b === null && !$p && $a == 0) continue;
            $rows[] = [
                'category_id' => $id, 'name' => $c->name, 'rule' => in_array($c->rules, ['NEEDS', 'WANTS', 'SAVINGS'], true) ? $c->rules : 'OTHER',
                'budget' => $b, 'suggested' => $p['budget'] ?? 0.0, 'forecast' => $p['forecast'] ?? 0.0, 'lo' => $p['lo'] ?? 0.0, 'hi' => $p['hi'] ?? 0.0,
                'actual' => $a, 'remaining' => $b === null ? null : $b - $a, 'used_percent' => $b ? round($a / $b * 100) : null,
                // Straight-line pace; shortcut: ignores bills paid once a month, so early in the month it overstates.
                'projected' => $elapsed > 0 && $elapsed < $days ? round($a / $elapsed * $days, 2) : $a,
            ];
        }
        usort($rows, fn($x, $y) => [$y['budget'] ?? $y['suggested'], $y['actual']] <=> [$x['budget'] ?? $x['suggested'], $x['actual']]);

        return [
            'month' => $month->format('Y-m'), 'label' => $month->format('F Y'), 'from' => $start->toDateString(), 'to' => $end->toDateString(),
            'source' => $source, 'is_current' => $month->eq(Period::monthOf(now())), 'is_future' => $start->gt($today),
            'days' => $days, 'days_elapsed' => $elapsed,
            'income' => $plan['income'], 'income_source' => $plan['income_source'], 'spend_cap' => $plan['spend_cap'], 'gap' => $plan['gap'],
            'total_budget' => array_sum(array_map(fn($r) => $r['budget'] ?? 0, $rows)), 'total_suggested' => array_sum(array_column($rows, 'suggested')),
            'total_actual' => array_sum(array_column($rows, 'actual')), 'total_projected' => array_sum(array_column($rows, 'projected')),
            'rows' => $rows,
        ];
    }
}
