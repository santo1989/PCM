<?php

namespace App\Http\Controllers;

use App\Services\Buddy\Buddy;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** Planner Buddy chat panel (JSON). */
class BuddyController extends Controller
{
    public function index(Request $request)
    {
        return response()->json(Buddy::opening($request->user()->id));
    }

    public function ask(Request $request)
    {
        $data = $request->validate(['question' => 'required|string|max:500', 'private' => 'nullable|boolean']);

        return response()->json(Buddy::ask($request->user()->id, $data['question'], (bool) ($data['private'] ?? false)));
    }

    public function rate(Request $request, int $message)
    {
        $data = $request->validate(['rating' => 'required|in:1,-1']);
        abort_unless(Buddy::rate($request->user()->id, $message, (int) $data['rating']), 404);

        return response()->json(['ok' => true]);
    }

    /** Empty the conversation with its ratings; remembered facts and words stay. */
    public function clear(Request $request)
    {
        DB::table('buddy_messages')->where('user_id', $request->user()->id)->delete();

        return response()->json(['ok' => true]);
    }
}
