<x-backend.layouts.master>
    <x-slot name="pageTitle">Upload Stock Documents</x-slot>

    <x-backend.layouts.elements.message :message="session('message')" />
    <x-backend.layouts.elements.errors />

    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
            <h2 class="h4 mb-0">Upload stock documents</h2>
            <div class="text-muted small">Trade confirmations and portfolio statements. Nothing is saved until you review it.</div>
        </div>
        <a href="{{ route('stocks.index') }}" class="btn btn-outline-dark btn-sm"><i class="bi bi-arrow-left"></i> Portfolio</a>
    </div>

    <form method="POST" action="{{ route('stocks.upload.read') }}" enctype="multipart/form-data" class="card mb-3"
        onsubmit="var b = this.querySelector('button'); b.disabled = true; b.textContent = 'Reading… up to a minute per file';">
        @csrf
        <div class="card-body">
            <label class="form-label" for="up_files">PDF or photo, up to 6 files of 5 MB</label>
            <div class="d-flex flex-wrap gap-2">
                <input type="file" id="up_files" name="files[]" multiple required accept=".pdf,.jpg,.jpeg,.png" class="form-control" style="max-width: 32rem">
                <button type="submit" class="btn btn-primary"><i class="bi bi-file-earmark-arrow-up"></i> Read with AI</button>
            </div>
            <div class="form-text">The whole file, including your name and BO ID, is sent to Google Gemini to be read. This app does not keep the file.</div>
        </div>
    </form>

    @if ($docs)
        <p class="small text-muted mb-2">Read: {{ collect($docs)->map(fn($d) => $d['file'] . ' (' . ($d['type'] === 'portfolio' ? 'portfolio, printed ' . $d['printed_at'] : 'trades of ' . $d['from'] . ($d['to'] !== $d['from'] ? ' to ' . $d['to'] : '')) . ')')->implode(', ') }}</p>
        @foreach ($plan['notes'] as $note)<div class="alert alert-info py-2">{{ $note }}</div>@endforeach

        <form method="POST" action="{{ route('stocks.upload.save') }}" onsubmit="this.querySelector('button').disabled = true;">
            @csrf
            @foreach ($plan['items'] as $key => $item)
                <div class="card mb-2">
                    <div class="card-body py-2">
                        @if ($item['done'])
                            <span class="badge text-bg-success">Already saved</span> <span class="fw-semibold">{{ $item['title'] }}</span>
                            <div class="small text-muted">{{ $item['detail'] }}</div>
                        @else
                            <div class="form-check">
                                <input type="checkbox" class="form-check-input" id="it_{{ $key }}" name="items[{{ $key }}][save]" value="1"
                                    {{ (old('items') ? old("items.$key.save") : $item['checked']) ? 'checked' : '' }}>
                                <label class="form-check-label fw-semibold" for="it_{{ $key }}">{{ $item['title'] }}</label>
                            </div>
                            <div class="small text-muted">{{ $item['detail'] }}</div>
                            @if ($item['warning'])<div class="small text-warning-emphasis fw-semibold"><i class="bi bi-question-circle"></i> {{ $item['warning'] }}</div>@endif
                            @if ($item['fields'])
                                <div class="row g-2 mt-1">
                                    @foreach ($item['fields'] as $f)
                                        @php
                                            $value = old("items.$key.{$f['name']}", $f['value']);
                                            $id = "f_{$key}_{$f['name']}";
                                        @endphp
                                        <div class="col-6 col-md-3">
                                            <label class="form-label small mb-0" for="{{ $id }}">{{ $f['label'] }}</label>
                                            @if ($f['type'] === 'select')
                                                <select id="{{ $id }}" name="items[{{ $key }}][{{ $f['name'] }}]" class="form-select form-select-sm">
                                                    @if (!array_key_exists('', $f['options']))<option value="">Choose…</option>@endif
                                                    @foreach ($f['options'] as $k => $label)<option value="{{ $k }}" {{ (string) $value === (string) $k ? 'selected' : '' }}>{{ $label }}</option>@endforeach
                                                </select>
                                            @else
                                                <input type="{{ $f['type'] }}" id="{{ $id }}" name="items[{{ $key }}][{{ $f['name'] }}]" value="{{ $value }}" class="form-control form-control-sm"
                                                    @if ($f['type'] === 'number') step="any" @endif @isset($f['min']) min="{{ $f['min'] }}" @endisset @isset($f['max']) max="{{ $f['max'] }}" @endisset>
                                            @endif
                                        </div>
                                    @endforeach
                                </div>
                            @endif
                        @endif
                    </div>
                </div>
            @endforeach
            @if (collect($plan['items'])->where('done', false)->isNotEmpty())
                <button type="submit" class="btn btn-success mb-3"><i class="bi bi-check-lg"></i> Save ticked items</button>
            @else
                <div class="alert alert-success py-2">Everything in these documents is already in the app.</div>
            @endif
        </form>

        @if ($plan['checks'])
            <div class="card">
                <div class="card-header">Check against the statement <span class="small text-muted">(including the new trades ticked by default)</span></div>
                <div class="table-responsive">
                    <table class="table table-sm mb-0">
                        <thead class="table-light"><tr><th>Figure</th><th class="text-end">Statement</th><th class="text-end">App</th><th></th></tr></thead>
                        <tbody>
                            @foreach ($plan['checks'] as $c)
                                <tr><td>{{ $c['label'] }}</td><td class="text-end">{{ number_format($c['statement'], 2) }}</td><td class="text-end">{{ number_format($c['app'], 2) }}</td>
                                    <td><span class="badge {{ $c['ok'] ? 'text-bg-success' : 'text-bg-danger' }}">{{ $c['ok'] ? 'Match' : 'Different' }}</span></td></tr>
                            @endforeach
                        </tbody>
                    </table>
                </div>
            </div>
        @endif
    @endif
</x-backend.layouts.master>
