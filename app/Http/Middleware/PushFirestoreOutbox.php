<?php

namespace App\Http\Middleware;

use App\Services\Firestore\Sync;
use Closure;
use Illuminate\Http\Request;

/** After the response is sent, push what this request changed to Firestore. Never affects the response. */
class PushFirestoreOutbox
{
    public function handle(Request $request, Closure $next)
    {
        return $next($request);
    }

    public function terminate(Request $request, $response): void
    {
        if (Sync::$dirty && !$request->routeIs('firestore.sync')) {
            Sync::pushQuietly();
        }
    }
}
