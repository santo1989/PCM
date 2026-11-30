@php
    $n0 = fn($v) => number_format((float) $v, 0);
    $bar = fn($p) => $p === null ? 'bg-secondary' : ($p >= 100 ? 'bg-danger' : ($p >= 80 ? 'bg-warning' : 'bg-success'));
    $srcText = ['saved' => 'Saved for this month', 'standing' => 'Standing category budgets (nothing saved for this month)', 'none' => 'No budget yet'][$d['source']];
    $hasSuggestions = collect($d['rows'])->contains(fn($r) => $r['suggested'] > 0);

    // Report figures (aggregates only).
    $rr = collect($report['rows']);
    $over = $rr->filter(fn($r) => $r['budget'] > 0 && $r['gap'] < 0);
    $savings = $over->sum(fn($r) => -$r['gap']);
    $cutTotal = collect($report['cuts'])->sum('amount');
    $metrics = [
        'month' => $report['label'], 'budget_source' => $report['budget_source'], 'total_budget' => round($report['total_budget']),
        'total_actual' => round($report['total_actual']), 'limit_70_percent_of_salary' => round($report['limit']),
        'over_limit' => round($report['over_limit']), 'overspent_categories' => $over->count(), 'overspend_total' => round($savings),
        'unusual_categories' => $rr->where('unusual', true)->count(), 'forecast_error_percent' => $report['accuracy'],
        'top_overspends' => $over->sortBy('gap')->take(3)->map(fn($r) => ['category' => $r['name'], 'over_by' => round(-$r['gap'])])->values()->all(),
        'cuts' => collect($report['cuts'])->take(5)->map(fn($c) => ['category' => $c['name'], 'amount' => $c['amount']])->all(),
    ];
    $insights = [];
    $actions = [];
    if ($report['limit'] > 0) {
        $insights[] = $report['over_limit'] > 0
            ? "Spending is {$n0($report['over_limit'])} over the 70% of salary limit ({$n0($report['limit'])})."
            : "Spending is within the 70% of salary limit ({$n0($report['limit'])}).";
    }
    if ($over->count()) {
        $insights[] = "{$over->count()} categories are over budget by {$n0($savings)} in total.";
    }
    if ($metrics['unusual_categories']) {
        $insights[] = "{$metrics['unusual_categories']} categories are above their usual range.";
    }
    foreach (array_slice($report['cuts'], 0, 3) as $c) {
        $actions[] = "Cut {$c['name']} by about {$n0($c['amount'])}.";
    }
    if (!$actions && $over->count()) {
        $actions[] = 'Bring the overspent categories back to their budgets.';
    }
    if (!$insights) {
        $insights[] = 'Not enough budget or spending data for this month yet.';
    }
    if (!$actions) {
        $actions[] = 'Keep spending at this pace and review again next week.';
    }
@endphp
<x-backend.layouts.master>
    <x-slot name="pageTitle">Budgets</x-slot>

    <x-backend.layouts.elements.message :message="session('message')" />
    <x-backend.layouts.elements.errors />

    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
            <h2 class="h4 mb-0">Budgets · {{ $d['label'] }}</h2>
            <div class="text-muted small">{{ \Carbon\Carbon::parse($d['from'])->format('j M Y') }} – {{ \Carbon\Carbon::parse($d['to'])->format('j M Y') }}
                · {{ $srcText }}
                @if ($d['is_current']) · <span class="badge text-bg-primary">current</span>
                @elseif ($d['is_future']) · <span class="badge text-bg-info">upcoming</span>
                @else · <span class="badge text-bg-secondary">closed month (editable)</span> @endif
            </div>
        </div>
        <a href="{{ route('cost_optimisation') }}" class="btn btn-outline-dark btn-sm"><i class="bi bi-scissors"></i> Cost Optimisation</a>
    </div>

    <form method="GET" action="{{ route('budgets.index') }}" class="d-flex flex-wrap gap-2 align-items-center mb-3">
        <a href="{{ route('budgets.index', ['month' => $thisMonth['key']]) }}" class="btn btn-sm {{ $d['month'] === $thisMonth['key'] ? 'btn-primary' : 'btn-outline-primary' }}">This month<span class="d-none d-sm-inline"> · {{ $thisMonth['text'] }}</span></a>
        <a href="{{ route('budgets.index', ['month' => $nextMonth['key']]) }}" class="btn btn-sm {{ $d['month'] === $nextMonth['key'] ? 'btn-primary' : 'btn-outline-primary' }}">Next month<span class="d-none d-sm-inline"> · {{ $nextMonth['text'] }}</span></a>
        <input type="month" name="month" value="{{ $d['month'] }}" class="form-control form-control-sm w-auto" aria-label="Month" onchange="this.form.submit()">
    </form>

    <div class="row g-2 mb-3">
        @foreach ([
            ['Budget', $n0($d['total_budget']), $d['source'] === 'none' ? 'none set' : $d['source']],
            ['Suggested', $n0($d['total_suggested']), 'from your history'],
            ['Spent so far', $n0($d['total_actual']), $d['is_future'] ? 'month not started' : 'day ' . $d['days_elapsed'] . ' of ' . $d['days']],
            ['Heading for', $n0($d['total_projected']), 'at the current pace'],
            ['Salary cap (70%)', $n0($d['spend_cap']), 'salary ' . $n0($d['income']) . ' (' . $d['income_source'] . ')'],
            ['Gap', $n0($d['gap']), $d['gap'] > 0 ? 'suggestions exceed the cap' : 'within the cap'],
        ] as [$t, $v, $s])
            <div class="col-6 col-md-4 col-xl-2">
                <div class="card h-100"><div class="card-body py-2">
                    <div class="small text-muted">{{ $t }}</div>
                    <div class="fs-5 fw-semibold">{{ $v }}</div>
                    <div class="small text-muted">{{ $s }}</div>
                </div></div>
            </div>
        @endforeach
    </div>

    <ul class="nav nav-tabs mb-3" role="tablist">
        <li class="nav-item"><button class="nav-link active" data-bs-toggle="tab" data-bs-target="#tab-plan" type="button" role="tab">Suggested budgets</button></li>
        <li class="nav-item"><button class="nav-link" data-bs-toggle="tab" data-bs-target="#tab-report" type="button" role="tab">Budget vs actual</button></li>
    </ul>

    <div class="tab-content">
        <div class="tab-pane fade show active" id="tab-plan" role="tabpanel">
            <div class="d-flex flex-wrap gap-2 mb-2">
                <button type="button" class="btn btn-outline-primary btn-sm" id="use-all" {{ $hasSuggestions ? '' : 'disabled' }}><i class="bi bi-magic"></i> Use all suggestions</button>
                <form method="POST" action="{{ route('budgets.apply') }}" class="d-inline" onsubmit="return confirm('Replace the {{ $d['label'] }} budget with the suggestions?')">
                    @csrf <input type="hidden" name="month" value="{{ $d['month'] }}"> <input type="hidden" name="what" value="suggested">
                    <button class="btn btn-outline-secondary btn-sm" {{ $hasSuggestions ? '' : 'disabled' }}><i class="bi bi-clipboard-check"></i> Save suggestions as budget</button>
                </form>
                <form method="POST" action="{{ route('budgets.apply') }}" class="d-inline" onsubmit="return confirm('Replace the {{ $d['label'] }} budget with the standing category budgets?')">
                    @csrf <input type="hidden" name="month" value="{{ $d['month'] }}"> <input type="hidden" name="what" value="standing">
                    <button class="btn btn-outline-secondary btn-sm"><i class="bi bi-arrow-repeat"></i> Copy standing budgets</button>
                </form>
            </div>

            <form method="POST" action="{{ route('budgets.save') }}" class="card mb-3">
                @csrf <input type="hidden" name="month" value="{{ $d['month'] }}">
                <div class="table-responsive">
                    <table class="table table-sm align-middle mb-0">
                        <thead><tr><th>Category</th><th>Rule</th><th class="text-end">Suggested</th><th style="min-width:8rem">Budget</th><th class="text-end">Actual</th><th style="min-width:7rem">Used</th></tr></thead>
                        <tbody>
                        @forelse ($d['rows'] as $r)
                            <tr>
                                <td>{{ $r['name'] }}</td>
                                <td><span class="badge text-bg-light">{{ $r['rule'] }}</span></td>
                                <td class="text-end text-nowrap">
                                    @if ($r['suggested'] > 0)
                                        {{ $n0($r['suggested']) }} <a href="#" class="small use-one" data-id="{{ $r['category_id'] }}" data-value="{{ $r['suggested'] }}">use</a>
                                        <div class="small text-muted">{{ $n0($r['lo']) }}–{{ $n0($r['hi']) }}</div>
                                    @else <span class="text-muted">–</span> @endif
                                </td>
                                <td><input type="number" min="0" step="1" inputmode="numeric" class="form-control form-control-sm budget-input" id="b{{ $r['category_id'] }}"
                                        name="budgets[{{ $r['category_id'] }}]" value="{{ $r['budget'] !== null ? round($r['budget']) : '' }}" data-suggested="{{ $r['suggested'] }}"></td>
                                <td class="text-end">{{ $n0($r['actual']) }}</td>
                                <td>
                                    @if ($r['used_percent'] !== null)
                                        <div class="progress" style="height:.6rem" role="progressbar" aria-valuenow="{{ min(100, $r['used_percent']) }}" aria-valuemin="0" aria-valuemax="100">
                                            <div class="progress-bar {{ $bar($r['used_percent']) }}" style="width: {{ min(100, max(0, $r['used_percent'])) }}%"></div>
                                        </div>
                                        <div class="small {{ $r['used_percent'] >= 100 ? 'text-danger' : 'text-muted' }}">{{ $r['used_percent'] }}%</div>
                                    @else <span class="text-muted small">no budget</span> @endif
                                </td>
                            </tr>
                        @empty
                            <tr><td colspan="6" class="text-muted text-center py-3">No categories with data for this month yet.</td></tr>
                        @endforelse
                        </tbody>
                    </table>
                </div>
                <div class="card-footer d-flex flex-wrap gap-2 justify-content-between align-items-center">
                    <span class="small text-muted">Empty or 0 means no budget. Saving replaces this month's budget.</span>
                    <button type="submit" class="btn btn-primary"><i class="bi bi-save"></i> Save budget for {{ $d['label'] }}</button>
                </div>
            </form>
        </div>

        <div class="tab-pane fade" id="tab-report" role="tabpanel">
            <div data-export-region>
                <h3 class="h5">Budget vs actual · {{ $report['label'] }}</h3>
                <p class="small text-muted">Budget: {{ ['saved' => 'saved for the month', 'standing' => 'standing category budgets', 'model' => 'what the model predicted (no budget set)'][$report['budget_source']] ?? $report['budget_source'] }}.
                    @if ($report['accuracy'] !== null) Forecast error over the last 6 months: {{ $report['accuracy'] }}%. @endif</p>

                <div class="card mb-3">
                    <div class="table-responsive">
                        <table class="table table-sm align-middle mb-0">
                            <thead><tr><th>Category</th><th class="text-end">Budget</th><th class="text-end">Actual</th><th class="text-end">Difference</th><th class="text-end">Used</th><th>Notes</th></tr></thead>
                            <tbody>
                            @foreach ($report['rows'] as $r)
                                <tr>
                                    <td>{{ $r['name'] }}</td>
                                    <td class="text-end">{{ $n0($r['budget']) }}</td>
                                    <td class="text-end">{{ $n0($r['actual']) }}</td>
                                    <td class="text-end {{ $r['gap'] < 0 ? 'text-danger fw-semibold' : '' }}">{{ $r['gap'] < 0 ? '-' : '' }}{{ $n0(abs($r['gap'])) }}</td>
                                    <td class="text-end">{{ $r['used_percent'] !== null ? $r['used_percent'] . '%' : '–' }}</td>
                                    <td class="small">
                                        @if ($r['unusual']) <span class="badge text-bg-warning">unusual</span> @endif
                                        @if ($r['overruns'] > 0) over budget in {{ $r['overruns'] }} of last 6 months @endif
                                    </td>
                                </tr>
                            @endforeach
                            </tbody>
                            <tfoot class="fw-semibold">
                                <tr><td>Total</td><td class="text-end">{{ $n0($report['total_budget']) }}</td><td class="text-end">{{ $n0($report['total_actual']) }}</td>
                                    <td class="text-end">{{ $n0($report['total_budget'] - $report['total_actual']) }}</td>
                                    <td class="text-end">{{ $report['total_budget'] > 0 ? round($report['total_actual'] / $report['total_budget'] * 100) . '%' : '–' }}</td><td></td></tr>
                            </tfoot>
                        </table>
                    </div>
                </div>

                <div class="row g-2 mb-3">
                    <div class="col-md-6"><div class="card h-100"><div class="card-body">
                        <div class="small text-muted">70% of salary limit</div>
                        <div class="fs-5 fw-semibold">{{ $n0($report['limit']) }}</div>
                        <div class="small {{ $report['over_limit'] > 0 ? 'text-danger' : 'text-success' }}">
                            @if ($report['limit'] <= 0) No salary found for this month.
                            @elseif ($report['over_limit'] > 0) Over the limit by {{ $n0($report['over_limit']) }}.
                            @else Within the limit. @endif
                            @if ($report['actual_percent_of_income'] !== null) Spending plus counted installments = {{ $report['actual_percent_of_income'] }}% of salary. @endif
                        </div>
                    </div></div></div>
                    <div class="col-md-6"><div class="card h-100"><div class="card-body">
                        <div class="small text-muted">Potential savings (sum of overspends)</div>
                        <div class="fs-5 fw-semibold">{{ $n0($savings) }}</div>
                        <div class="small text-muted">{{ $over->count() }} categories over their budget.</div>
                    </div></div></div>
                </div>

                @if ($report['cuts'])
                    <div class="card mb-3">
                        <div class="card-header">Where to cut ({{ $n0($cutTotal) }} in total)</div>
                        <ul class="list-group list-group-flush">
                            @foreach ($report['cuts'] as $c)
                                <li class="list-group-item d-flex justify-content-between"><span>{{ $c['name'] }} <span class="badge text-bg-light">{{ $c['rule'] }}</span></span><strong>-{{ $n0($c['amount']) }}</strong></li>
                            @endforeach
                        </ul>
                    </div>
                @endif
            </div>

            <x-ai-recommendations page="budgets" :metrics="$metrics" :template="['insights' => $insights, 'actions' => $actions]" />
            <a href="{{ route('cost_optimisation') }}" class="btn btn-outline-dark btn-sm mt-3"><i class="bi bi-scissors"></i> Open Cost Optimisation</a>
        </div>
    </div>

    <script>
        (function () {
            var inputs = document.querySelectorAll('.budget-input');
            document.getElementById('use-all').addEventListener('click', function () {
                inputs.forEach(function (i) { if (+i.dataset.suggested > 0) i.value = Math.round(i.dataset.suggested); });
            });
            document.querySelectorAll('.use-one').forEach(function (a) {
                a.addEventListener('click', function (e) { e.preventDefault(); document.getElementById('b' + a.dataset.id).value = Math.round(a.dataset.value); });
            });
        })();
    </script>
</x-backend.layouts.master>
