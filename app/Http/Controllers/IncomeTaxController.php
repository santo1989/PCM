<?php

namespace App\Http\Controllers;

use App\Models\IncomeTaxYear;
use App\Services\IncomeTax\Calculator;
use App\Services\IncomeTax\Ledger;
use App\Services\IncomeTax\Review;
use Illuminate\Http\Request;

/**
 * Income tax return workbook, one income year at a time (?year=2025-2026 = income year 1 Jul 2025 – 30 Jun 2026,
 * whose return is filed in assessment year 2026-2027). Rows are stored by assessment year.
 */
class IncomeTaxController extends Controller
{
    private const ASSETS = ['bank' => 'Cash at bank', 'cash' => 'Cash in hand / mobile wallet', 'dps' => 'DPS / FDR / savings certificates',
        'shares' => 'Shares and securities', 'loan_given' => 'Loans given to others', 'gold' => 'Gold and jewellery', 'furniture' => 'Furniture',
        'electronics' => 'Electronic equipment', 'land_building' => 'Land / building / flat', 'vehicle' => 'Motor vehicle', 'other' => 'Other assets'];

    /** Most recent income year that has ended (its return is the one being prepared). */
    private static function defaultYear(): string
    {
        $y = now()->month >= 7 ? now()->year - 1 : now()->year - 2;

        return $y . '-' . ($y + 1);
    }

    /** Income year from ?year= (or the old ?ay= assessment year). */
    private function year(Request $request): string
    {
        $in = $request->validate(['year' => ['nullable', 'regex:/^\d{4}-\d{4}$/'], 'ay' => ['nullable', 'regex:/^\d{4}-\d{4}$/']]);
        $year = $in['year'] ?? (isset($in['ay']) ? Calculator::incomeYearOf($in['ay']) : self::defaultYear());
        abort_unless((int) substr($year, 5) === (int) substr($year, 0, 4) + 1, 422, 'Year must be like 2025-2026.');

        return $year;
    }

    private static function defaultRules(string $ay): array
    {
        $all = config('income_tax.rules');
        ksort($all);
        $pick = reset($all);
        foreach ($all as $k => $r) if ($k <= $ay) $pick = $r; // the newest set not after this year
        if ($ay < array_key_first($all)) { // before the Income Tax Act 2023: the 1984 Ordinance used different exemptions
            $pick = ['verified' => false, 'source' => 'Income-tax Ordinance 1984 year: not modelled, figures use the AY ' . array_key_first($all) . ' rules as an estimate'] + $pick;
        }

        return $pick;
    }

    private function row(string $ay): IncomeTaxYear
    {
        return IncomeTaxYear::firstOrNew(['user_id' => auth()->id(), 'assessment_year' => $ay], ['rules' => self::defaultRules($ay), 'data' => []]);
    }

    /** Closing net wealth of the saved year before, if any. */
    private function previousNetWealth(string $ay): ?float
    {
        $prev = IncomeTaxYear::where('user_id', auth()->id())->where('assessment_year', Calculator::incomeYearOf($ay))->first();
        if (!$prev || !isset($prev->data['assets'])) return null;

        return array_sum(array_map('floatval', $prev->data['assets'])) - (float) ($prev->data['liabilities'] ?? 0);
    }

    public function index(Request $request)
    {
        $year = $this->year($request);
        $ay = Calculator::assessmentYearOf($year);
        $row = $this->row($ay);
        $ledger = Ledger::facts($ay);
        $prev = $this->previousNetWealth($ay);
        $today = now()->toDateString();

        // Lines not saved yet come from the app's records, so every year shows a near-complete return.
        $saved = $row->data;
        $suggested = Ledger::suggested($ledger);
        $data = $saved + $suggested + ['category' => 'threshold', 'location' => 'dhaka_ctg', 'previous_net_wealth' => $prev ?? 0];
        $fromRecords = array_keys(array_diff_key($suggested, $saved));

        $running = $ledger['to'] >= $today;
        $due = substr($ay, 0, 4) . '-11-30';
        $late = $running ? 0 : Calculator::monthsLate($due, $data['filed_on'] ?? $today);
        $c = Calculator::compute($data, $row->rules, $late);
        $review = Review::run($c, $data, $row->rules, $ledger, $prev, $today, $saved);

        $savedRows = IncomeTaxYear::where('user_id', auth()->id())->get()->keyBy(fn($r) => Calculator::incomeYearOf($r->assessment_year));
        $years = collect(Ledger::years())->merge($savedRows->keys())->push($year)->unique()->sortDesc()->values()
            ->map(fn($y) => ['year' => $y, 'status' => !empty($savedRows[$y]->data['filed_on'] ?? null) ? 'filed' : (isset($savedRows[$y]) ? 'saved' : 'records')]);

        return view('backend.income_tax.index', [
            'year' => $year, 'ay' => $ay, 'running' => $running, 'saved' => $row->exists, 'fromRecords' => $fromRecords, 'years' => $years,
            'rules' => $row->rules, 'data' => $data, 'c' => $c, 'ledger' => $ledger, 'review' => $review, 'assetLabels' => self::ASSETS,
        ]);
    }

    public function save(Request $request)
    {
        $year = $this->year($request);
        $ay = Calculator::assessmentYearOf($year);
        $num = ['nullable', 'numeric', 'min:0', 'max:9999999999'];
        $in = $request->validate([
            'taxpayer' => ['nullable', 'array'], 'taxpayer.*' => ['nullable', 'string', 'max:120'],
            'category' => ['required', 'in:threshold,threshold_women_65plus,threshold_disabled_third_gender,threshold_freedom_fighter,threshold_july_warrior'],
            'location' => ['required', 'in:dhaka_ctg,other_city,other'], 'new_taxpayer' => ['nullable', 'boolean'],
            'disabled_children' => ['nullable', 'integer', 'min:0', 'max:20'], 'filed_on' => ['nullable', 'date_format:Y-m-d'],
            'salary' => ['nullable', 'array'], 'salary.*' => $num,
            'other_income' => ['nullable', 'array'], 'other_income.*' => $num,
            'exempt' => ['nullable', 'array'], 'exempt.*' => $num,
            'investments' => ['nullable', 'array', 'max:30'], 'investments.*.name' => ['nullable', 'string', 'max:120'],
            'investments.*.kind' => ['nullable', 'in:dps,other'], 'investments.*.amount' => $num,
            'lifestyle' => ['nullable', 'array'], 'lifestyle.*' => $num,
            'assets' => ['nullable', 'array'], 'assets.*' => $num,
            'gifts' => $num, 'gift_note' => ['nullable', 'string', 'max:200'], 'tax_deducted' => $num, 'other_tds' => $num, 'advance_tax' => $num,
            'final_income' => $num, 'final_tax' => $num, 'other_outflow' => $num, 'liabilities' => $num, 'previous_net_wealth' => ['nullable', 'numeric'],
            'rules' => ['required', 'array'], 'rules.threshold' => ['required', 'numeric', 'min:0'],
            'rules.threshold_women_65plus' => $num, 'rules.threshold_disabled_third_gender' => $num, 'rules.threshold_freedom_fighter' => $num,
            'rules.threshold_july_warrior' => $num, 'rules.disabled_child_extra' => $num,
            'rules.slabs' => ['required', 'string', 'max:300'], 'rules.salary_exempt_pct' => ['required', 'numeric', 'min:0', 'max:100'],
            'rules.salary_exempt_cap' => $num, 'rules.rebate_income_pct' => ['required', 'numeric', 'min:0', 'max:100'],
            'rules.rebate_investment_pct' => ['required', 'numeric', 'min:0', 'max:100'], 'rules.rebate_cap' => $num, 'rules.dps_cap' => $num,
            'rules.minimum_tax' => $num, 'rules.minimum_tax_new' => $num, 'rules.min_dhaka_ctg' => $num, 'rules.min_other_city' => $num, 'rules.min_other' => $num,
            'rules.verified' => ['nullable', 'boolean'],
        ]);

        $slabs = self::parseSlabs($in['rules']['slabs']);
        if (!$slabs) return back()->withInput()->withErrors(['rules.slabs' => 'Slabs must look like "300000:10, 400000:15, rest:30".']);

        $r = $in['rules'];
        $f = fn($k, $default = 0) => (float) ($r[$k] ?? $default);
        $byArea = isset($r['min_dhaka_ctg']) && $r['min_dhaka_ctg'] !== null
            ? ['dhaka_ctg' => $f('min_dhaka_ctg'), 'other_city' => $f('min_other_city'), 'other' => $f('min_other')] : null;
        $rules = [
            'threshold' => $f('threshold'), 'threshold_women_65plus' => $f('threshold_women_65plus', $r['threshold']),
            'threshold_disabled_third_gender' => $f('threshold_disabled_third_gender', $r['threshold']),
            'threshold_freedom_fighter' => $f('threshold_freedom_fighter', $r['threshold']), 'threshold_july_warrior' => $f('threshold_july_warrior', $r['threshold']),
            'disabled_child_extra' => $f('disabled_child_extra'),
            'slabs' => $slabs, 'salary_exempt_fraction' => round($r['salary_exempt_pct'] / 100, 6), 'salary_exempt_cap' => $f('salary_exempt_cap'),
            'rebate_income_pct' => $f('rebate_income_pct'), 'rebate_investment_pct' => $f('rebate_investment_pct'),
            'rebate_cap' => $f('rebate_cap'), 'dps_cap' => $f('dps_cap'), 'minimum_tax' => $f('minimum_tax'),
            'minimum_tax_by_area' => $byArea, 'minimum_tax_new' => ($r['minimum_tax_new'] ?? null) !== null ? $f('minimum_tax_new') : null,
            'verified' => (bool) ($r['verified'] ?? false), 'source' => ($this->row($ay)->rules['source'] ?? 'edited on the page'),
        ];
        $investments = array_values(array_filter($in['investments'] ?? [], fn($i) => (float) ($i['amount'] ?? 0) > 0));
        $data = array_merge(array_diff_key($in, ['rules' => 1, 'investments' => 1]), ['investments' => $investments]);
        $data['lifestyle'] = array_intersect_key($data['lifestyle'] ?? [], config('income_tax.lifestyle_lines'));
        $data['assets'] = array_intersect_key($data['assets'] ?? [], self::ASSETS);
        $data['exempt'] = array_intersect_key($data['exempt'] ?? [], Calculator::EXEMPT);
        foreach (['salary', 'other_income', 'exempt', 'lifestyle', 'assets'] as $k) $data[$k] = array_filter($data[$k] ?? [], fn($v) => $v !== null && $v !== '');
        $data['new_taxpayer'] = (bool) ($data['new_taxpayer'] ?? false);

        IncomeTaxYear::updateOrCreate(['user_id' => auth()->id(), 'assessment_year' => $ay], ['rules' => $rules, 'data' => $data]);

        return redirect()->route('income_tax.index', ['year' => $year])->with('message', "Saved income year {$year} (assessment year {$ay}).");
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
