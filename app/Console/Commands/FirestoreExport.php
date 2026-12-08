<?php

namespace App\Console\Commands;

use App\Support\Period;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/** Read-only export of the MySQL data to one JSON file for the Firebase importer (db.js importAll). */
class FirestoreExport extends Command
{
    protected $signature = 'firestore:export';
    protected $description = 'Export all finance data to storage/app/firestore-export/pcm-export-*.json (read-only)';

    private const NOT_SPENDING = 34;
    private const LEGACY = ['stock_trades', 'stock_cash', 'stock_dividends', 'stock_symbols', 'recurring_transactions', 'venture_invoices', 'venture_schedules', 'buddy_memories', 'buddy_messages'];

    /**
     * Pure mapping, no database. Rows are arrays as stored in MySQL.
     * @return array{data: array, errors: string[]}
     */
    public static function map(array $categories, array $ecs, array $hcs, array $projected, array $accounts): array
    {
        $err = [];
        $money = function ($v, string $what) use (&$err) {
            $s = str_replace(',', '', trim((string) $v));
            if ($s === '' || !is_numeric($s)) { $err[] = "$what: amount is not a number"; return null; }
            if ((float) $s < 0) { $err[] = "$what: negative amount"; return null; }
            return (float) $s;
        };
        $day = fn ($d) => substr(trim((string) $d), 0, 10);
        $name = function ($n) {
            $n = trim((string) $n);
            return $n === '' ? '(no name)' : $n;
        };

        $cats = [];
        foreach ($categories as $c) {
            $cats[] = ['id' => (string) $c['id'], 'name' => $name($c['name']), 'type' => strtoupper(trim((string) $c['types'])),
                'rule' => ($c['rules'] ?? '') === '' ? '0' : strtoupper(trim((string) $c['rules'])),
                'monthlyBudget' => isset($c['monthly_budget']) && (float) $c['monthly_budget'] > 0 ? (float) $c['monthly_budget'] : null];
        }

        $hcById = [];
        $linked = [];
        foreach ($hcs as $h) {
            $hcById[$h['id']] = $h;
            if (!empty($h['expense_calculation_id'])) $linked[$h['expense_calculation_id']][] = $h['id'];
        }
        $ecIds = array_column($ecs, 'id', 'id');
        $used = [];

        $entries = [];
        foreach ($ecs as $e) {
            $id = 'e' . $e['id'];
            $row = ['id' => $id, 'date' => $day($e['date']), 'name' => $name($e['name']), 'categoryId' => (string) $e['category_id'],
                'type' => strtoupper(trim((string) $e['types'])), 'rule' => ($e['rules'] ?? '') === '' ? '0' : $e['rules'],
                'amount' => $money($e['amount'], $id), 'client' => ($e['client'] ?? '') === '' ? null : $e['client'], 'account' => null, 'cashType' => null];
            $l = $linked[$e['id']] ?? [];
            if (count($l) > 1) $err[] = "$id: linked to " . count($l) . ' cash rows';
            if ($l) {
                $h = $hcById[$l[0]];
                $used[$h['id']] = true;
                $row['account'] = strtoupper(trim((string) $h['rules']));
                $row['cashType'] = strtoupper(trim((string) $h['types']));
            }
            $entries[] = $row;
        }

        $transfers = $cash = [];
        foreach ($hcs as $h) {
            if (isset($used[$h['id']])) continue;
            $id = 'h' . $h['id'];
            $p = $h['transfer_pair_id'] ?? null;
            if ($p) {
                $o = $hcById[$p] ?? null;
                if (!$o || (int) ($o['transfer_pair_id'] ?? 0) !== (int) $h['id']) { $err[] = "$id: transfer pair is not mutual"; continue; }
                if ($h['id'] > $o['id']) continue; // handled from the smaller id
                $a = $money($h['amount'], $id);
                $b = $money($o['amount'], 'h' . $o['id']);
                $t = [strtoupper(trim((string) $h['types'])), strtoupper(trim((string) $o['types']))];
                if ($a !== $b || !in_array($t, [['SAVE', 'WIDROWS'], ['WIDROWS', 'SAVE']], true)) { $err[] = "$id: transfer pair amounts/types do not match"; continue; }
                [$w, $s] = $t[0] === 'WIDROWS' ? [$h, $o] : [$o, $h];
                $transfers[] = ['id' => 't' . $h['id'], 'date' => $day($w['date']), 'name' => $name($w['name']),
                    'from' => strtoupper(trim((string) $w['rules'])), 'to' => strtoupper(trim((string) $s['rules'])), 'amount' => $a];
                continue;
            }
            $cash[] = ['id' => $id, 'date' => $day($h['date']), 'name' => $name($h['name']), 'account' => strtoupper(trim((string) $h['rules'])),
                'type' => strtoupper(trim((string) $h['types'])), 'amount' => $money($h['amount'], $id)];
        }

        // Same rules as model.js invalid().
        $isDate = fn ($d) => preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && checkdate((int) substr($d, 5, 2), (int) substr($d, 8, 2), (int) substr($d, 0, 4));
        $ok = function ($r, string $kind) use ($isDate, $accounts) {
            if (!$isDate($r['date']) || mb_strlen($r['name']) > 191 || !is_float($r['amount']) || $r['amount'] >= 1e11) return false;
            if ($kind === 'entry') {
                return in_array($r['type'], ['INCOME', 'EXPENSE'], true) && $r['categoryId'] !== '' && strlen($r['categoryId']) <= 40
                    && (($r['account'] === null) === ($r['cashType'] === null))
                    && ($r['account'] === null || isset($accounts[$r['account']]))
                    && ($r['cashType'] === null || in_array($r['cashType'], ['SAVE', 'WIDROWS'], true));
            }
            if ($kind === 'transfer') return isset($accounts[$r['from']], $accounts[$r['to']]) && $r['from'] !== $r['to'];
            return isset($accounts[$r['account']]) && in_array($r['type'], ['SAVE', 'WIDROWS'], true);
        };
        foreach (['entry' => $entries, 'transfer' => $transfers, 'cash' => $cash] as $kind => $rows) {
            foreach ($rows as $r) if ($r["amount"] !== null && !$ok($r, $kind)) $err[] = "{$r['id']}: fails the Firestore rules ($kind)";
        }

        $b = [];
        foreach ($projected as $p) {
            $cat = (string) $p['category_id'];
            $a = $money($p['amount'], 'projected_expenses ' . ($p['id'] ?? '?'));
            if ($cat === (string) self::NOT_SPENDING || $a === null || $a <= 0) continue;
            $d = $day($p['date']);
            $b[$d][$cat] = round(($b[$d][$cat] ?? 0) + $a, 2);
        }
        ksort($b);
        $budgets = [];
        foreach ($b as $d => $lines) $budgets[] = ['date' => $d, 'lines' => $lines];

        return ['data' => compact('entries', 'transfers', 'cash', 'budgets') + ['categories' => $cats], 'errors' => array_values(array_unique($err))];
    }

    /**
     * Pure: the ledger income rows that pay a venture invoice (expense_calculations.invoice_id), for the add-on importer.
     * entry_id is the id the same row has in `entries` ('e' + id); account comes from its linked hand-cash row.
     * @return array<int, array{invoice_id: int, entry_id: string, date: string, amount: float, account: ?string}>
     */
    public static function venturePayments(array $ecs, array $hcs): array
    {
        $acc = [];
        foreach ($hcs as $h) if (!empty($h['expense_calculation_id'])) $acc[$h['expense_calculation_id']] = strtoupper(trim((string) $h['rules']));
        $out = [];
        foreach ($ecs as $e) {
            if (empty($e['invoice_id'])) continue;
            $out[] = ['invoice_id' => (int) $e['invoice_id'], 'entry_id' => 'e' . $e['id'], 'date' => substr(trim((string) $e['date']), 0, 10),
                'amount' => (float) str_replace(',', '', trim((string) $e['amount'])), 'account' => $acc[$e['id']] ?? null];
        }
        return $out;
    }

    /** Poisha per account, income and expense (excl. category 34) from mapped rows. */
    public static function totals(array $data): array
    {
        $p = fn ($v) => (int) round($v * 100);
        $acc = [];
        $add = function ($a, $v) use (&$acc) { $acc[$a] = ($acc[$a] ?? 0) + $v; };
        $inc = $exp = 0;
        foreach ($data['entries'] as $e) {
            if ($e['type'] === 'INCOME') $inc += $p($e['amount']);
            elseif ((int) $e['categoryId'] !== self::NOT_SPENDING) $exp += $p($e['amount']);
            if ($e['account']) $add($e['account'], $e['cashType'] === 'SAVE' ? $p($e['amount']) : -$p($e['amount']));
        }
        foreach ($data['transfers'] as $t) { $add($t['from'], -$p($t['amount'])); $add($t['to'], $p($t['amount'])); }
        foreach ($data['cash'] as $c) $add($c['account'], $c['type'] === 'SAVE' ? $p($c['amount']) : -$p($c['amount']));
        ksort($acc);
        return ['income' => $inc, 'expense' => $exp, 'balances' => array_filter($acc)];
    }

    /** Figures of the add-on data computed by the PHP services, for the JS engine to match after import. Null when they cannot be computed. */
    private function extraChecks(array $legacy): ?array
    {
        try {
            $today = date('Y-m-d');
            $r = fn ($v) => round((float) $v, 2);
            $p = \App\Services\StockPortfolio::load($today);
            $t = $p['totals'];
            $inv = \App\Services\VentureBilling::invoices();
            $by = [];
            foreach ($inv as $i) $by[$i['status']] = ($by[$i['status']] ?? 0) + 1;
            ksort($by);
            return ['today' => $today,
                'counts' => array_map('count', array_filter($legacy, 'is_array')),
                'stocks' => ['equity' => $r($t['equity']), 'realized' => $r($t['realized']), 'cash_balance' => $r($t['cash_balance']), 'capital' => $r($t['capital']), 'cost' => $r($t['cost']),
                    'value' => $r($t['value']), 'unrealized' => $r($t['unrealized']), 'dividends_receivable' => $r($t['dividends_receivable']), 'dividends_received' => $r($t['dividends_received']),
                    'commission' => $r($t['commission']), 'shares' => (int) $t['shares'], 'holdings' => count($p['holdings']), 'lots' => count($p['lots']), 'oversold' => count($p['oversold'])],
                'ventures' => ['invoices' => count($inv), 'total' => $r(array_sum(array_map(fn ($i) => $i['model']->total, $inv))), 'paid' => $r(array_sum(array_column($inv, 'paid'))),
                    'due' => $r(array_sum(array_column($inv, 'due'))), 'overdue' => $r(array_sum(array_map(fn ($i) => $i['status'] === 'Overdue' ? $i['due'] : 0, $inv))), 'by_status' => $by]];
        } catch (\Throwable $e) {
            $this->warn('Add-on checks skipped: ' . get_class($e));
            return null;
        }
    }

    public function handle()
    {
        if (DB::table('peti_cashes')->count() > 0) {
            $this->error('peti_cashes has rows; the export does not map them. Stopping so nothing is dropped.');
            return 1;
        }
        $all = fn (string $t) => DB::table($t)->orderBy('id')->get()->map(fn ($r) => (array) $r)->all();

        $res = self::map($all('categories'), $all('expense_calculations'), $all('hand_cashes'), $all('projected_expenses'), config('finance.handcash_rules'));
        if ($res['errors']) {
            $this->error(count($res['errors']) . ' problem(s); nothing written:');
            foreach ($res['errors'] as $e) $this->line('  ' . $e);
            return 1;
        }
        $data = $res['data'];

        // Independent totals straight from SQL, in poisha.
        $n = fn (string $col) => "CAST(REPLACE($col, ',', '') AS DECIMAL(18,2))";
        $poisha = fn ($v) => (int) round((float) $v * 100);
        $sql = ['income' => $poisha(DB::table('expense_calculations')->whereRaw("UPPER(TRIM(types)) = 'INCOME'")->sum(DB::raw($n('amount')))),
            'expense' => $poisha(DB::table('expense_calculations')->whereRaw("UPPER(TRIM(types)) = 'EXPENSE'")->where(fn ($q) => $q->where('category_id', '<>', self::NOT_SPENDING)->orWhereNull('category_id'))->sum(DB::raw($n('amount')))),
            'balances' => []];
        foreach (DB::table('hand_cashes')->selectRaw("UPPER(TRIM(rules)) a, SUM(CASE WHEN UPPER(TRIM(types)) = 'SAVE' THEN {$n('amount')} ELSE -{$n('amount')} END) s")->groupBy('a')->get() as $r) {
            if ($poisha($r->s)) $sql['balances'][$r->a] = $poisha($r->s);
        }
        ksort($sql['balances']);

        $mapped = self::totals($data);
        if ($mapped != $sql) {
            $this->error('Self-check failed (poisha), mapped vs SQL:');
            $this->line('  income   ' . $mapped['income'] . ' vs ' . $sql['income']);
            $this->line('  expense  ' . $mapped['expense'] . ' vs ' . $sql['expense']);
            foreach (array_unique(array_merge(array_keys($mapped['balances']), array_keys($sql['balances']))) as $a) {
                if (($mapped['balances'][$a] ?? 0) !== ($sql['balances'][$a] ?? 0)) $this->line("  $a " . ($mapped['balances'][$a] ?? 0) . ' vs ' . ($sql['balances'][$a] ?? 0));
            }
            return 1;
        }

        $legacy = [];
        foreach (self::LEGACY as $t) {
            $legacy[$t] = Schema::hasTable($t) ? array_map(fn ($r) => array_diff_key($r, array_flip($t === 'buddy_messages' ? ['user_id', 'updated_at'] : ['user_id', 'created_at', 'updated_at'])), $all($t)) : [];
        }

        // Add-on data (stocks, ventures, recurring, buddy): raw tables above plus the invoice payments and letterheads.
        $legacy['venture_payments'] = Schema::hasTable('venture_invoices')
            ? self::venturePayments(DB::table('expense_calculations')->whereNotNull('invoice_id')->get()->map(fn ($r) => (array) $r)->all(), $all('hand_cashes')) : [];
        $legacy['venture_profiles'] = is_file($p = storage_path('app/ventures/letterhead.json')) ? (json_decode((string) file_get_contents($p), true) ?: new \stdClass) : new \stdClass;

        $tk = fn ($p) => round($p / 100, 2);
        $checks = ['counts' => ['categories' => count($data['categories']), 'entries' => count($data['entries']), 'transfers' => count($data['transfers']),
                'cash' => count($data['cash']), 'budgets' => count($data['budgets'])],
            'income' => $tk($sql['income']), 'expense' => $tk($sql['expense']), 'balances' => array_map($tk, $sql['balances'])];
        $checks['extra'] = $this->extraChecks($legacy);

        $out = ['exported_at' => date('c'), 'categories' => $data['categories'], 'entries' => $data['entries'], 'transfers' => $data['transfers'],
            'cash' => $data['cash'], 'budgets' => $data['budgets'], 'settings' => ['periodMode' => Period::mode()], 'legacy' => $legacy, 'checks' => $checks];

        $dir = storage_path('app/firestore-export');
        if (!is_dir($dir)) mkdir($dir, 0750, true);
        $file = $dir . '/pcm-export-' . date('Y-m-d_His') . '.json';
        file_put_contents($file, json_encode($out, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR));

        $this->info("Written $file (" . filesize($file) . ' bytes). Self-check against SQL passed.');
        foreach ($checks['counts'] as $k => $v) $this->line(sprintf('  %-12s %d', $k, $v));
        foreach (self::LEGACY as $t) $this->line(sprintf('  legacy %-22s %d', $t, count($legacy[$t])));
        $this->line('  legacy venture_payments       ' . count($legacy['venture_payments']));
        $this->line('  income  ' . number_format($checks['income'], 2));
        $this->line('  expense ' . number_format($checks['expense'], 2) . ' (excl. category 34)');
        foreach ($checks['balances'] as $a => $v) $this->line(sprintf('  balance %-22s %s', $a, number_format($v, 2)));

        return 0;
    }
}
