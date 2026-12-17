<?php

namespace App\Http\Controllers;

use App\Models\IncomeTaxYear;
use App\Services\IncomeTax\Calculator;
use App\Services\IncomeTax\Ledger;
use App\Services\IncomeTax\Review;
use Illuminate\Http\Request;

/** Income tax return workbook, one assessment year at a time (?ay=2026-2027). */
class IncomeTaxController extends Controller
{
    private const ASSETS = ['bank' => 'Cash at bank', 'cash' => 'Cash in hand / mobile wallet', 'dps' => 'DPS / FDR / savings certificates',
        'shares' => 'Shares and securities', 'loan_given' => 'Loans given to others', 'gold' => 'Gold and jewellery', 'furniture' => 'Furniture',
        'electronics' => 'Electronic equipment', 'land_building' => 'Land / building / flat', 'vehicle' => 'Motor vehicle', 'other' => 'Other assets'];

    /** The income year that ended most recently decides the default: before July, the one before. */
    private static function defaultYear(): string
    {
        $y = now()->month >= 7 ? now()->year : now()->year - 1;

        return $y . '-' . ($y + 1);
    }

    private function year(Request $request): string
    {
        $ay = $request->validate(['ay' => ['nullable', 'regex:/^(\d{4})-(\d{4})$/']])['ay'] ?? self::defaultYear();
        abort_unless((int) substr($ay, 5) === (int) substr($ay, 0, 4) + 1, 422, 'Assessment year must be like 2026-2027.');

        return $ay;
    }

    private static function defaultRules(string $ay): array
    {
        $all = config('income_tax.rules');
        ksort($all);
        $pick = end($all);
        foreach ($all as $k => $r) if ($k <= $ay) $pick = $r; // the newest set not after this year

        return $pick;
    }

    private function row(string $ay): IncomeTaxYear
    {
        return IncomeTaxYear::firstOrNew(['user_id' => auth()->id(), 'assessment_year' => $ay], ['rules' => self::defaultRules($ay), 'data' => []]);
    }

    /** Last year's closing net wealth, if that year is saved. */
    private function previousNetWealth(string $ay): ?float
    {
        $y = (int) substr($ay, 0, 4) - 1;
        $prev = IncomeTaxYear::where('user_id', auth()->id())->where('assessment_year', $y . '-' . ($y + 1))->first();
        if (!$prev) return null;
        $d = $prev->data;

        return array_sum(array_map('floatval', $d['assets'] ?? [])) - (float) ($d['liabilities'] ?? 0);
    }

    public function index(Request $request)
    {
        $ay = $this->year($request);
        $row = $this->row($ay);
        $ledger = Ledger::facts($ay);
        $prev = $this->previousNetWealth($ay);

        // Lines not saved yet come from the app's records, so a fresh year already shows a near-complete return.
        $data = $row->data + ['salary' => [], 'other_income' => [], 'investments' => [], 'category' => 'threshold'];
        $data['lifestyle'] = $data['lifestyle'] ?? array_diff_key($ledger['lifestyle'], [8 => 0]);
        $data['assets'] = $data['assets'] ?? array_intersect_key($ledger['wealth'], self::ASSETS) + array_fill_keys(array_keys(self::ASSETS), 0);
        $data['liabilities'] = $data['liabilities'] ?? $ledger['wealth']['liabilities'];
        $data['previous_net_wealth'] = $data['previous_net_wealth'] ?? $prev ?? 0;

        $c = Calculator::compute($data, $row->rules);
        $review = Review::run($c, $data, $row->rules, $ledger, $prev, now()->toDateString());

        $years = IncomeTaxYear::where('user_id', auth()->id())->pluck('assessment_year')->push($ay, self::defaultYear())->unique()->sortDesc()->values();

        return view('backend.income_tax.index', [
            'ay' => $ay, 'saved' => $row->exists, 'years' => $years, 'rules' => $row->rules, 'data' => $data, 'c' => $c,
            'ledger' => $ledger, 'review' => $review, 'assetLabels' => self::ASSETS,
        ]);
    }

    public function save(Request $request)
    {
        $ay = $this->year($request);
        $num = ['nullable', 'numeric', 'min:0', 'max:9999999999'];
        $in = $request->validate([
            'taxpayer' => ['nullable', 'array'], 'taxpayer.*' => ['nullable', 'string', 'max:120'],
            'category' => ['required', 'in:threshold,threshold_women_65plus,threshold_disabled_third_gender,threshold_freedom_fighter'],
            'salary' => ['nullable', 'array'], 'salary.*' => $num,
            'other_income' => ['nullable', 'array'], 'other_income.*' => $num,
            'investments' => ['nullable', 'array', 'max:30'], 'investments.*.name' => ['nullable', 'string', 'max:120'],
            'investments.*.kind' => ['nullable', 'in:dps,other'], 'investments.*.amount' => $num,
            'lifestyle' => ['nullable', 'array'], 'lifestyle.*' => $num,
            'assets' => ['nullable', 'array'], 'assets.*' => $num,
            'exempt_other' => $num, 'gifts' => $num, 'gift_note' => ['nullable', 'string', 'max:200'], 'tax_deducted' => $num, 'advance_tax' => $num,
            'other_outflow' => $num, 'liabilities' => $num, 'previous_net_wealth' => ['nullable', 'numeric'],
            'rules' => ['required', 'array'], 'rules.threshold' => ['required', 'numeric', 'min:0'],
            'rules.threshold_women_65plus' => $num, 'rules.threshold_disabled_third_gender' => $num, 'rules.threshold_freedom_fighter' => $num,
            'rules.slabs' => ['required', 'string', 'max:300'], 'rules.salary_exempt_pct' => ['required', 'numeric', 'min:0', 'max:100'],
            'rules.salary_exempt_cap' => $num, 'rules.rebate_income_pct' => ['required', 'numeric', 'min:0', 'max:100'],
            'rules.rebate_investment_pct' => ['required', 'numeric', 'min:0', 'max:100'], 'rules.rebate_cap' => $num, 'rules.dps_cap' => $num,
            'rules.minimum_tax' => $num, 'rules.verified' => ['nullable', 'boolean'],
        ]);

        $slabs = self::parseSlabs($in['rules']['slabs']);
        if (!$slabs) return back()->withInput()->withErrors(['rules.slabs' => 'Slabs must look like "300000:10, 400000:15, rest:30".']);

        $r = $in['rules'];
        $rules = [
            'threshold' => (float) $r['threshold'], 'threshold_women_65plus' => (float) ($r['threshold_women_65plus'] ?? $r['threshold']),
            'threshold_disabled_third_gender' => (float) ($r['threshold_disabled_third_gender'] ?? $r['threshold']),
            'threshold_freedom_fighter' => (float) ($r['threshold_freedom_fighter'] ?? $r['threshold']),
            'slabs' => $slabs, 'salary_exempt_fraction' => round($r['salary_exempt_pct'] / 100, 6), 'salary_exempt_cap' => (float) ($r['salary_exempt_cap'] ?? 0),
            'rebate_income_pct' => (float) $r['rebate_income_pct'], 'rebate_investment_pct' => (float) $r['rebate_investment_pct'],
            'rebate_cap' => (float) ($r['rebate_cap'] ?? 0), 'dps_cap' => (float) ($r['dps_cap'] ?? 0), 'minimum_tax' => (float) ($r['minimum_tax'] ?? 0),
            'verified' => (bool) ($r['verified'] ?? false),
        ];
        $investments = array_values(array_filter($in['investments'] ?? [], fn($i) => (float) ($i['amount'] ?? 0) > 0));
        $data = array_merge(array_diff_key($in, ['rules' => 1, 'investments' => 1]), ['investments' => $investments]);
        $data['lifestyle'] = array_intersect_key($data['lifestyle'] ?? [], config('income_tax.lifestyle_lines'));
        $data['assets'] = array_intersect_key($data['assets'] ?? [], self::ASSETS);

        IncomeTaxYear::updateOrCreate(['user_id' => auth()->id(), 'assessment_year' => $ay], ['rules' => $rules, 'data' => $data]);

        return redirect()->route('income_tax.index', ['ay' => $ay])->with('message', "Saved assessment year {$ay}.");
    }

    /** "300000:10, 400000:15, rest:30" → [[300000, 10], [400000, 15], [null, 30]]; null when malformed. */
    public static function parseSlabs(string $s): ?array
    {
        $out = [];
        foreach (array_filter(array_map('trim', explode(',', $s))) as $part) {
            if (!preg_match('/^(\d+|rest)\s*:\s*(\d+(?:\.\d+)?)$/i', $part, $m)) return null;
            $out[] = [strtolower($m[1]) === 'rest' ? null : (int) $m[1], (float) $m[2]];
        }

        return $out ?: null;
    }

    public static function slabText(array $slabs): string
    {
        return implode(', ', array_map(fn($s) => ($s[0] === null ? 'rest' : $s[0]) . ':' . $s[1], $slabs));
    }
}
