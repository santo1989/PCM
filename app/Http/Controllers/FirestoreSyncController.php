<?php

namespace App\Http\Controllers;

use App\Services\Firestore\Sync;
use Illuminate\Http\Request;

class FirestoreSyncController extends Controller
{
    /** Pull, then push. `?now=1` (the Sync now button) skips the 10 s throttle the heartbeat has. */
    public function __invoke(Request $request)
    {
        @set_time_limit(120);
        $r = Sync::cycle($request->boolean('now'));
        $r['last_note'] = Sync::state('last_note_at');

        return response()->json($r);
    }
}
