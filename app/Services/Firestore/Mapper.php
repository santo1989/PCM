<?php

namespace App\Services\Firestore;

use App\Console\Commands\FirestoreExport;

/**
 * Pure mapping between MySQL rows (arrays as stored) and Firestore documents (layout: firebase-app/public/js/model.js, engine/legacy.js).
 * Entries, transfers, cash, categories and budgets reuse FirestoreExport::map, the mapping the import used.
 * Everything coming FROM Firestore is a trust boundary: toRow() validates and throws BadDocument.
 */
class Mapper
{
    /** collection => [table, id prefix, zero-pad]. Doc id = prefix . padded row id. */
    public const COLLECTIONS = [
        'entries' => ['expense_calculations', 'e', 0], 'transfers' => ['hand_cashes', 't', 0], 'cash' => ['hand_cashes', 'h', 0],
        'categories' => ['categories', '', 0], 'budgets' => ['projected_expenses', null, 0],
        'stockSymbols' => ['stock_symbols', null, 0], 'stockTrades' => ['stock_trades', 't', 6], 'stockCash' => ['stock_cash', 'k', 6],
        'stockDividends' => ['stock_dividends', 'd', 6], 'ventureInvoices' => ['venture_invoices', 'v', 6], 'ventureSchedules' => ['venture_schedules', 's', 6],
        'recurring' => ['recurring_transactions', 'x', 6], 'buddyMemories' => ['buddy_memories', 'm', 6],
    ];
    private const CASH_TYPES = ['Deposit', 'Withdraw', 'Fee', 'Dividend', 'Other'];

    public static function docId(string $collection, int $rowId): string
    {
        [, $p, $pad] = self::COLLECTIONS[$collection];
        return $p . ($pad ? str_pad((string) $rowId, $pad, '0', STR_PAD_LEFT) : $rowId);
    }

    /** Row id of a deterministic doc id (e12, h5, t5, "7", t000012), or null for a random web id. */
    public static function rowId(string $collection, string $docId): ?int
    {
        [, $p, $pad] = self::COLLECTIONS[$collection];
        if ($p === null) return null;
        $re = '/^' . preg_quote($p, '/') . ($pad ? "(\\d{{$pad}})" : '([1-9]\\d{0,17})') . '$/';
        return preg_match($re, $docId, $m) ? (int) $m[1] : null;
    }

    // ================= MySQL -> Firestore =================

    private static function strip(array $r): array
    {
        unset($r['id']);
        return $r;
    }

    private static function fail(array $errors): void
    {
        if ($errors) throw new BadDocument(implode('; ', $errors));
    }

    /** One entry: the expense row plus its linked hand_cash rows. @return array{id: string, data: array} */
    public static function entry(array $ec, array $linkedHc, array $accounts, ?callable $cat = null): array
    {
        $res = FirestoreExport::map([], [$ec], $linkedHc, [], $accounts);
        self::fail($res['errors']);
        $e = $res['data']['entries'][0];
        if ($cat) $e['categoryId'] = $cat((int) $ec['category_id']);
        return ['id' => $e['id'], 'data' => self::strip($e)];
    }

    /** A hand_cash row not linked to an entry: a transfer (with its pair) or plain cash. @return array{collection: string, id: string, data: array} */
    public static function cash(array $h, ?array $pair, array $accounts): array
    {
        $res = FirestoreExport::map([], [], array_values(array_filter([$h, $pair])), [], $accounts);
        self::fail($res['errors']);
        $t = $res['data']['transfers'][0] ?? null;
        $c = $res['data']['cash'][0] ?? null;
        $x = $t ?: $c;
        if (!$x) throw new BadDocument('hand cash row maps to nothing');
        return ['collection' => $t ? 'transfers' : 'cash', 'id' => $x['id'], 'data' => self::strip($x)];
    }

    public static function category(array $c): array
    {
        return self::strip(FirestoreExport::map([$c], [], [], [], [])['data']['categories'][0]);
    }

    /** Budget doc of one date from the projected_expenses rows of that date, or null when none count. */
    public static function budget(string $date, array $rows, ?callable $cat = null): ?array
    {
        foreach (FirestoreExport::map([], [], [], $rows, [])['data']['budgets'] as $b) {
            if ($b['date'] !== $date) continue;
            $lines = [];
            foreach ($b['lines'] as $id => $v) $lines[$cat ? $cat((int) $id) : (string) $id] = $v;
            return ['date' => $date, 'lines' => $lines];
        }
        return null;
    }

    private static function n($v): ?float
    {
        return $v === null || $v === '' ? null : (float) $v;
    }

    private static function s($v): ?string
    {
        return $v === null || trim((string) $v) === '' ? null : (string) $v;
    }

    private static function d($v): ?string
    {
        return $v ? substr((string) $v, 0, 10) : null;
    }

    private static function items($v): array
    {
        $a = is_array($v) ? $v : json_decode((string) $v, true);
        return is_array($a) ? array_map(fn ($i) => ['description' => (string) ($i['description'] ?? ''), 'period' => (string) ($i['period'] ?? ''),
            'qty' => (float) ($i['qty'] ?? 1), 'rate' => (float) ($i['rate'] ?? 0)], array_values($a)) : [];
    }

    /**
     * Add-on collections (engine/legacy.js mapLegacy for one row). $ref(collection, rowId) gives the doc id of a referenced row;
     * $payments = the invoice's payment rows (FirestoreExport::venturePayments shape).
     * @return array{id: string, data: array}
     */
    public static function legacy(string $collection, array $r, ?callable $ref = null, array $payments = []): array
    {
        $ref ??= fn ($c, $id) => self::docId($c, $id);
        $id = $collection === 'stockSymbols' ? strtoupper((string) $r['symbol']) : self::docId($collection, (int) $r['id']);
        switch ($collection) {
            case 'stockSymbols':
                return ['id' => $id, 'data' => ['symbol' => $id, 'company' => self::s($r['company']), 'category' => $r['category'] ?: 'A', 'price' => self::n($r['price']),
                    'prevClose' => self::n($r['prev_close']), 'priceDate' => self::d($r['price_date'])]];
            case 'stockTrades':
                return ['id' => $id, 'data' => ['date' => self::d($r['date']), 'side' => $r['side'], 'symbol' => strtoupper((string) $r['symbol']), 'market' => $r['market'] ?: 'Public',
                    'qty' => (int) $r['qty'], 'rate' => (float) $r['rate'], 'commission' => (float) $r['commission'], 'note' => self::s($r['note']),
                    'lotId' => !empty($r['lot_id']) ? $ref('stockTrades', (int) $r['lot_id']) : null]];
            case 'stockCash':
                return ['id' => $id, 'data' => ['date' => self::d($r['date']), 'type' => $r['type'], 'particulars' => self::s($r['particulars']),
                    'cashIn' => (float) ($r['cash_in'] ?? 0), 'cashOut' => (float) ($r['cash_out'] ?? 0)]];
            case 'stockDividends':
                return ['id' => $id, 'data' => ['symbol' => strtoupper((string) $r['symbol']), 'boAccount' => self::s($r['bo_account']), 'recordDate' => self::d($r['record_date']),
                    'percent' => self::n($r['percent']), 'qty' => $r['qty'] === null ? null : (int) $r['qty'], 'gross' => (float) ($r['gross'] ?? 0), 'tax' => (float) ($r['tax'] ?? 0),
                    'net' => (float) ($r['net'] ?? 0), 'receivedDate' => self::d($r['received_date']), 'status' => $r['status']]];
            case 'ventureInvoices':
                $pays = array_map(fn ($p) => ['date' => self::d($p['date']), 'amount' => (float) $p['amount'], 'account' => $p['account'] ?? null, 'entryId' => $p['entry_id'] ?? null], $payments);
                usort($pays, fn ($a, $b) => strcmp((string) $a['date'], (string) $b['date']));
                return ['id' => $id, 'data' => ['venture' => $r['venture'], 'type' => $r['type'], 'number' => $r['number'], 'client' => $r['client'], 'billTo' => self::s($r['bill_to']),
                    'date' => self::d($r['date']), 'dueDate' => self::d($r['due_date']), 'items' => self::items($r['items']), 'total' => (float) $r['total'], 'notes' => self::s($r['notes']),
                    'scheduleId' => !empty($r['schedule_id']) ? $ref('ventureSchedules', (int) $r['schedule_id']) : null, 'payments' => $pays]];
            case 'ventureSchedules':
                return ['id' => $id, 'data' => ['venture' => $r['venture'], 'client' => $r['client'], 'billTo' => self::s($r['bill_to']), 'title' => $r['title'], 'items' => self::items($r['items']),
                    'everyMonths' => (int) $r['every_months'], 'nextDue' => self::d($r['next_due']), 'remindDays' => (int) $r['remind_days'], 'isActive' => (bool) (int) $r['is_active']]];
            case 'recurring':
                return ['id' => $id, 'data' => ['kind' => $r['kind'] ?: 'income', 'name' => $r['name'], 'categoryId' => $r['category_id'] === null ? null : $ref('categories', (int) $r['category_id']),
                    'fromAccount' => self::s($r['from_account']), 'toAccount' => self::s($r['to_account']), 'amount' => (float) $r['amount'], 'dayOfMonth' => (int) $r['day_of_month'],
                    'startDate' => self::d($r['start_date']), 'endDate' => self::d($r['end_date']), 'nextRunOn' => self::d($r['next_run_on']), 'lastRunOn' => self::d($r['last_run_on']),
                    'isActive' => (bool) (int) $r['is_active']]];
            case 'buddyMemories':
                $v = (string) $r['value'];
                return ['id' => $id, 'data' => ['kind' => $r['kind'], 'term' => self::s($r['term']), 'value' => $r['kind'] === 'alias' && ctype_digit($v) ? $ref('categories', (int) $v) : $v]];
        }
        throw new \InvalidArgumentException("No mapping for $collection");
    }

    // ================= Firestore -> MySQL (validated) =================

    public static function isDate($d): bool
    {
        return is_string($d) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $d) && checkdate((int) substr($d, 5, 2), (int) substr($d, 8, 2), (int) substr($d, 0, 4));
    }

    private static function text($v, int $max): bool
    {
        return is_string($v) && trim($v) !== '' && mb_strlen($v) <= $max;
    }

    private static function num($v, float $max = 1e11): bool
    {
        return (is_int($v) || is_float($v)) && is_finite((float) $v) && $v >= 0 && $v < $max;
    }

    private static function optText($v, int $max): bool
    {
        return $v === null || (is_string($v) && mb_strlen($v) <= $max);
    }

    private static function optDate($v): bool
    {
        return $v === null || self::isDate($v);
    }

    private static function optPos($v): bool
    {
        return $v === null || ((is_int($v) || is_float($v)) && $v > 0 && $v < 1e11);
    }

    /** model.js invalid(): an error message or null. kind: entry|transfer|cash */
    public static function invalid(string $kind, array $r, array $accounts): ?string
    {
        if (!self::isDate($r['date'] ?? null)) return 'invalid date';
        if (!self::text($r['name'] ?? null, 191)) return 'invalid name';
        if (!self::num($r['amount'] ?? null)) return 'invalid amount';
        if ($kind === 'entry') {
            if (!in_array($r['type'] ?? null, ['INCOME', 'EXPENSE'], true)) return 'invalid type';
            if (!self::text((string) ($r['categoryId'] ?? ''), 40)) return 'invalid category';
            $acc = $r['account'] ?? null;
            $ct = $r['cashType'] ?? null;
            if ($acc !== null && !(is_string($acc) && isset($accounts[$acc]))) return 'unknown account';
            if (($acc === null) !== ($ct === null) || ($ct !== null && !in_array($ct, ['SAVE', 'WIDROWS'], true))) return 'account and direction must come together';
        } elseif ($kind === 'transfer') {
            $f = $r['from'] ?? null;
            $t = $r['to'] ?? null;
            if (!is_string($f) || !is_string($t) || !isset($accounts[$f], $accounts[$t]) || $f === $t) return 'invalid transfer accounts';
        } else {
            $a = $r['account'] ?? null;
            if (!is_string($a) || !isset($accounts[$a]) || !in_array($r['type'] ?? null, ['SAVE', 'WIDROWS'], true)) return 'invalid account or direction';
        }
        return null;
    }

    private static function amount($v): string
    {
        return rtrim(rtrim(number_format((float) $v, 2, '.', ''), '0'), '.') ?: '0';
    }

    private static function rule($v): ?string
    {
        return in_array($v, ['NEEDS', 'WANTS', 'SAVINGS'], true) ? $v : null;
    }

    private static function cleanItems(array $items, callable $bad): array
    {
        return array_map(function ($i) use ($bad) {
            if (!is_array($i) || !is_numeric($i['qty'] ?? 1) || !is_numeric($i['rate'] ?? 0)) throw $bad('an item is not valid');
            return ['description' => mb_substr((string) ($i['description'] ?? ''), 0, 500), 'period' => mb_substr((string) ($i['period'] ?? ''), 0, 100),
                'qty' => (float) ($i['qty'] ?? 1), 'rate' => (float) ($i['rate'] ?? 0)];
        }, array_values($items));
    }

    /**
     * Validate a Firestore document and return the MySQL columns to write.
     * entries -> ['ec' => columns, 'hc' => null|columns]; transfers -> ['out' => columns, 'in' => columns]; others -> columns
     * (budgets -> ['date', 'lines' => [categoryRowId => amount]]).
     * $ref(collection, docId) gives the MySQL row id of a referenced doc (category, lot trade, schedule) or null;
     * $accounts = config('finance.handcash_rules'); $symbols = stock symbols that exist. Throws BadDocument.
     */
    public static function toRow(string $collection, string $docId, array $d, array $accounts, callable $ref, array $symbols = []): array
    {
        $bad = fn (string $why) => new BadDocument("$collection/$docId: $why");
        $date = fn ($k) => self::isDate($d[$k] ?? null);
        switch ($collection) {
            case 'entries':
                if ($e = self::invalid('entry', $d, $accounts)) throw $bad($e);
                if (($cid = $ref('categories', (string) $d['categoryId'])) === null) throw $bad('category does not exist');
                if (!self::optText($d['client'] ?? null, 120)) throw $bad('invalid client');
                $ec = ['name' => trim($d['name']), 'date' => $d['date'], 'category_id' => $cid, 'types' => $d['type'], 'rules' => self::rule($d['rule'] ?? null),
                    'amount' => self::amount($d['amount']), 'client' => ($d['client'] ?? '') === '' ? null : $d['client']];
                $hc = ($d['account'] ?? null) === null ? null : ['name' => $ec['name'], 'date' => $d['date'], 'amount' => $ec['amount'], 'types' => $d['cashType'], 'rules' => $d['account']];
                return ['ec' => $ec, 'hc' => $hc];
            case 'transfers':
                if ($e = self::invalid('transfer', $d, $accounts)) throw $bad($e);
                $c = ['name' => trim($d['name']), 'date' => $d['date'], 'amount' => self::amount($d['amount'])];
                return ['out' => $c + ['types' => 'WIDROWS', 'rules' => $d['from']], 'in' => $c + ['types' => 'SAVE', 'rules' => $d['to']]];
            case 'cash':
                if ($e = self::invalid('cash', $d, $accounts)) throw $bad($e);
                return ['name' => trim($d['name']), 'date' => $d['date'], 'amount' => self::amount($d['amount']), 'types' => $d['type'], 'rules' => $d['account']];
            case 'categories':
                $mb = $d['monthlyBudget'] ?? null;
                if (!self::text($d['name'] ?? null, 191) || !in_array($d['type'] ?? null, ['INCOME', 'EXPENSE'], true) || ($mb !== null && !self::num($mb))) throw $bad('invalid name, type or monthly budget');
                return ['name' => trim($d['name']), 'types' => $d['type'], 'rules' => self::rule($d['rule'] ?? null), 'monthly_budget' => $mb !== null && $mb > 0 ? $mb : null];
            case 'budgets':
                if (!self::isDate($docId) || ($d['date'] ?? null) !== $docId || !is_array($d['lines'] ?? null)) throw $bad('invalid budget');
                $lines = [];
                foreach ($d['lines'] as $cat => $v) {
                    if (!self::num($v, 1e10)) throw $bad('invalid budget amount');
                    if ($v <= 0) continue;
                    if (($cid = $ref('categories', (string) $cat)) === null) throw $bad('budget category does not exist');
                    $lines[$cid] = round((float) $v, 2);
                }
                return ['date' => $docId, 'lines' => $lines];
            case 'stockSymbols':
                if (!preg_match('/^[A-Z0-9][A-Z0-9._&()-]{0,31}$/', $docId) || ($d['symbol'] ?? null) !== $docId || !in_array($d['category'] ?? null, ['A', 'B', 'G', 'N', 'Z'], true)
                    || !self::optText($d['company'] ?? null, 191) || !self::optPos($d['price'] ?? null) || !self::optPos($d['prevClose'] ?? null) || !self::optDate($d['priceDate'] ?? null)) throw $bad('fails the symbol rules');
                return ['symbol' => $docId, 'company' => $d['company'] ?? null, 'category' => $d['category'], 'price' => $d['price'] ?? null, 'prev_close' => $d['prevClose'] ?? null, 'price_date' => $d['priceDate'] ?? null];
            case 'stockTrades':
                if (!$date('date') || !in_array($d['side'] ?? null, ['Buy', 'Sell'], true) || !in_array($d['market'] ?? null, ['Public', 'Spot'], true) || !is_int($d['qty'] ?? null) || $d['qty'] < 1 || $d['qty'] > 999999999
                    || ($d['rate'] ?? null) === null || !self::optPos($d['rate']) || !self::num($d['commission'] ?? null) || !self::optText($d['note'] ?? null, 191) || !is_string($d['symbol'] ?? null)) throw $bad('fails the trade rules');
                if (!in_array($d['symbol'], $symbols, true)) throw $bad('symbol has no stock_symbols row');
                $lot = null;
                if (($d['lotId'] ?? null) !== null && ($lot = $ref('stockTrades', (string) $d['lotId'])) === null) throw $bad('lot is not a known trade');
                return ['date' => $d['date'], 'side' => $d['side'], 'symbol' => $d['symbol'], 'market' => $d['market'], 'qty' => $d['qty'], 'rate' => $d['rate'], 'commission' => $d['commission'], 'note' => $d['note'] ?? null, 'lot_id' => $lot];
            case 'stockCash':
                if (!$date('date') || !in_array($d['type'] ?? null, self::CASH_TYPES, true) || !self::num($d['cashIn'] ?? null) || !self::num($d['cashOut'] ?? null) || !self::optText($d['particulars'] ?? null, 191)) throw $bad('fails the cash rules');
                return ['date' => $d['date'], 'type' => $d['type'], 'particulars' => $d['particulars'] ?? null, 'cash_in' => $d['cashIn'], 'cash_out' => $d['cashOut']];
            case 'stockDividends':
                if (!self::text($d['symbol'] ?? null, 32) || !self::optText($d['boAccount'] ?? null, 191) || !self::optDate($d['recordDate'] ?? null) || !self::optDate($d['receivedDate'] ?? null) || !self::num($d['gross'] ?? null)
                    || !self::num($d['tax'] ?? null) || !(is_int($d['net'] ?? null) || is_float($d['net'] ?? null)) || !in_array($d['status'] ?? null, ['Received', 'Receivable'], true)
                    || !(($d['percent'] ?? null) === null || self::num($d['percent'], 1e5)) || !(($d['qty'] ?? null) === null || (is_int($d['qty']) && $d['qty'] >= 0))) throw $bad('fails the dividend rules');
                return ['symbol' => $d['symbol'], 'bo_account' => $d['boAccount'] ?? null, 'record_date' => $d['recordDate'] ?? null, 'percent' => $d['percent'] ?? null, 'qty' => $d['qty'] ?? null,
                    'gross' => $d['gross'], 'tax' => $d['tax'], 'net' => $d['net'], 'received_date' => $d['receivedDate'] ?? null, 'status' => $d['status']];
            case 'ventureInvoices':
                if (!in_array($d['venture'] ?? null, ['freelance', 'augusta'], true) || !in_array($d['type'] ?? null, ['Invoice', 'Bill', 'Cash memo'], true) || !self::text($d['number'] ?? null, 32) || !self::text($d['client'] ?? null, 120)
                    || !self::optText($d['billTo'] ?? null, 1000) || !$date('date') || !self::optDate($d['dueDate'] ?? null) || !self::num($d['total'] ?? null) || !self::optText($d['notes'] ?? null, 2000)
                    || !is_array($d['items'] ?? null) || count($d['items']) > 200 || !is_array($d['payments'] ?? []) || count($d['payments'] ?? []) > 500) throw $bad('fails the invoice rules');
                $sch = null;
                if (($d['scheduleId'] ?? null) !== null && ($sch = $ref('ventureSchedules', (string) $d['scheduleId'])) === null) throw $bad('unknown schedule');
                return ['venture' => $d['venture'], 'type' => $d['type'], 'number' => $d['number'], 'client' => $d['client'], 'bill_to' => $d['billTo'] ?? null, 'date' => $d['date'], 'due_date' => $d['dueDate'] ?? null,
                    'items' => self::cleanItems($d['items'], $bad), 'total' => $d['total'], 'notes' => $d['notes'] ?? null, 'schedule_id' => $sch];
            case 'ventureSchedules':
                if (!in_array($d['venture'] ?? null, ['freelance', 'augusta'], true) || !self::text($d['client'] ?? null, 120) || !self::optText($d['billTo'] ?? null, 1000) || !self::text($d['title'] ?? null, 191)
                    || !is_array($d['items'] ?? null) || count($d['items']) > 200 || !is_int($d['everyMonths'] ?? null) || $d['everyMonths'] < 1 || $d['everyMonths'] > 60 || !$date('nextDue')
                    || !is_int($d['remindDays'] ?? null) || $d['remindDays'] < 0 || $d['remindDays'] > 120 || !is_bool($d['isActive'] ?? null)) throw $bad('fails the schedule rules');
                return ['venture' => $d['venture'], 'client' => $d['client'], 'bill_to' => $d['billTo'] ?? null, 'title' => $d['title'], 'items' => self::cleanItems($d['items'], $bad), 'every_months' => $d['everyMonths'],
                    'next_due' => $d['nextDue'], 'remind_days' => $d['remindDays'], 'is_active' => $d['isActive']];
            case 'recurring':
                $kind = $d['kind'] ?? null;
                $cid = null;
                if (!in_array($kind, ['income', 'transfer'], true) || !self::text($d['name'] ?? null, 191) || !(is_int($d['amount'] ?? null) || is_float($d['amount'] ?? null)) || !($d['amount'] > 0 && $d['amount'] < 1e11)
                    || !is_int($d['dayOfMonth'] ?? null) || $d['dayOfMonth'] < 1 || $d['dayOfMonth'] > 31 || !$date('startDate') || !self::optDate($d['endDate'] ?? null) || !self::optDate($d['nextRunOn'] ?? null)
                    || !self::optDate($d['lastRunOn'] ?? null) || !is_bool($d['isActive'] ?? null)) throw $bad('fails the recurring rules');
                if ($kind === 'transfer') {
                    $f = $d['fromAccount'] ?? null;
                    $t = $d['toAccount'] ?? null;
                    if (!is_string($f) || !is_string($t) || !isset($accounts[$f], $accounts[$t]) || $f === $t) throw $bad('invalid transfer accounts');
                } elseif (($d['categoryId'] ?? null) === null || ($cid = $ref('categories', (string) $d['categoryId'])) === null) {
                    throw $bad('category does not exist');
                }
                return ['kind' => $kind, 'name' => $d['name'], 'category_id' => $cid, 'from_account' => $kind === 'transfer' ? $d['fromAccount'] : null, 'to_account' => $kind === 'transfer' ? $d['toAccount'] : null,
                    'amount' => $d['amount'], 'day_of_month' => $d['dayOfMonth'], 'start_date' => $d['startDate'], 'end_date' => $d['endDate'] ?? null, 'next_run_on' => $d['nextRunOn'] ?? null,
                    'last_run_on' => $d['lastRunOn'] ?? null, 'is_active' => $d['isActive']];
            case 'buddyMemories':
                if (!in_array($d['kind'] ?? null, ['fact', 'alias'], true) || !self::text($d['value'] ?? null, 500) || !self::optText($d['term'] ?? null, 191)) throw $bad('fails the memory rules');
                $v = $d['value'];
                if ($d['kind'] === 'alias') {
                    if (($c = $ref('categories', $v)) === null) throw $bad('alias category does not exist');
                    $v = (string) $c;
                }
                return ['kind' => $d['kind'], 'term' => $d['term'] ?? null, 'value' => $v];
        }
        throw $bad('not a synced collection');
    }
}
