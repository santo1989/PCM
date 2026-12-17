@php
    $n0 = fn($v) => number_format((float) $v, 0);
    $cfg = config('income_tax');
    $tp = $data['taxpayer'] ?? [];
    [$iyFrom, $iyTo] = [\Carbon\Carbon::parse($ledger['from']), \Carbon\Carbon::parse($ledger['to'])];
    $incomeYear = $iyFrom->year . '-' . $iyTo->year;
    $badge = ['danger' => 'danger', 'warning' => 'warning', 'info' => 'info', 'ok' => 'success'];
    $icon = ['danger' => 'bi-x-octagon', 'warning' => 'bi-exclamation-triangle', 'info' => 'bi-info-circle', 'ok' => 'bi-check-circle'];
    $categories = ['threshold' => 'General', 'threshold_women_65plus' => 'Woman / aged 65+', 'threshold_disabled_third_gender' => 'Disabled / third gender', 'threshold_freedom_fighter' => 'War-wounded freedom fighter'];

    // Aggregates only for the AI: no names, TIN or employer.
    $metrics = [
        'assessment_year' => $ay, 'gross_salary' => round($c['gross_salary']), 'salary_exempt' => round($c['salary_exempt']),
        'total_taxable_income' => round($c['total_income']), 'tax_free_threshold' => round($c['threshold']), 'headroom_below_threshold' => round($c['headroom']),
        'gross_tax' => round($c['gross_tax']), 'investment_rebate' => round($c['rebate']), 'allowable_investment' => round($c['allowable_investment']),
        'dps_invested' => round($c['investment_dps']), 'dps_cap' => round($rules['dps_cap']), 'rebate_income_pct' => $rules['rebate_income_pct'],
        'rebate_investment_pct' => $rules['rebate_investment_pct'], 'rebate_cap' => round($rules['rebate_cap']), 'minimum_tax' => round($rules['minimum_tax']),
        'tax_payable' => round($c['tax_payable']), 'tax_already_paid' => round($c['tax_paid']), 'balance_due' => round($c['balance']),
        'lifestyle_total' => round($c['lifestyle_total']), 'wealth_gap' => round($c['wealth_gap']),
        'audit_flags' => collect($review['checks'])->whereIn(0, ['danger', 'warning'])->count(),
    ];
    $insights = array_map(fn($x) => $x[1], array_values(array_filter($review['checks'], fn($x) => in_array($x[0], ['danger', 'warning']))));
    $insights = array_slice($insights ?: ['No audit-risk flags for this year.'], 0, 4);
    $actions = $review['tips'] ?: ['Keep every certificate and bank statement for this year.'];

    $salaryRows = array_filter($cfg['salary_lines'], fn($k) => (float) ($c['salary'][$k] ?? 0) > 0, ARRAY_FILTER_USE_KEY);
    $regular = array_diff_key($salaryRows, array_flip(['festival_bonus', 'leave', 'arrear']));
@endphp
<x-backend.layouts.master>
    <x-slot name="pageTitle">Income Tax</x-slot>

    <x-backend.layouts.elements.message :message="session('message')" />
    <x-backend.layouts.elements.errors />

    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
            <h2 class="h4 mb-0">Income Tax · Assessment Year {{ $ay }}</h2>
            <div class="text-muted small">Income year {{ $iyFrom->format('j M Y') }} – {{ $iyTo->format('j M Y') }} · Return due {{ \Carbon\Carbon::parse($review['due'])->format('j M Y') }}
                · @if ($saved)<span class="badge text-bg-success">saved</span>@else<span class="badge text-bg-secondary">not saved — figures from your records</span>@endif
                @unless ($rules['verified'] ?? false) <span class="badge text-bg-warning">rates not verified</span> @endunless
            </div>
        </div>
        <div class="d-flex gap-2">
            <button type="button" class="btn btn-outline-dark btn-sm" onclick="window.print()"><i class="bi bi-printer"></i> Print return</button>
            <a href="#edit" class="btn btn-primary btn-sm"><i class="bi bi-pencil-square"></i> Enter figures</a>
        </div>
    </div>

    <form method="GET" action="{{ route('income_tax.index') }}" class="d-flex flex-wrap gap-2 align-items-center mb-3 d-print-none">
        @foreach ($years as $y)
            <a href="{{ route('income_tax.index', ['ay' => $y]) }}" class="btn btn-sm {{ $y === $ay ? 'btn-primary' : 'btn-outline-primary' }}">AY {{ $y }}</a>
        @endforeach
        <input type="text" name="ay" class="form-control form-control-sm w-auto" placeholder="e.g. 2027-2028" pattern="\d{4}-\d{4}" aria-label="Open assessment year">
        <button class="btn btn-sm btn-outline-secondary">Open year</button>
    </form>

    <div class="row g-2 mb-3">
        @foreach ([
            ['Gross salary', $c['gross_salary'], 'certificate total'],
            ['Taxable income', $c['total_income'], 'after ' . $n0($c['salary_exempt']) . ' exempt'],
            ['Tax-free limit', $c['threshold'], $categories[$data['category']] ?? 'General'],
            ['Tax payable', $c['tax_payable'], 'rebate ' . $n0($c['rebate'])],
            [$c['balance'] < 0 ? 'Refund' : 'To pay with return', abs($c['balance']), 'paid ' . $n0($c['tax_paid'])],
            ['Wealth gap', $c['wealth_gap'], abs($c['wealth_gap']) > 1000 ? 'must be fixed' : 'reconciled'],
        ] as [$t, $v, $s])
            <div class="col-6 col-md-4 col-xl-2">
                <div class="card h-100"><div class="card-body py-2">
                    <div class="small text-muted">{{ $t }}</div>
                    <div class="fs-5 fw-semibold">{{ $n0($v) }}</div>
                    <div class="small text-muted">{{ $s }}</div>
                </div></div>
            </div>
        @endforeach
    </div>

    <div class="row g-3">
        <div class="col-xl-7" data-export-region>
            {{-- Employer's certificate layout: monthly and yearly per component. --}}
            <div class="card mb-3">
                <div class="card-header">Salary breakdown (Certificate of Payment of Salary, {{ $iyFrom->format('M Y') }} – {{ $iyTo->format('M Y') }})</div>
                <div class="card-body small pb-0">
                    @if (!empty($tp['name']))<div><strong>{{ $tp['name'] }}</strong>@if (!empty($tp['designation'])), {{ $tp['designation'] }}@endif</div>@endif
                    @if (!empty($tp['employer']))<div class="text-muted">{{ $tp['employer'] }}</div>@endif
                </div>
                <div class="table-responsive">
                    <table class="table table-sm mb-0">
                        <thead><tr><th>Particulars</th><th class="text-end">Monthly</th><th class="text-end">Yearly (Tk)</th></tr></thead>
                        <tbody>
                            @forelse ($regular as $k => $label)
                                <tr><td>{{ $label }}</td><td class="text-end">{{ $n0($c['salary'][$k] / 12) }}</td><td class="text-end">{{ $n0($c['salary'][$k]) }}</td></tr>
                            @empty
                                <tr><td colspan="3" class="text-muted">No salary entered yet — use “Enter figures”.</td></tr>
                            @endforelse
                            @if ($regular)
                                @php $sub = array_sum(array_intersect_key($c['salary'], $regular)); @endphp
                                <tr class="fw-semibold"><td>Sub Total</td><td class="text-end">{{ $n0($sub / 12) }}</td><td class="text-end">{{ $n0($sub) }}</td></tr>
                            @endif
                            @foreach (array_diff_key($salaryRows, $regular) as $k => $label)
                                <tr><td>{{ $label }}</td><td></td><td class="text-end">{{ $n0($c['salary'][$k]) }}</td></tr>
                            @endforeach
                            <tr class="table-light fw-bold"><td>Grand Total</td><td></td><td class="text-end">{{ $n0($c['gross_salary']) }}</td></tr>
                            <tr><td>Tax deducted at source</td><td></td><td class="text-end">{{ $n0($data['tax_deducted'] ?? 0) }}</td></tr>
                        </tbody>
                    </table>
                </div>
            </div>

            {{-- IT-11GA: Statement of income and tax. --}}
            <div class="card mb-3">
                <div class="card-header">Return of income (IT-11GA) · Part 2: Statement of income and tax</div>
                <div class="card-body small pb-0">
                    <div class="row">
                        <div class="col-sm-6">Name: <strong>{{ $tp['name'] ?? '—' }}</strong></div>
                        <div class="col-sm-6">TIN: <strong>{{ $tp['tin'] ?? '—' }}</strong></div>
                        <div class="col-sm-6">Circle / Zone: {{ $tp['circle'] ?? '—' }} / {{ $tp['zone'] ?? '—' }}</div>
                        <div class="col-sm-6">Assessment year: {{ $ay }} · Resident individual</div>
                    </div>
                </div>
                <div class="table-responsive">
                    <table class="table table-sm mb-0">
                        <tbody>
                            @foreach (\App\Services\IncomeTax\Calculator::HEADS as $k => $label)
                                <tr><td>{{ $loop->iteration }}. {{ $label }}@if ($k === 'employment') <span class="text-muted">(Schedule 1)</span>@endif</td><td class="text-end">{{ $n0($c['heads'][$k]) }}</td></tr>
                            @endforeach
                            <tr class="fw-bold table-light"><td>Total income</td><td class="text-end">{{ $n0($c['total_income']) }}</td></tr>
                            <tr><td colspan="2" class="text-muted small">Tax on total income (first {{ $n0($c['threshold']) }} at 0%)</td></tr>
                            @foreach ($c['bands'] as $b)
                                <tr><td class="ps-4">{{ $n0($b['to'] - $b['from']) }} at {{ $b['rate'] + 0 }}%</td><td class="text-end">{{ $n0($b['tax']) }}</td></tr>
                            @endforeach
                            <tr><td>Gross tax on taxable income</td><td class="text-end">{{ $n0($c['gross_tax']) }}</td></tr>
                            <tr><td>Tax rebate (Schedule 5)</td><td class="text-end">{{ $n0($c['rebate']) }}</td></tr>
                            <tr><td>Net tax after rebate</td><td class="text-end">{{ $n0($c['net_tax']) }}</td></tr>
                            <tr><td>Minimum tax</td><td class="text-end">{{ $n0($c['minimum_tax']) }}</td></tr>
                            <tr class="fw-bold"><td>Tax payable</td><td class="text-end">{{ $n0($c['tax_payable']) }}</td></tr>
                            <tr><td>Tax deducted at source / advance tax paid</td><td class="text-end">{{ $n0($c['tax_paid']) }}</td></tr>
                            <tr class="fw-bold table-light"><td>{{ $c['balance'] < 0 ? 'Refundable' : 'Tax paid with this return' }}</td><td class="text-end">{{ $n0(abs($c['balance'])) }}</td></tr>
                            <tr><td>Tax-exempted income (salary exemption + other)</td><td class="text-end">{{ $n0($c['salary_exempt'] + (float) ($data['exempt_other'] ?? 0)) }}</td></tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <div class="card mb-3">
                <div class="card-header">Schedule 1 (b): Income from employment</div>
                <table class="table table-sm mb-0">
                    <tbody>
                        @foreach ($salaryRows as $k => $label)
                            <tr><td>{{ $label }}</td><td class="text-end">{{ $n0($c['salary'][$k]) }}</td></tr>
                        @endforeach
                        <tr class="fw-semibold"><td>Total salary received</td><td class="text-end">{{ $n0($c['gross_salary']) }}</td></tr>
                        <tr><td>Exempted: lesser of {{ round($rules['salary_exempt_fraction'] * 100, 2) }}% of salary and {{ $n0($rules['salary_exempt_cap']) }}</td><td class="text-end">{{ $n0($c['salary_exempt']) }}</td></tr>
                        <tr class="fw-bold table-light"><td>Taxable income from employment</td><td class="text-end">{{ $n0($c['heads']['employment']) }}</td></tr>
                    </tbody>
                </table>
            </div>

            <div class="card mb-3">
                <div class="card-header">Schedule 5: Investment tax rebate</div>
                <table class="table table-sm mb-0">
                    <tbody>
                        @forelse ($data['investments'] as $i)
                            <tr><td>{{ $i['name'] ?: 'Investment' }} <span class="badge text-bg-light">{{ ($i['kind'] ?? 'other') === 'dps' ? 'DPS' : 'other' }}</span></td><td class="text-end">{{ $n0($i['amount']) }}</td></tr>
                        @empty
                            <tr><td colspan="2" class="text-muted">No investments entered. DPS/FD deposits in your records this year: {{ $n0($ledger['dps_deposits']) }}.</td></tr>
                        @endforelse
                        <tr><td>Allowable investment (DPS counted up to {{ $n0($rules['dps_cap']) }})</td><td class="text-end">{{ $n0($c['allowable_investment']) }}</td></tr>
                        <tr><td>{{ $rules['rebate_income_pct'] + 0 }}% of taxable income</td><td class="text-end">{{ $n0($c['total_income'] * $rules['rebate_income_pct'] / 100) }}</td></tr>
                        <tr><td>{{ $rules['rebate_investment_pct'] + 0 }}% of allowable investment</td><td class="text-end">{{ $n0($c['allowable_investment'] * $rules['rebate_investment_pct'] / 100) }}</td></tr>
                        <tr><td>Fixed cap</td><td class="text-end">{{ $n0($rules['rebate_cap']) }}</td></tr>
                        <tr class="fw-bold table-light"><td>Rebate (lowest of the above, not more than the tax)</td><td class="text-end">{{ $n0($c['rebate']) }}</td></tr>
                    </tbody>
                </table>
            </div>

            <div class="card mb-3">
                <div class="card-header">IT-10BB: Statement of expenses relating to lifestyle</div>
                <table class="table table-sm mb-0">
                    <thead><tr><th>Particulars</th><th class="text-end">Return</th><th class="text-end">Your records</th></tr></thead>
                    <tbody>
                        @foreach ($cfg['lifestyle_lines'] as $k => $label)
                            <tr><td>{{ $k }}. {{ $label }}</td>
                                <td class="text-end">{{ $n0($k === 8 ? $c['tax_paid'] : ($c['lifestyle'][$k] ?? 0)) }}</td>
                                <td class="text-end text-muted">{{ $k === 8 ? '' : $n0($ledger['lifestyle'][$k] ?? 0) }}</td></tr>
                        @endforeach
                        <tr class="fw-bold table-light"><td>Total</td><td class="text-end">{{ $n0($c['lifestyle_total']) }}</td><td class="text-end text-muted">{{ $n0(array_sum($ledger['lifestyle'])) }}</td></tr>
                    </tbody>
                </table>
            </div>

            <div class="card mb-3">
                <div class="card-header">IT-10B: Statement of assets, liabilities and expenses (on {{ $iyTo->format('j M Y') }})</div>
                <table class="table table-sm mb-0">
                    <tbody>
                        @foreach ($assetLabels as $k => $label)
                            @if ((float) ($data['assets'][$k] ?? 0) > 0 || in_array($k, ['bank', 'cash', 'dps']))
                                <tr><td>{{ $label }}</td><td class="text-end">{{ $n0($data['assets'][$k] ?? 0) }}</td></tr>
                            @endif
                        @endforeach
                        <tr class="fw-semibold"><td>Total assets</td><td class="text-end">{{ $n0($c['assets_total']) }}</td></tr>
                        <tr><td>Less: liabilities (loans, card dues)</td><td class="text-end">{{ $n0($data['liabilities'] ?? 0) }}</td></tr>
                        <tr class="fw-bold table-light"><td>Net wealth at the end of the income year</td><td class="text-end">{{ $n0($c['net_wealth']) }}</td></tr>
                        <tr><td colspan="2" class="text-muted small pt-3">Reconciliation (sources of fund − outflow = change in net wealth)</td></tr>
                        <tr><td>Net wealth at the start of the year</td><td class="text-end">{{ $n0($data['previous_net_wealth']) }}</td></tr>
                        <tr><td>+ Total income, tax-exempt income and gifts</td><td class="text-end">{{ $n0($c['sources_of_fund']) }}</td></tr>
                        <tr><td>− Lifestyle expenses (incl. tax) and other outflow</td><td class="text-end">{{ $n0($c['total_outflow']) }}</td></tr>
                        <tr class="fw-semibold"><td>Expected net wealth</td><td class="text-end">{{ $n0($c['expected_net_wealth']) }}</td></tr>
                        <tr class="{{ abs($c['wealth_gap']) > 1000 ? 'table-danger' : 'table-success' }} fw-bold"><td>Difference (must be about 0)</td><td class="text-end">{{ $n0($c['wealth_gap']) }}</td></tr>
                    </tbody>
                </table>
            </div>
        </div>

        <div class="col-xl-5">
            <div class="card mb-3">
                <div class="card-header"><i class="bi bi-shield-check"></i> Audit-risk check (NBR audit guideline 2026)</div>
                <ul class="list-group list-group-flush">
                    @foreach ($review['checks'] as [$level, $text])
                        <li class="list-group-item small"><i class="bi {{ $icon[$level] }} text-{{ $badge[$level] }}"></i> {{ $text }}</li>
                    @endforeach
                </ul>
            </div>

            <x-ai-recommendations page="income-tax" :metrics="$metrics" :template="['insights' => $insights, 'actions' => $actions]" title="AI tax-saving advice" />

            <div class="card mt-3">
                <div class="card-header">Other income in your records ({{ $incomeYear }})</div>
                <ul class="list-group list-group-flush small">
                    <li class="list-group-item d-flex justify-content-between"><span>Salary + festival bonus received</span><strong>{{ $n0($ledger['salary_received']) }}</strong></li>
                    @forelse ($ledger['other_income'] as $name => $o)
                        <li class="list-group-item d-flex justify-content-between"><span>{{ $name }} <span class="badge text-bg-light">{{ $o['head'] }}</span></span><strong>{{ $n0($o['amount']) }}</strong></li>
                    @empty
                        <li class="list-group-item text-muted">None recorded.</li>
                    @endforelse
                </ul>
            </div>

            <div class="card mt-3 d-print-none">
                <div class="card-header">How to file this return</div>
                <ol class="card-body small mb-0 ps-4">
                    <li>Get the salary certificate and the bank statements for {{ $iyFrom->format('M Y') }} – {{ $iyTo->format('M Y') }}, plus certificates for every DPS, FDR, savings certificate and insurance premium.</li>
                    <li>Enter the certificate lines, tax deducted and investments below; check the rates in Settings against NBR’s figures.</li>
                    <li>Bring the lifestyle (IT-10BB) and the assets (IT-10B) into line until the wealth difference is about 0.</li>
                    <li>Clear every red and yellow audit flag.</li>
                    <li>File online at etaxnbr.gov.bd (or on paper at your tax circle) by {{ \Carbon\Carbon::parse($review['due'])->format('j M Y') }}, pay any balance, and keep the acknowledgement slip.</li>
                </ol>
            </div>
        </div>
    </div>

    {{-- Entry form: one year's figures and its tax rules. --}}
    <form method="POST" action="{{ route('income_tax.save', ['ay' => $ay]) }}" id="edit" class="card mt-3 d-print-none">
        @csrf
        <div class="card-header d-flex justify-content-between align-items-center">
            <span><i class="bi bi-pencil-square"></i> Figures for AY {{ $ay }}</span>
            <button class="btn btn-primary btn-sm">Save year</button>
        </div>
        <div class="card-body">
            @php
                $field = function ($name, $label, $value, $type = 'number') {
                    $id = 'f_' . preg_replace('/\W+/', '_', $name);
                    $step = $type === 'number' ? ' step="any" min="0"' : '';
                    return '<div class="col-6 col-md-3"><label class="form-label small mb-0" for="' . $id . '">' . e($label) . '</label>'
                        . '<input class="form-control form-control-sm" type="' . $type . '"' . $step . ' id="' . $id . '" name="' . e($name) . '" value="' . e(old(str_replace(['[', ']'], ['.', ''], $name), $value)) . '"></div>';
                };
            @endphp
            <h3 class="h6">Taxpayer <small class="text-muted">(kept in your database only)</small></h3>
            <div class="row g-2 mb-3">
                @foreach (['name' => 'Name', 'tin' => 'TIN', 'circle' => 'Taxes circle', 'zone' => 'Taxes zone', 'employer' => 'Employer', 'designation' => 'Designation'] as $k => $l)
                    {!! $field("taxpayer[$k]", $l, $tp[$k] ?? '', 'text') !!}
                @endforeach
                <div class="col-6 col-md-3"><label class="form-label small mb-0" for="f_category">Tax-free limit category</label>
                    <select class="form-select form-select-sm" id="f_category" name="category">
                        @foreach ($categories as $k => $l)<option value="{{ $k }}" @selected($data['category'] === $k)>{{ $l }}</option>@endforeach
                    </select></div>
            </div>

            <h3 class="h6">Salary for the year (yearly amounts from the certificate)</h3>
            <div class="row g-2 mb-3">
                @foreach ($cfg['salary_lines'] as $k => $l){!! $field("salary[$k]", $l, $data['salary'][$k] ?? '') !!}@endforeach
                {!! $field('tax_deducted', 'Tax deducted at source', $data['tax_deducted'] ?? '') !!}
                {!! $field('advance_tax', 'Advance tax paid', $data['advance_tax'] ?? '') !!}
            </div>

            <h3 class="h6">Other income, gifts and outflow</h3>
            <div class="row g-2 mb-3">
                @foreach (array_slice(\App\Services\IncomeTax\Calculator::HEADS, 1, null, true) as $k => $l){!! $field("other_income[$k]", $l, $data['other_income'][$k] ?? '') !!}@endforeach
                {!! $field('exempt_other', 'Other tax-exempt income', $data['exempt_other'] ?? '') !!}
                {!! $field('gifts', 'Gifts received', $data['gifts'] ?? '') !!}
                {!! $field('gift_note', 'Gift from (relation)', $data['gift_note'] ?? '', 'text') !!}
                {!! $field('other_outflow', 'Other outflow (loss, gift given)', $data['other_outflow'] ?? '') !!}
            </div>

            <h3 class="h6">Investments for the rebate (Schedule 5)</h3>
            <div class="row g-2 mb-3">
                @foreach (array_pad($data['investments'], count($data['investments']) + 3, []) as $i => $inv)
                    <div class="col-md-4 d-flex gap-1">
                        <input class="form-control form-control-sm" name="investments[{{ $i }}][name]" value="{{ $inv['name'] ?? '' }}" placeholder="e.g. Bank DPS" aria-label="Investment {{ $i + 1 }} name">
                        <select class="form-select form-select-sm w-auto" name="investments[{{ $i }}][kind]" aria-label="Investment {{ $i + 1 }} kind">
                            <option value="dps" @selected(($inv['kind'] ?? 'dps') === 'dps')>DPS</option><option value="other" @selected(($inv['kind'] ?? '') === 'other')>Other</option>
                        </select>
                        <input class="form-control form-control-sm" type="number" step="any" min="0" name="investments[{{ $i }}][amount]" value="{{ $inv['amount'] ?? '' }}" placeholder="Amount" aria-label="Investment {{ $i + 1 }} amount">
                    </div>
                @endforeach
            </div>

            <h3 class="h6">Lifestyle (IT-10BB) @unless ($saved)<small class="text-muted">— filled from your records</small>@endunless</h3>
            <div class="row g-2 mb-3">
                @foreach ($cfg['lifestyle_lines'] as $k => $l)
                    @continue($k === 8)
                    {!! $field("lifestyle[$k]", $l, $data['lifestyle'][$k] ?? '') !!}
                @endforeach
            </div>

            <h3 class="h6">Assets and liabilities on {{ $iyTo->format('j M Y') }} (IT-10B) @unless ($saved)<small class="text-muted">— filled from your account balances</small>@endunless</h3>
            <div class="row g-2 mb-3">
                @foreach ($assetLabels as $k => $l){!! $field("assets[$k]", $l, $data['assets'][$k] ?? '') !!}@endforeach
                {!! $field('liabilities', 'Liabilities', $data['liabilities'] ?? '') !!}
                <div class="col-6 col-md-3"><label class="form-label small mb-0" for="f_prev">Net wealth at the start of the year</label>
                    <input class="form-control form-control-sm" type="number" step="any" id="f_prev" name="previous_net_wealth" value="{{ old('previous_net_wealth', $data['previous_net_wealth']) }}"></div>
            </div>

            <details>
                <summary class="h6">Settings: tax rules for AY {{ $ay }} (check against NBR)</summary>
                <div class="row g-2 mt-1">
                    {!! $field('rules[threshold]', 'Tax-free limit (general)', $rules['threshold']) !!}
                    {!! $field('rules[threshold_women_65plus]', 'Limit: women / 65+', $rules['threshold_women_65plus'] ?? '') !!}
                    {!! $field('rules[threshold_disabled_third_gender]', 'Limit: disabled / third gender', $rules['threshold_disabled_third_gender'] ?? '') !!}
                    {!! $field('rules[threshold_freedom_fighter]', 'Limit: freedom fighter', $rules['threshold_freedom_fighter'] ?? '') !!}
                    <div class="col-md-6"><label class="form-label small mb-0" for="f_slabs">Slabs above the limit (size:rate%, last one rest:rate)</label>
                        <input class="form-control form-control-sm" id="f_slabs" name="rules[slabs]" value="{{ old('rules.slabs', \App\Http\Controllers\IncomeTaxController::slabText($rules['slabs'])) }}"></div>
                    {!! $field('rules[salary_exempt_pct]', 'Salary exempt %', round($rules['salary_exempt_fraction'] * 100, 4)) !!}
                    {!! $field('rules[salary_exempt_cap]', 'Salary exemption cap', $rules['salary_exempt_cap']) !!}
                    {!! $field('rules[rebate_income_pct]', 'Rebate: % of income', $rules['rebate_income_pct']) !!}
                    {!! $field('rules[rebate_investment_pct]', 'Rebate: % of investment', $rules['rebate_investment_pct']) !!}
                    {!! $field('rules[rebate_cap]', 'Rebate cap', $rules['rebate_cap']) !!}
                    {!! $field('rules[dps_cap]', 'DPS allowable cap', $rules['dps_cap']) !!}
                    {!! $field('rules[minimum_tax]', 'Minimum tax', $rules['minimum_tax']) !!}
                    <div class="col-6 col-md-3 d-flex align-items-end">
                        <div class="form-check"><input type="hidden" name="rules[verified]" value="0">
                            <input class="form-check-input" type="checkbox" id="f_verified" name="rules[verified]" value="1" @checked($rules['verified'] ?? false)>
                            <label class="form-check-label small" for="f_verified">I checked these with NBR</label></div>
                    </div>
                </div>
            </details>
        </div>
        <div class="card-footer text-end"><button class="btn btn-primary btn-sm">Save year</button></div>
    </form>
</x-backend.layouts.master>
