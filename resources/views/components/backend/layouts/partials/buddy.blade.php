{{-- Planner Buddy: chat button and panel (Admin). Behaviour: public/js/planner-buddy.js --}}
@can('Admin')
    <button type="button" class="btn btn-primary rounded-circle shadow no-print" id="buddyOpen" data-bs-toggle="offcanvas" data-bs-target="#buddyPanel" aria-controls="buddyPanel" aria-label="Ask Planner Buddy" title="Ask Planner Buddy">
        <i class="bi bi-robot fs-5"></i>
    </button>
    <div class="offcanvas offcanvas-end no-print" tabindex="-1" id="buddyPanel" aria-labelledby="buddyTitle" style="width: min(420px, 100vw)"
        data-url="{{ route('buddy.index') }}" data-ask="{{ route('buddy.ask') }}" data-clear="{{ route('buddy.clear') }}" data-rate="{{ url('/buddy/messages') }}">
        <div class="offcanvas-header border-bottom py-2">
            <div class="offcanvas-title fw-semibold" id="buddyTitle"><i class="bi bi-robot"></i> Planner Buddy</div>
            <button type="button" class="btn btn-sm btn-link text-muted ms-auto" id="buddyClear">Clear chat</button>
            <button type="button" class="btn-close" data-bs-dismiss="offcanvas" aria-label="Close"></button>
        </div>
        <div class="offcanvas-body p-3" id="buddyLog" role="log" aria-live="polite"></div>
        <form class="border-top p-2" id="buddyForm">
            <div class="d-flex flex-wrap gap-1 mb-2" id="buddyChips"></div>
            <div class="input-group">
                <input type="text" class="form-control" id="buddyInput" maxlength="500" required autocomplete="off" aria-label="Your question" placeholder="Ask in English or বাংলা…">
                <button class="btn btn-primary" aria-label="Send"><i class="bi bi-send"></i></button>
            </div>
            <div class="form-check mt-1">
                <input class="form-check-input" type="checkbox" id="buddyPrivate">
                <label class="form-check-label small text-muted" for="buddyPrivate">Private: answer on this server only. Otherwise your question, remembered facts, totals and code go to Google Gemini (free); entry and client names from your records do not.</label>
            </div>
        </form>
    </div>
    <style>
        #buddyOpen { position: fixed; right: 1rem; bottom: 1rem; width: 52px; height: 52px; z-index: 1025; }
        @media (max-width: 991.98px) { #buddyOpen { bottom: calc(5.5rem + env(safe-area-inset-bottom)); } }
        #buddyLog .buddy-text { white-space: pre-line; overflow-wrap: anywhere; }
    </style>
    <script src="{{ asset('js/planner-buddy.js') }}?v={{ @filemtime(public_path('js/planner-buddy.js')) }}" defer></script>
@endcan
