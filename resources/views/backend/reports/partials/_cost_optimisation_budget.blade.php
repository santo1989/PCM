@php($over = $bva['total_actual'] - $bva['total_budget'])
<div class="card mb-4">
    <div class="card-header d-flex flex-wrap gap-2 justify-content-between align-items-center">
        <span>
            {{ $bva['label'] }} ·
            @if ($bva['budget_source'] === 'saved') budget saved for this month
            @elseif ($bva['budget_source'] === 'standing') standing monthly category budgets
            @else model estimate (no budget set)
            @endif
        </span>
        <a href="{{ route('budgets.index', ['month' => $bva['month']]) }}" class="btn btn-sm btn-outline-primary">
            <i class="bi bi-pencil-square"></i> Edit budgets
        </a>
    </div>
    <div class="card-body">
        @if ($bva['budget_source'] === 'model')
            <div class="alert alert-warning small">
                No budget is set for {{ $bva['label'] }}, so the figures below use what the model predicted.
                <a href="{{ route('budgets.index', ['month' => $bva['month']]) }}">Set budgets</a> to track real limits.
            </div>
        @endif
        <div class="table-responsive">
            <table class="table table-sm align-middle mb-0">
                <thead>
                    <tr><th>Category</th><th class="text-end">Budget</th><th class="text-end">Actual</th><th class="text-end">Difference</th><th class="text-end">Used</th></tr>
                </thead>
                <tbody>
                    @forelse ($bva['rows'] as $r)
                        @php($isOver = $r['budget'] > 0 ? $r['actual'] > $r['budget'] : $r['actual'] > 0)
                        <tr class="{{ $isOver ? 'table-danger' : '' }}">
                            <td>{{ $r['name'] }}</td>
                            <td class="text-end">{{ number_format($r['budget'], 2) }}</td>
                            <td class="text-end">{{ number_format($r['actual'], 2) }}</td>
                            <td class="text-end">{{ number_format($r['gap'], 2) }}</td>
                            <td class="text-end">{{ $r['used_percent'] === null ? '—' : $r['used_percent'] . '%' }}</td>
                        </tr>
                    @empty
                        <tr><td colspan="5" class="text-center text-muted">No budgets or spending for this month.</td></tr>
                    @endforelse
                </tbody>
                <tfoot>
                    <tr class="fw-bold {{ $over > 0 ? 'text-danger' : '' }}">
                        <td>Total</td>
                        <td class="text-end">{{ number_format($bva['total_budget'], 2) }}</td>
                        <td class="text-end">{{ number_format($bva['total_actual'], 2) }}</td>
                        <td class="text-end">{{ number_format(-$over, 2) }}</td>
                        <td class="text-end">{{ $bva['total_budget'] > 0 ? round($bva['total_actual'] / $bva['total_budget'] * 100) . '%' : '—' }}</td>
                    </tr>
                </tfoot>
            </table>
        </div>
        @if (!empty($bva['cuts']))
            <div class="alert alert-info small mt-3 mb-0">
                <strong>{{ number_format($bva['over_limit'], 0) }} over the 70% limit.</strong> To get back under it, cut:
                @foreach ($bva['cuts'] as $c)
                    {{ $c['name'] }} <strong>{{ number_format($c['amount'], 0) }}</strong> <span class="text-muted">({{ $c['rule'] }})</span>{{ $loop->last ? '' : ',' }}
                @endforeach
            </div>
        @endif
    </div>
</div>
