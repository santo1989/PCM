<?php

namespace App\Http\Controllers;

use App\Support\Period;
use Illuminate\Http\Request;

class PeriodModeController extends Controller
{
    /** Switch the app-wide month definition (official 26th-25th or calendar). */
    public function __invoke(Request $request)
    {
        $data = $request->validate(['mode' => 'required|in:' . Period::OFFICIAL . ',' . Period::CALENDAR]);
        Period::setMode($data['mode']);

        // Drop explicit date ranges from the page we came from so it reopens on the new month.
        $back = url()->previous();
        $path = parse_url($back, PHP_URL_PATH) ?: '/';
        parse_str(parse_url($back, PHP_URL_QUERY) ?? '', $q);
        unset($q['start_date'], $q['end_date']);
        return redirect(url($path) . ($q ? '?' . http_build_query($q) : ''))
            ->with('message', 'Month calculation: ' . ($data['mode'] === Period::OFFICIAL ? 'Official (26th – 25th)' : 'Regular (calendar month)'));
    }
}
