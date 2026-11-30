<x-backend.layouts.master>
    <x-slot name="pageTitle">
        Category List
    </x-slot>

    <x-slot name='breadCrumb'>
        <x-backend.layouts.elements.breadcrumb>
            <x-slot name="pageHeader"> Category </x-slot>

            <li class="breadcrumb-item"><a href="{{ route('home') }}">Dashboard</a></li>
            <li class="breadcrumb-item"><a href="{{ route('categories.index') }}">Category</a></li>
        </x-backend.layouts.elements.breadcrumb>
    </x-slot>

    <section class="content">
        <div class="container-fluid">
            @if (is_null($categories) || empty($categories))
                <div class="row">
                    <div class="col-md-12 col-lg-12 col-sm-12">
                        <h1 class="text-danger"> <strong>Currently No Information Available!</strong> </h1>
                    </div>
                </div>
            @else
                <x-backend.layouts.elements.message :message="session('message')" />
                <x-backend.layouts.elements.errors />

                <div class="gradient-header mb-4 d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <div>
                        <h4 class="mb-1 text-white">Categories</h4>
                        <div class="small">Income, expense and 50/30/20 rule categories used across every entry.</div>
                    </div>
                    <a href="{{ route('categories.create') }}" class="btn btn-light">
                        <i class="bi bi-plus-circle"></i> Create Category
                    </a>
                </div>

                <div class="small text-muted mb-2">
                    Budgets shown here are this month's. Month-specific budgets are managed on the
                    <a href="{{ route('budgets.index', ['month' => \App\Support\Period::monthOf(now())->format('Y-m')]) }}">Budgets page</a>.
                </div>

                <x-backend.insights-panel :insights="\App\Services\InsightEngine::dashboardSummary()" />

                <div class="card mb-3 no-print">
                    <div class="card-body">
                        <form method="GET" action="{{ route('categories.index') }}" data-live-filter class="row g-2 align-items-end">
                            <div class="col-md-4">
                                <label class="form-label small mb-1">Search</label>
                                <input type="search" name="search" class="form-control" value="{{ request('search') }}" placeholder="Name, type or rule..." autocomplete="off">
                            </div>
                            <div class="col-md-3">
                                <label class="form-label small mb-1">Types</label>
                                <select name="types[]" class="form-select select2" multiple data-placeholder="All Types">
                                    @foreach (['INCOME', 'EXPENSE', 'LOAN', 'RETURN'] as $t)
                                        <option value="{{ $t }}" {{ in_array($t, array_map('strtoupper', (array) request('types', []))) ? 'selected' : '' }}>{{ $t }}</option>
                                    @endforeach
                                </select>
                            </div>
                            <div class="col-md-2"><x-backend.per-page :default="25" /></div>
                            <div class="col-md-3">
                                <a href="{{ route('categories.index') }}" class="btn btn-outline-danger"><i class="bi bi-x-circle"></i> Reset</a>
                            </div>
                        </form>
                    </div>
                </div>

                <div class="row">
                    <div class="col-12" id="live-categories" data-live-region>
                        <div class="card">
                            <div class="card-body">
                                <div class="table-responsive">
                                    @php
                                        // Client-side-only icon lookup keyed on the category's existing "types"
                                        // value — categories has no icon column, so nothing is persisted here.
                                        $categoryTypeIcon = [
                                            'INCOME' => 'bi-cash-coin text-success',
                                            'EXPENSE' => 'bi-cart-fill text-danger',
                                            'LOAN' => 'bi-arrow-left-right text-warning',
                                            'RETURN' => 'bi-arrow-left-right text-info',
                                        ];
                                        $budgets = \App\Services\BudgetService::currentMonth()->keyBy('id');
                                    @endphp
                                    <table class="table table-bordered table-hover table-responsive-cards">
                                        <thead>
                                            <tr>
                                                <th>Sl#</th>
                                                <th>Name</th>
                                                <th>Types</th>
                                                <th>Rules</th>
                                                <th>Budget ({{ now()->format('M') }})</th>
                                                <th>Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            @php $sl = ($categories->currentPage() - 1) * $categories->perPage(); @endphp
                                            @foreach ($categories as $category)
                                                <tr>
                                                    <td data-label="Sl#">{{ ++$sl }}</td>
                                                    <td data-label="Name">
                                                        <i class="bi {{ $categoryTypeIcon[$category->types] ?? 'bi-tag-fill text-secondary' }} me-1"></i>
                                                        {{ $category->name }}
                                                    </td>
                                                    <td data-label="Types">{{ $category->types }}</td>
                                                    <td data-label="Rules">{{ $category->rules }}</td>
                                                    <td data-label="Budget" style="min-width: 150px;">
                                                        @if ($b = $budgets[$category->id] ?? null)
                                                            <div class="small text-nowrap">
                                                                {{ number_format($b['spent'], 0) }} / {{ number_format($b['budget'], 0) }}
                                                                <span class="{{ $b['percent'] >= 100 ? 'text-danger' : ($b['percent'] >= \App\Services\BudgetService::WARN_AT ? 'text-warning' : 'text-muted') }}">({{ $b['percent'] }}%)</span>
                                                            </div>
                                                            <div class="progress mt-1" style="height: 5px;">
                                                                <div class="progress-bar {{ $b['percent'] >= 100 ? 'bg-danger' : ($b['percent'] >= \App\Services\BudgetService::WARN_AT ? 'bg-warning' : 'bg-success') }}" style="width: {{ min($b['percent'], 100) }}%"></div>
                                                            </div>
                                                        @else
                                                            <span class="text-muted small">—</span>
                                                        @endif
                                                    </td>
                                                    <td data-label="Actions">
                                                        <x-backend.form.anchor
                                                            :href="route('categories.edit', ['category' => $category->id])"
                                                            type="edit" />

                                                        <x-backend.form.anchor
                                                            :href="route('categories.show', ['category' => $category->id])"
                                                            type="show" />

                                                        <button type="button"
                                                            onclick="confirmDelete('{{ route('categories.destroy', ['category' => $category->id]) }}')"
                                                            class="btn btn-outline-danger my-1 mx-1 inline btn-sm">
                                                            <i class="bi bi-trash"></i> Delete
                                                        </button>
                                                    </td>
                                                </tr>
                                            @endforeach
                                        </tbody>
                                    </table>
                                </div>
                                <x-backend.pager :paginator="$categories" />
                            </div>
                        </div>
                    </div>
                </div>
        </div>
    </section>
    @endif

    <script>
        function confirmDelete(url) {
            Swal.fire({
                title: 'Are you sure?',
                text: 'This action cannot be undone.',
                icon: 'warning',
                showCancelButton: true,
                confirmButtonColor: '#dc3545',
                cancelButtonColor: '#6c757d',
                confirmButtonText: 'Yes, delete it!'
            }).then((result) => {
                if (result.isConfirmed) {
                    let form = document.createElement('form');
                    form.method = 'POST';
                    form.action = url;
                    form.innerHTML = `@csrf @method('delete')`;
                    document.body.appendChild(form);
                    form.submit();
                }
            });
        }
    </script>

</x-backend.layouts.master>
