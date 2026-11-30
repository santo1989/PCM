<?php

namespace App\Http\Controllers;

use App\Models\Category;
use App\Services\BudgetPredictor;
use App\Services\Budgets;
use App\Support\Period;
use Carbon\Carbon;
use Illuminate\Http\Request;

class BudgetController extends Controller
{
    private function month(Request $request, string $key = 'month'): Carbon
    {
        $v = $request->validate([$key => ['nullable', 'regex:/^\d{4}-(0[1-9]|1[0-2])$/']])[$key] ?? null;

        return Period::monthOf($v ? $v . '-01' : now());
    }

    private function quick(Carbon $m): array
    {
        [$a, $b] = Period::monthRange($m->year, $m->month);

        return ['key' => $m->format('Y-m'), 'text' => $m->format('F Y') . ' · ' . $a->format('j M') . ' – ' . $b->format('j M')];
    }

    public function index(Request $request)
    {
        $month = $this->month($request);
        $cur = Period::monthOf(now());
        $data = Budgets::month($month);
        $report = BudgetPredictor::cached('compare', $month, fn() => (new BudgetPredictor())->compare($month));

        return view('backend.budgets.index', [
            'd' => $data, 'report' => $report,
            'thisMonth' => $this->quick($cur), 'nextMonth' => $this->quick($cur->copy()->addMonthNoOverflow()),
        ]);
    }

    public function save(Request $request)
    {
        $month = $this->month($request);
        $in = $request->validate(['budgets' => ['nullable', 'array'], 'budgets.*' => ['nullable', 'numeric', 'min:0']]);
        $n = Budgets::save($month, $in['budgets'] ?? []);

        return redirect()->route('budgets.index', ['month' => $month->format('Y-m')])
            ->with('message', "Saved {$n} budget lines for " . $month->format('F Y') . '.');
    }

    /** Copy the model's suggestions (what=suggested) or the standing category budgets (what=standing) into a month. */
    public function apply(Request $request)
    {
        $month = $this->month($request);
        $what = $request->validate(['what' => ['required', 'in:suggested,standing']])['what'];
        $amounts = $what === 'standing'
            ? Category::where('types', 'EXPENSE')->where('monthly_budget', '>', 0)->whereNotIn('id', Budgets::NOT_SPENDING)->pluck('monthly_budget', 'id')->all()
            : collect(Budgets::month($month)['rows'])->filter(fn($r) => $r['suggested'] > 0)->pluck('suggested', 'category_id')->all();
        $n = Budgets::save($month, $amounts);

        return redirect()->route('budgets.index', ['month' => $month->format('Y-m')])
            ->with('message', "Copied {$n} " . ($what === 'standing' ? 'standing' : 'suggested') . ' budgets into ' . $month->format('F Y') . '.');
    }
}
