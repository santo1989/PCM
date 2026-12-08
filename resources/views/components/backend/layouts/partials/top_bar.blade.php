@php
    $hour = now('Asia/Dhaka')->hour;
    $greeting = $hour >= 5 && $hour < 12 ? 'Good morning' : ($hour >= 12 && $hour < 18 ? 'Good afternoon' : 'Good evening');
    $user = auth()->user();
    $budgetAlerts = \App\Services\BudgetService::alerts();
    $bills = \App\Services\VentureBilling::reminders();
    $billCount = $bills['send']->count() + $bills['unpaid']->count();
@endphp
<header class="app-topbar no-print">
    {{-- Phones/tablets: open the sidebar drawer. Desktop: collapse/expand the rail. --}}
    <button class="app-icon-btn d-lg-none" type="button" data-bs-toggle="offcanvas" data-bs-target="#appSidebar"
        aria-controls="appSidebar" aria-label="Open menu">
        <i class="bi bi-list"></i>
    </button>
    <button class="app-icon-btn d-none d-lg-inline-grid" type="button" id="sidebarCollapseBtn" aria-label="Toggle sidebar">
        <i class="bi bi-layout-sidebar"></i>
    </button>

    <a class="app-brand" href="{{ route('home') }}">
        <span class="app-brand-mark"><i class="bi bi-wallet2"></i></span>
        <span class="d-none d-sm-inline">Personal Cost</span>
    </a>

    <span class="d-none d-xl-inline small text-muted ms-2">{{ $greeting }}, {{ $user->name ?? '' }}</span>

    <div class="ms-auto d-flex align-items-center gap-1">
        <button type="button" class="app-search-trigger d-none d-md-flex me-2" data-bs-toggle="modal"
            data-bs-target="#searchPalette">
            <i class="bi bi-search"></i> Search or jump to…
            <kbd>Ctrl K</kbd>
        </button>
        <button type="button" class="app-icon-btn d-md-none" data-bs-toggle="modal" data-bs-target="#searchPalette"
            aria-label="Search">
            <i class="bi bi-search"></i>
        </button>

        @can('Admin')
            <div class="dropdown d-none d-lg-block">
                <button class="btn btn-primary btn-sm px-3 me-1" type="button" data-bs-toggle="dropdown" aria-expanded="false">
                    <i class="bi bi-plus-lg"></i> New
                </button>
                <ul class="dropdown-menu dropdown-menu-end">
                    @foreach (config('navigation.quick_add') as $item)
                        <li>
                            <a class="dropdown-item py-2" href="{{ route($item['route'], $item['params'] ?? []) }}">
                                <i class="bi {{ $item['icon'] }} me-2"></i>{{ $item['label'] }}
                            </a>
                        </li>
                    @endforeach
                </ul>
            </div>
        @endcan

        {{-- App-wide month definition: every report, filter and modal follows it, for every user --}}
        @can('Admin')
        @php $periodOfficial = \App\Support\Period::isOfficial(); @endphp
        <div class="dropdown">
            <button class="btn btn-sm {{ $periodOfficial ? 'btn-warning' : 'btn-outline-secondary' }} me-1" type="button"
                data-bs-toggle="dropdown" aria-expanded="false" title="Month calculation method">
                <i class="bi bi-calendar-range"></i>
                <span class="d-none d-md-inline">{{ $periodOfficial ? 'Official 26–25' : 'Regular month' }}</span>
            </button>
            <form method="POST" action="{{ route('period-mode.update') }}" class="dropdown-menu dropdown-menu-end p-1">
                @csrf
                <div class="px-2 py-1 small text-muted">Month calculation</div>
                <button type="submit" name="mode" value="official" class="dropdown-item {{ $periodOfficial ? 'active' : '' }}">
                    <i class="bi bi-briefcase me-2"></i>Official date
                    <div class="small {{ $periodOfficial ? '' : 'text-muted' }}">26th to 25th (26 Oct – 25 Nov = Nov)</div>
                </button>
                <button type="submit" name="mode" value="calendar" class="dropdown-item {{ $periodOfficial ? '' : 'active' }}">
                    <i class="bi bi-calendar3 me-2"></i>Regular date
                    <div class="small {{ $periodOfficial ? 'text-muted' : '' }}">1st to end of month</div>
                </button>
            </form>
        </div>
        @endcan

        <button type="button" class="app-icon-btn" id="themeToggle" aria-label="Toggle dark mode" title="Toggle dark mode">
            <i class="bi bi-moon-stars"></i>
        </button>

        {{-- Budget alerts: categories at/over their monthly budget this month (live-refreshed) --}}
        <div class="dropdown" id="live-budget-bell" data-live-region>
            <button class="app-icon-btn" type="button" data-bs-toggle="dropdown" aria-expanded="false"
                aria-label="Budget alerts">
                <i class="bi bi-bell"></i>
                @if ($budgetAlerts->isNotEmpty() || $billCount)
                    <span class="badge rounded-pill bg-danger">{{ $budgetAlerts->count() + $billCount }}</span>
                @endif
            </button>
            <div class="dropdown-menu dropdown-menu-end p-0" style="width: min(340px, 92vw); max-height: 75vh; overflow-y: auto;">
                @if ($billCount)
                    <div class="px-3 py-2 border-bottom fw-semibold small">Bills &amp; invoices</div>
                    @foreach ($bills['send'] as $s)
                        <a href="{{ route('ventures.invoices.create', ['schedule' => $s->id]) }}" class="dropdown-item py-2 text-wrap">
                            <div class="d-flex justify-content-between small gap-2">
                                <span class="fw-semibold">Send bill · {{ $s->client }}</span>
                                <span class="{{ $s->next_due->isPast() ? 'text-danger' : 'text-warning' }} text-nowrap">{{ $s->next_due->format('d M') }}</span>
                            </div>
                            <div class="text-muted small">{{ $s->title }} · Tk {{ number_format(\App\Services\VentureBilling::itemsTotal($s->items), 0) }}</div>
                        </a>
                    @endforeach
                    @foreach ($bills['unpaid'] as $i)
                        <a href="{{ route('ventures.invoices.show', $i['model']) }}" class="dropdown-item py-2 text-wrap">
                            <div class="d-flex justify-content-between small gap-2">
                                <span class="fw-semibold">Due from {{ $i['model']->client }}</span>
                                <span class="{{ $i['status'] === 'Overdue' ? 'text-danger' : 'text-warning' }} text-nowrap">Tk {{ number_format($i['due'], 0) }}</span>
                            </div>
                            <div class="text-muted small">{{ $i['model']->type }} {{ $i['model']->number }} · {{ $i['status'] }}{{ $i['model']->due_date ? ' · due ' . $i['model']->due_date->format('d M Y') : '' }}</div>
                        </a>
                    @endforeach
                @endif
                <div class="px-3 py-2 border-bottom fw-semibold small">Budget alerts · {{ now()->format('F') }}</div>
                @forelse ($budgetAlerts as $row)
                    <a href="{{ route('categories.index') }}" class="dropdown-item py-2 text-wrap">
                        <div class="d-flex justify-content-between small">
                            <span class="fw-semibold">{{ $row['name'] }}</span>
                            <span class="{{ $row['percent'] >= 100 ? 'text-danger' : 'text-warning' }}">{{ $row['percent'] }}%</span>
                        </div>
                        <div class="text-muted small">
                            {{ number_format($row['spent'], 2) }} of {{ number_format($row['budget'], 2) }}
                        </div>
                    </a>
                @empty
                    <div class="px-3 py-3 small text-muted">
                        No categories near their budget.
                        <a href="{{ route('categories.index') }}">Set budgets</a>
                    </div>
                @endforelse
            </div>
        </div>

        <div class="dropdown">
            <button class="app-icon-btn p-0 ms-1" type="button" data-bs-toggle="dropdown" aria-expanded="false"
                aria-label="Account menu">
                <img src="{{ asset('images/users/' . (optional($user)->picture ?: 'avatar.png')) }}" class="app-avatar"
                    alt="">
            </button>
            <ul class="dropdown-menu dropdown-menu-end">
                <li class="px-3 py-2">
                    <div class="fw-semibold">{{ $user->name ?? '' }}</div>
                    <div class="small text-muted">{{ $user->role->name ?? 'User' }}</div>
                </li>
                <li><hr class="dropdown-divider"></li>
                <li>
                    <a class="dropdown-item" href="{{ route('users.show', ['user' => $user->id]) }}">
                        <i class="bi bi-person me-2"></i>Profile
                    </a>
                </li>
                <li>
                    <button type="button" class="dropdown-item" id="backupNowBtn">
                        <i class="bi bi-cloud-arrow-down me-2"></i>Backup now
                    </button>
                </li>
                @can('Admin')
                <li>
                    <button type="button" class="dropdown-item" id="syncNowBtn">
                        <i class="bi bi-arrow-repeat me-2"></i>Sync now
                    </button>
                </li>
                @endcan
                <li>
                    <button type="button" class="dropdown-item d-none" id="installAppBtn">
                        <i class="bi bi-phone me-2"></i>Install app
                    </button>
                </li>
                <li><hr class="dropdown-divider"></li>
                <li>
                    <form method="POST" action="{{ route('logout') }}">
                        @csrf
                        <button type="submit" class="dropdown-item text-danger">
                            <i class="bi bi-box-arrow-right me-2"></i>Logout
                        </button>
                    </form>
                </li>
            </ul>
        </div>
    </div>
</header>
