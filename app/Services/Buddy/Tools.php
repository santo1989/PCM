<?php

namespace App\Services\Buddy;

use App\Models\Category;
use App\Models\RecurringTransaction;
use App\Services\Analytics\LedgerSeries;
use App\Services\BudgetPredictor;
use App\Services\Budgets;
use App\Services\StockPortfolio;
use App\Services\VentureBilling;
use App\Support\Period;
use Carbon\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * What Planner Buddy can look up. Read-only: nothing here writes, and the AI cannot run SQL.
 * Each tool returns
 *   summary  plain answer with the figures (no names from entries: it may be sent to the AI as history)
 *   facts    the only part the AI sees: totals per category/account/share, never entry, client or person names
 *   table    [columns, rows] shown on screen only
 *   link     [label, url]
 */
final class Tools
{
    private const DEBT = ['LOAN', 'DPSLOAN', 'CREDITCARD', 'MYLOAN'];

    /** Tool => what it is for (given to the AI). Every tool takes the same optional arguments. */
    public const ALL = [
        'spending' => 'Spending total and per category for a period.',
        'income' => 'Income total and per category for a period.',
        'transactions' => 'List or search single entries (shown to the owner on screen; you get count and total only). search = words in the entry name.',
        'balances' => 'Balance of every cash, bank, savings and loan account.',
        'budget' => 'Budget against actual for the month of "from".',
        'suggest_budget' => 'Suggested budget per category for the month of "from" (default next month).',
        'compare' => 'Spending and income of the period against the period before it, per category.',
        'forecast' => 'Forecast of spending and income for next month.',
        'stocks' => 'DSE stock portfolio: holdings, profit/loss, cash, dividends.',
        'bills' => 'Upcoming recurring payments and unpaid invoices in the next 30 days.',
        'afford' => 'Whether a purchase of "amount" is affordable now.',
        'plan' => 'Monthly plan: income, budget, cuts, and a savings goal of "amount" in "months".',
        'habits' => 'Spending behaviour over the last 90 days: weekday, part of month, growing categories.',
        'app_help' => 'Search this program: pages and source code. search = what to look for.',
    ];

    /** $a: from, to, label, category_id, amount, months, search, question (all optional) */
    public static function run(string $tool, array $a): array
    {
        if (!isset(self::ALL[$tool])) throw new \InvalidArgumentException('Unknown tool');

        return self::{$tool}($a) + ['tool' => $tool, 'table' => null, 'link' => null];
    }

    private static function tk(float $v): string
    {
        return 'Tk ' . number_format($v, abs($v) < 1000 && round($v) != $v ? 2 : 0);
    }

    /** [from, to, label] of the arguments; default = the running month. */
    private static function range(array $a): array
    {
        if (!empty($a['from']) && !empty($a['to'])) return [$a['from'], $a['to'], $a['label'] ?? "{$a['from']} to {$a['to']}"];
        [$s, $e] = Period::currentMonth();

        return [$s->toDateString(), $e->toDateString(), Period::monthOf(now())->format('F Y')];
    }

    /** The label month of a range: by its middle, so it holds for calendar and 26th-25th months. */
    private static function month(array $a, int $default = 0): Carbon
    {
        if (empty($a['from'])) return Period::monthOf(now())->addMonthsNoOverflow($default);
        $from = Carbon::parse($a['from']);

        return Period::monthOf($from->copy()->addDays(min(14, intdiv($from->diffInDays(Carbon::parse($a['to'] ?? $a['from'])), 2))));
    }

    private static function ledger(string $type, string $from, string $to)
    {
        return DB::table('expense_calculations')->where('types', $type)->whereBetween('date', [$from, min($to, now()->toDateString())])
            ->when($type === 'EXPENSE', fn($q) => $q->whereNotIn('category_id', Budgets::NOT_SPENDING));
    }

    /** [category name => total] biggest first */
    private static function byCategory(string $type, string $from, string $to, ?int $category = null): array
    {
        $names = Category::pluck('name', 'id');

        return self::ledger($type, $from, $to)->when($category, fn($q) => $q->where('category_id', $category))->groupBy('category_id')
            ->selectRaw('category_id, SUM(' . LedgerSeries::AMOUNT . ') total')->orderByDesc('total')->get()
            ->mapWithKeys(fn($r) => [$names[$r->category_id] ?? 'Uncategorised' => round((float) $r->total, 2)])->all();
    }

    private static function spending(array $a): array
    {
        return self::totals('EXPENSE', 'spent', $a);
    }

    private static function income(array $a): array
    {
        return self::totals('INCOME', 'earned', $a);
    }

    private static function totals(string $type, string $verb, array $a): array
    {
        [$from, $to, $label] = self::range($a);
        $rows = self::byCategory($type, $from, $to, $a['category_id'] ?? null);
        $total = round(array_sum($rows), 2);
        $top = array_slice($rows, 0, 3, true);
        $on = !empty($a['category_id']) ? ' on ' . (Category::find($a['category_id'])->name ?? '') : '';

        return [
            'summary' => "You $verb " . self::tk($total) . "$on in $label ($from to $to)." . (count($rows) > 1 ? ' Most: ' . implode(', ', array_map(fn($n, $v) => "$n " . self::tk($v), array_keys($top), $top)) . '.' : ''),
            'facts' => ['period' => [$from, $to], 'total' => $total, 'per_category' => array_slice($rows, 0, 15, true)],
            'table' => count($rows) > 1 ? [['Category', 'Amount', 'Share'], array_map(fn($n, $v) => [$n, self::tk($v), $total > 0 ? round($v / $total * 100) . '%' : ''], array_keys($rows), $rows)] : null,
            'link' => ['Income & Expenses', route('expenseCalculations.index')],
        ];
    }

    private static function transactions(array $a): array
    {
        [$from, $to, $label] = self::range(empty($a['from']) && !empty($a['search']) ? ['from' => '2000-01-01', 'to' => now()->toDateString(), 'label' => 'all time'] : $a);
        $search = mb_substr(trim((string) ($a['search'] ?? '')), 0, 60);
        $q = DB::table('expense_calculations')->whereBetween('date', [$from, min($to, now()->toDateString())])->whereNotIn('category_id', Budgets::NOT_SPENDING)
            ->when(!empty($a['category_id']), fn($q) => $q->where('category_id', $a['category_id']))
            ->when($search !== '', fn($q) => $q->where('name', 'like', '%' . addcslashes($search, '\\%_') . '%'));
        $sum = fn($type) => round((float) (clone $q)->where('types', $type)->sum(DB::raw(LedgerSeries::AMOUNT)), 2);
        [$out, $in, $n] = [$sum('EXPENSE'), $sum('INCOME'), (clone $q)->count()];
        $names = Category::pluck('name', 'id');
        $rows = $q->orderByDesc('date')->orderByDesc('id')->limit(15)->get(['date', 'name', 'category_id', 'types', 'amount']);

        return [
            'summary' => "$n entries in $label: " . self::tk($out) . ' spent, ' . self::tk($in) . ' received.' . ($n > 15 ? ' The newest 15 are shown.' : ''),
            'facts' => ['period' => [$from, $to], 'entries' => $n, 'spent' => $out, 'received' => $in],
            'table' => $n ? [['Date', 'Entry', 'Category', 'Amount'], $rows->map(fn($r) => [$r->date, $r->name, $names[$r->category_id] ?? '', ($r->types === 'INCOME' ? '+' : '−') . number_format((float) str_replace(',', '', $r->amount), 2)])->all()] : null,
            'link' => ['Open the list', route('expenseCalculations.index', $search !== '' ? ['name' => $search] : [])],
        ];
    }

    /** [account key => balance], everyday accounts' total, debt accounts' total */
    private static function accountBalances(): array
    {
        $all = array_map(fn($a) => $a['closing'], LedgerSeries::accounts());
        $sum = fn(array $keys) => round(array_sum(array_intersect_key($all, array_flip($keys))), 2);

        return [$all, $sum(LedgerSeries::LIQUID_ACCOUNTS), $sum(self::DEBT)];
    }

    private static function balances(array $a): array
    {
        [$all, $liquid] = self::accountBalances();
        $labels = config('finance.handcash_rules');
        $rows = [];
        foreach ($all as $k => $v) if (abs($v) >= 0.01) $rows[$labels[$k] ?? $k] = $v;
        arsort($rows);

        return [
            'summary' => 'You have ' . self::tk($liquid) . ' in everyday cash and bank accounts.',
            'facts' => ['everyday_total' => $liquid, 'accounts' => $rows],
            'table' => [['Account', 'Balance'], array_map(fn($n, $v) => [$n, self::tk($v)], array_keys($rows), $rows)],
            'link' => ['Cash & Accounts', route('handCashes.index')],
        ];
    }

    private static function budget(array $a): array
    {
        $m = Budgets::month(self::month($a));
        $rows = array_values(array_filter($m['rows'], fn($r) => $r['budget'] !== null || $r['actual'] > 0));
        $over = array_values(array_filter($rows, fn($r) => $r['budget'] !== null && $r['actual'] > $r['budget']));
        $left = round($m['total_budget'] - $m['total_actual'], 2);

        return [
            'summary' => "{$m['label']}: " . self::tk($m['total_actual']) . ' spent of a ' . self::tk($m['total_budget']) . ' budget, ' . ($left >= 0 ? self::tk($left) . ' left' : self::tk(-$left) . ' over') . '.'
                . ($over ? ' Over budget: ' . implode(', ', array_map(fn($r) => $r['name'] . ' by ' . self::tk($r['actual'] - $r['budget']), array_slice($over, 0, 5))) . '.' : ' No category is over.'),
            'facts' => ['month' => $m['label'], 'source' => $m['source'], 'budget' => $m['total_budget'], 'spent' => $m['total_actual'], 'left' => $left, 'days_elapsed' => $m['days_elapsed'], 'days' => $m['days'],
                'categories' => array_map(fn($r) => ['name' => $r['name'], 'budget' => $r['budget'], 'spent' => $r['actual'], 'used_percent' => $r['used_percent'], 'over_by' => max(0, round($r['actual'] - ($r['budget'] ?? $r['actual']), 2))], $rows)],
            'table' => [['Category', 'Budget', 'Spent', 'Used'], array_map(fn($r) => [$r['name'], $r['budget'] === null ? '–' : self::tk($r['budget']), self::tk($r['actual']), $r['used_percent'] === null ? '–' : $r['used_percent'] . '%'], $rows)],
            'link' => ['Budgets', route('budgets.index', ['month' => $m['month']])],
        ];
    }

    private static function suggest_budget(array $a): array
    {
        $m = Budgets::month(self::month($a, 1));
        $rows = array_values(array_filter($m['rows'], fn($r) => $r['suggested'] > 0));

        return [
            'summary' => "Suggested budget for {$m['label']}: " . self::tk($m['total_suggested']) . ', with a spending limit of ' . self::tk($m['spend_cap']) . ' (70% of salary less installments).',
            'facts' => ['month' => $m['label'], 'suggested_total' => $m['total_suggested'], 'limit' => $m['spend_cap'], 'expected_income' => $m['income'],
                'categories' => array_map(fn($r) => ['name' => $r['name'], 'suggested' => $r['suggested'], 'likely_range' => [$r['lo'], $r['hi']], 'rule' => $r['rule']], $rows)],
            'table' => [['Category', 'Suggested', 'Likely range'], array_map(fn($r) => [$r['name'], self::tk($r['suggested']), number_format($r['lo']) . '–' . number_format($r['hi'])], $rows)],
            'link' => ['Edit budgets', route('budgets.index', ['month' => $m['month']])],
        ];
    }

    private static function compare(array $a): array
    {
        [$from, $to, $label] = self::range($a);
        $end = min($to, now()->toDateString());
        $s = Carbon::parse($from);
        $days = $s->diffInDays(Carbon::parse($end));
        // A period starting on a month start is compared with the same days of the month (or year) before it.
        $months = max(1, (int) round(($s->diffInDays(Carbon::parse($to)) + 1) / 30.44));
        $start = Period::currentMonth($from)[0]->isSameDay($s);
        $prev = $start ? $s->copy()->subMonthsNoOverflow($months) : $s->copy()->subDays($days + 1);
        $prevTo = min($prev->copy()->addDays($days)->toDateString(), $s->copy()->subDay()->toDateString());
        $prevFrom = $prev->toDateString();

        [$now, $before] = [self::byCategory('EXPENSE', $from, $end), self::byCategory('EXPENSE', $prevFrom, $prevTo)];
        [$inNow, $inBefore] = [array_sum(self::byCategory('INCOME', $from, $end)), array_sum(self::byCategory('INCOME', $prevFrom, $prevTo))];
        $diff = [];
        foreach (array_keys($now + $before) as $n) $diff[$n] = round(($now[$n] ?? 0) - ($before[$n] ?? 0), 2);
        uasort($diff, fn($x, $y) => abs($y) <=> abs($x));
        $total = round(array_sum($now) - array_sum($before), 2);
        $pct = array_sum($before) > 0 ? round(100 * $total / array_sum($before)) : null;

        return [
            'summary' => "Spending $from to $end: " . self::tk(array_sum($now)) . ', ' . self::tk(abs($total)) . ($total >= 0 ? ' more' : ' less') . ($pct !== null ? ' (' . abs($pct) . '%)' : '') . " than $prevFrom to $prevTo (" . self::tk(array_sum($before)) . ').',
            'facts' => ['period' => [$from, $end], 'before' => [$prevFrom, $prevTo], 'spent' => round(array_sum($now), 2), 'spent_before' => round(array_sum($before), 2), 'change' => $total, 'change_percent' => $pct,
                'income' => round($inNow, 2), 'income_before' => round($inBefore, 2), 'change_per_category' => array_slice($diff, 0, 12, true)],
            'table' => [['Category', 'Now', 'Before', 'Change'], array_map(fn($n, $d) => [$n, self::tk($now[$n] ?? 0), self::tk($before[$n] ?? 0), ($d > 0 ? '+' : ($d < 0 ? '−' : '')) . number_format(abs($d))], array_keys($diff), $diff)],
            'link' => ['Monthly Report', route('Monthly_report')],
        ];
    }

    private static function forecast(array $a): array
    {
        $next = Period::monthOf(now())->addMonthNoOverflow();
        $x = BudgetPredictor::cached('analytics', $next, fn() => (new BudgetPredictor())->analytics($next));

        return [
            'summary' => "{$x['label']}: about " . self::tk($x['spend_forecast']) . ' of spending (likely ' . number_format($x['spend_lo']) . '–' . number_format($x['spend_hi']) . ') against ' . self::tk($x['income']) . ' salary.'
                . ($x['overspend_risk'] !== null ? " Chance of passing the spending limit: {$x['overspend_risk']}%." : ''),
            'facts' => array_intersect_key($x, array_flip(['label', 'income', 'income_source', 'spend_forecast', 'spend_lo', 'spend_hi', 'spend_cap', 'overspend_risk', 'trend_per_month', 'savings_rate', 'runway_months', 'accuracy'])),
            'link' => ['Predictive Budget', route('predictive_budget')],
        ];
    }

    private static function stocks(array $a): array
    {
        $p = StockPortfolio::load();
        $t = $p['totals'];

        return [
            'summary' => 'Portfolio equity ' . self::tk($t['equity']) . ': shares ' . self::tk($t['value']) . ', cash ' . self::tk($t['cash_balance']) . '. Unrealized ' . self::tk($t['unrealized']) . ', realized ' . self::tk($t['realized']) . '. Dividends receivable ' . self::tk($t['dividends_receivable']) . '.',
            'facts' => ['totals' => array_map(fn($v) => is_float($v) ? round($v, 2) : $v, array_intersect_key($t, array_flip(['equity', 'capital', 'gain', 'value', 'cost', 'cash_balance', 'unrealized', 'realized', 'dividends_received', 'dividends_receivable']))),
                'holdings' => array_map(fn($h) => ['symbol' => $h['symbol'], 'qty' => $h['qty'], 'avg_cost' => round($h['avg_cost'], 2), 'price' => $h['price'], 'unrealized' => $h['unrealized'] === null ? null : round($h['unrealized']), 'unrealized_percent' => $h['unrealized_pct'] === null ? null : round($h['unrealized_pct'] * 100, 1), 'break_even' => round($h['break_even'], 2)], $p['holdings']),
                'rule' => 'Report only. Do not recommend buying or selling any share.'],
            'table' => [['Share', 'Qty', 'Avg cost', 'Price', 'P/L'], array_map(fn($h) => [$h['symbol'], number_format($h['qty']), number_format($h['avg_cost'], 2), $h['price'] === null ? '–' : number_format($h['price'], 2), $h['unrealized'] === null ? '–' : number_format($h['unrealized'])], $p['holdings'])],
            'link' => ['Stock Portfolio', route('stocks.index')],
        ];
    }

    private static function bills(array $a): array
    {
        $until = now()->addDays(30)->toDateString();
        $rows = [];
        foreach (RecurringTransaction::where('is_active', true)->whereNotNull('next_run_on')->whereDate('next_run_on', '<=', $until)->get() as $r) $rows[] = [$r->next_run_on->toDateString(), $r->name, 'Recurring', $r->amount, $r->kind];
        $run = DB::table('analytics_model_runs')->max('run_id');
        if ($run) {
            foreach (DB::table('analytics_recurring')->where('run_id', $run)->where('source', 'ledger')->whereBetween('next_date', [now()->toDateString(), $until])->get() as $r) $rows[] = [$r->next_date, $r->name, 'Usual payment', (float) $r->amount, 'expense'];
        }
        usort($rows, fn($x, $y) => $x[0] <=> $y[0]);
        $pay = array_filter($rows, fn($r) => $r[4] === 'expense');
        $owed = collect(VentureBilling::invoices())->filter(fn($i) => $i['due'] > 0);
        $table = array_map(fn($r) => [$r[0], $r[1], $r[2], self::tk($r[3])], $rows);
        foreach ($owed as $i) $table[] = [optional($i['model']->due_date)->toDateString() ?? '–', $i['model']->client . ' ' . $i['model']->number, 'Owed to you', self::tk($i['due'])];

        return [
            'summary' => count($rows) . ' scheduled or usual items in the next 30 days, of which ' . count($pay) . ' are payments of about ' . self::tk(array_sum(array_column($pay, 3))) . '. ' . $owed->count() . ' unpaid invoices owe you ' . self::tk($owed->sum('due')) . '.',
            'facts' => ['until' => $until, 'payments' => count($pay), 'payments_total' => round(array_sum(array_column($pay, 3)), 2), 'unpaid_invoices' => $owed->count(), 'owed_to_you' => round($owed->sum('due'), 2)],
            'table' => $table ? [['Date', 'What', 'Type', 'Amount'], $table] : null,
            'link' => ['Recurring', route('recurring.index')],
        ];
    }

    /** Figures shared by afford and plan. */
    private static function position(): array
    {
        [, $liquid, $debt] = self::accountBalances();
        $m = Budgets::month(Period::monthOf(now()));
        // Three finished months: what normally stays at the end of a month.
        [$from, $to] = [Period::monthsAgo(3)[0]->toDateString(), Period::monthsAgo(1)[1]->toDateString()];
        $spend = round(array_sum(self::byCategory('EXPENSE', $from, $to)) / 3, 2);
        $income = round(array_sum(self::byCategory('INCOME', $from, $to)) / 3, 2);
        // The usual spending still to come this month, as far as known.
        $toCome = round(max(0, $spend - $m['total_actual']), 2);

        return ['liquid' => $liquid, 'debt' => $debt, 'spent_this_month' => $m['total_actual'], 'budget_this_month' => $m['total_budget'], 'average_spend' => $spend, 'average_income' => $income,
            'average_left_per_month' => round($income - $spend, 2), 'still_to_spend_this_month' => $toCome, 'free_now' => round($liquid - $toCome, 2)];
    }

    private static function afford(array $a): array
    {
        $x = self::position();
        $amount = (float) ($a['amount'] ?? 0);
        if ($amount <= 0) {
            return ['summary' => 'Tell me the price and I will check, e.g. "can I afford 20,000". Free now: ' . self::tk($x['free_now']) . '.', 'facts' => $x];
        }
        $after = round($x['free_now'] - $amount, 2);
        $verdict = $after < 0 ? 'No: it is ' . self::tk(-$after) . ' more than you can spare now' : ($after < $x['average_spend'] ? 'Possible, but it leaves less than one month of usual spending (' . self::tk($after) . ')' : 'Yes: ' . self::tk($after) . ' stays, more than one month of usual spending');
        $wait = $after < 0 && $x['average_left_per_month'] > 0 ? (int) ceil(-$after / $x['average_left_per_month']) : null;

        return [
            'summary' => "$verdict. You have " . self::tk($x['liquid']) . ', with about ' . self::tk($x['still_to_spend_this_month']) . ' of usual spending still to come this month.' . ($wait ? " At your usual pace you could afford it in about $wait month" . ($wait > 1 ? 's' : '') . '.' : ''),
            'facts' => $x + ['price' => $amount, 'left_after' => $after, 'months_to_wait' => $wait, 'verdict' => $verdict],
            'link' => ['Cash & Accounts', route('handCashes.index')],
        ];
    }

    private static function plan(array $a): array
    {
        $x = self::position();
        $next = Budgets::month(Period::monthOf(now())->addMonthNoOverflow());
        $report = BudgetPredictor::cached('compare', Period::monthOf(now()), fn() => (new BudgetPredictor())->compare(Period::monthOf(now())));
        $wants = array_values(array_filter($next['rows'], fn($r) => $r['rule'] === 'WANTS' && $r['suggested'] > 0));
        usort($wants, fn($p, $q) => $q['suggested'] <=> $p['suggested']);
        $cuts = array_map(fn($c) => ['name' => $c['name'], 'amount' => $c['amount']], $report['cuts']);
        $goal = null;
        $steps = ['Keep ' . $next['label'] . ' spending under ' . self::tk($next['total_suggested']) . '.'];
        if (!empty($a['amount'])) {
            $months = max(1, (int) ($a['months'] ?? 12));
            $need = round($a['amount'] / $months, 2);
            $gap = round(max(0, $need - max(0, $x['average_left_per_month'])), 2);
            $goal = ['target' => $a['amount'], 'months' => $months, 'needed_per_month' => $need, 'usually_left_per_month' => $x['average_left_per_month'], 'extra_cut_needed_per_month' => $gap];
            $steps[] = 'To save ' . self::tk($a['amount']) . " in $months months put aside " . self::tk($need) . ' a month; usually ' . self::tk($x['average_left_per_month']) . ' is left' . ($gap > 0 ? ', so find ' . self::tk($gap) . ' more.' : ', so it is within reach.');
        }
        if ($cuts) $steps[] = 'Cut first: ' . implode(', ', array_map(fn($c) => $c['name'] . ' ' . self::tk($c['amount']), array_slice($cuts, 0, 3))) . '.';
        elseif ($wants) $steps[] = 'Easiest to trim: ' . implode(', ', array_map(fn($r) => $r['name'] . ' (suggested ' . self::tk($r['suggested']) . ')', array_slice($wants, 0, 3))) . '.';

        return [
            'summary' => 'Usual month: ' . self::tk($x['average_income']) . ' in, ' . self::tk($x['average_spend']) . ' out (last 3 finished months). ' . implode(' ', $steps),
            'facts' => ['usual' => $x, 'next_month' => ['label' => $next['label'], 'suggested_budget' => $next['total_suggested'], 'limit' => $next['spend_cap'], 'expected_income' => $next['income']], 'goal' => $goal, 'cuts' => $cuts,
                'wants' => array_map(fn($r) => ['name' => $r['name'], 'suggested' => $r['suggested']], array_slice($wants, 0, 6))],
            'table' => [['Step', ''], array_map(fn($s, $i) => [$i + 1, $s], $steps, array_keys($steps))],
            'link' => ['Budgets', route('budgets.index', ['month' => $next['month']])],
        ];
    }

    private static function habits(array $a): array
    {
        [$from, $to] = [now()->subDays(89)->toDateString(), now()->toDateString()];
        $days = [];
        foreach (self::ledger('EXPENSE', $from, $to)->groupBy('date')->selectRaw('date, SUM(' . LedgerSeries::AMOUNT . ') total')->get() as $r) $days[$r->date] = (float) $r->total;
        $week = array_fill_keys(['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], [0.0, 0]);
        $first = 0.0;
        for ($d = Carbon::parse($from); $d->toDateString() <= $to; $d->addDay()) {
            $v = $days[$d->toDateString()] ?? 0.0;
            $week[$d->format('l')][0] += $v;
            $week[$d->format('l')][1]++;
            if (Period::currentMonth($d)[0]->diffInDays($d) < 10) $first += $v;
        }
        $avg = array_map(fn($w) => round($w[0] / max(1, $w[1]), 2), $week);
        arsort($avg);
        $total = array_sum($days);
        $share = $total > 0 ? round($first / $total * 100) : 0;
        // Growing: the last 45 days against the 45 before.
        [$new, $old] = [self::byCategory('EXPENSE', now()->subDays(44)->toDateString(), $to), self::byCategory('EXPENSE', $from, now()->subDays(45)->toDateString())];
        $grow = [];
        foreach ($new as $n => $v) if ($v - ($old[$n] ?? 0) > 0) $grow[$n] = round($v - ($old[$n] ?? 0), 2);
        arsort($grow);
        $quiet = 90 - count(array_filter($days));

        return [
            'summary' => 'Last 90 days: you spend most on ' . array_key_first($avg) . 's (' . self::tk(reset($avg)) . ' on average) and least on ' . array_key_last($avg) . "s. $share% goes in the first 10 days of the month. $quiet days had no spending." . ($grow ? ' Growing most: ' . array_key_first($grow) . ' (+' . self::tk(reset($grow)) . ' against the 45 days before).' : ''),
            'facts' => ['days' => 90, 'average_per_weekday' => $avg, 'first_10_days_percent' => $share, 'days_without_spending' => $quiet, 'growing_categories' => array_slice($grow, 0, 5, true)],
            'table' => [['Weekday', 'Average spend'], array_map(fn($n, $v) => [$n, self::tk($v)], array_keys($avg), $avg)],
            'link' => ['Cost Optimisation', route('cost_optimisation')],
        ];
    }

    private static function app_help(array $a): array
    {
        $q = (string) (($a['search'] ?? '') ?: ($a['question'] ?? ''));
        $words = Nlp::tokens($q);
        $pages = [];
        foreach (config('navigation.groups') as $g) {
            foreach ($g['items'] as $i) {
                $hits = count(array_intersect($words, Nlp::tokens($i['label'])));
                if ($hits) $pages[] = [$hits, $i['label'], route($i['route'])];
            }
        }
        usort($pages, fn($x, $y) => $y[0] <=> $x[0]);
        $code = CodeIndex::search($q);

        return [
            'summary' => ($pages ? 'Page: ' . implode(', ', array_column(array_slice($pages, 0, 3), 1)) . '. ' : '') . ($code ? 'In the program: ' . implode(', ', array_map(fn($c) => "{$c['title']} ({$c['file']}:{$c['line']})", array_slice($code, 0, 3))) . '.' : ($pages ? '' : 'I found nothing about that in the program.')),
            'facts' => ['pages' => array_column(array_slice($pages, 0, 3), 1), 'code' => array_map(fn($c) => ['where' => "{$c['file']}:{$c['line']}", 'name' => $c['title'], 'source' => $c['text']], $code)],
            'table' => $code ? [['Where', 'What'], array_map(fn($c) => ["{$c['file']}:{$c['line']}", $c['title']], $code)] : null,
            'link' => $pages ? [$pages[0][1], $pages[0][2]] : null,
        ];
    }
}
