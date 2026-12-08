<?php

namespace App\Services\Firestore;

use App\Console\Commands\FirestoreExport;
use App\Models\BuddyMemory;
use App\Models\Category;
use App\Models\ExpenseCalculation;
use App\Models\HandCash;
use App\Models\ProjectedExpense;
use App\Models\RecurringTransaction;
use App\Models\StockCash;
use App\Models\StockDividend;
use App\Models\StockSymbol;
use App\Models\StockTrade;
use App\Models\User;
use App\Models\VentureInvoice;
use App\Models\VentureSchedule;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Two-way sync with Firestore, see firebase-app/SYNC.md.
 * Push: Eloquent events -> firestore_outbox -> document + month-summary increments in one commit.
 * Pull: users/{uid}/changes -> validated -> MySQL (inside a transaction, with $applying set so nothing echoes back).
 */
class Sync
{
    /** True while pulled changes are applied: observers then enqueue nothing. */
    public static bool $applying = false;
    /** True when this request enqueued something (the terminating middleware pushes). */
    public static bool $dirty = false;

    private const NOT_SPENDING = 34;
    private const MAX_ATTEMPTS = 5;
    /** Eloquent model => collection (documents of one model share a collection). */
    public const MODELS = [
        ExpenseCalculation::class => 'entries', HandCash::class => 'cash', Category::class => 'categories', ProjectedExpense::class => 'budgets', StockTrade::class => 'stockTrades',
        StockCash::class => 'stockCash', StockDividend::class => 'stockDividends', StockSymbol::class => 'stockSymbols', VentureInvoice::class => 'ventureInvoices',
        VentureSchedule::class => 'ventureSchedules', RecurringTransaction::class => 'recurring', BuddyMemory::class => 'buddyMemories',
    ];
    /** Pull order: documents others point at first (categories before entries, entries before invoice payments). */
    public const RANK = ['categories' => 0, 'stockSymbols' => 0, 'ventureSchedules' => 1, 'entries' => 2, 'transfers' => 2, 'cash' => 2, 'stockTrades' => 2, 'stockCash' => 2,
        'stockDividends' => 2, 'ventureInvoices' => 3, 'recurring' => 3, 'budgets' => 3, 'buddyMemories' => 3];

    // ================= state =================

    public static function state(string $key, ?string $value = null)
    {
        if (func_num_args() === 1) return DB::table('firestore_sync_state')->where('key', $key)->value('value');
        DB::table('firestore_sync_state')->updateOrInsert(['key' => $key], ['value' => $value, 'updated_at' => now()]);
        return $value;
    }

    public static function pending(): int
    {
        try {
            return DB::table('firestore_outbox')->where('attempts', '<', self::MAX_ATTEMPTS)->count();
        } catch (\Throwable $e) {
            return 0;
        }
    }

    // ================= enqueue (model observers) =================

    /** Never throws: a sync problem must not stop a save. */
    public static function observe(Model $m, string $op): void
    {
        if (self::$applying) return;
        try {
            $docs = self::targets($m);
            foreach (array_unique($docs) as $doc) {
                DB::table('firestore_outbox')->insert(['model' => class_basename($m), 'model_id' => (int) $m->getKey(), 'op' => $op, 'doc' => $doc, 'created_at' => now()]);
            }
            self::$dirty = self::$dirty || $docs;
        } catch (\Throwable $e) {
            Log::warning('Firestore outbox: ' . class_basename($e));
        }
    }

    /** Budget documents (by date) that bulk writes touched; bulk insert/delete skip model events. */
    public static function enqueueBudgetDates(iterable $dates): void
    {
        if (self::$applying) return;
        try {
            foreach (array_unique(array_map(fn ($d) => substr((string) $d, 0, 10), is_array($dates) ? $dates : iterator_to_array($dates))) as $d) {
                if (Mapper::isDate($d)) DB::table('firestore_outbox')->insert(['model' => 'ProjectedExpense', 'model_id' => 0, 'op' => 'updated', 'doc' => "budgets/$d", 'created_at' => now()]);
                self::$dirty = true;
            }
        } catch (\Throwable $e) {
            Log::warning('Firestore outbox: ' . class_basename($e));
        }
    }

    /** "collection/docId" the change of this model row lands on (from its attributes only: a deleted row is gone later). @return string[] */
    public static function targets(Model $m): array
    {
        $a = $m->getAttributes();
        $id = (int) ($a['id'] ?? 0);
        switch (self::MODELS[get_class($m)] ?? null) {
            case 'entries':
                $out = ["entries/" . Mapper::docId('entries', $id)];
                foreach (array_filter([$a['invoice_id'] ?? null, $m->getOriginal('invoice_id')]) as $inv) $out[] = 'ventureInvoices/' . Mapper::docId('ventureInvoices', (int) $inv);
                return $out;
            case 'cash':
                if (!empty($a['expense_calculation_id'])) return ['entries/' . Mapper::docId('entries', (int) $a['expense_calculation_id'])];
                if (!empty($a['transfer_pair_id'])) return ['transfers/t' . min($id, (int) $a['transfer_pair_id'])];
                return ["cash/h$id"];
            case 'budgets':
                return array_values(array_unique(array_map(fn ($d) => 'budgets/' . substr((string) $d, 0, 10), array_filter([$a['date'] ?? null, $m->getOriginal('date')]))));
            case 'stockSymbols':
                return array_values(array_unique(array_map(fn ($s) => 'stockSymbols/' . strtoupper((string) $s), array_filter([$a['symbol'] ?? null, $m->getOriginal('symbol')]))));
            case null:
                return [];
            case 'categories':
                return ["categories/$id"];
            default:
                $c = self::MODELS[get_class($m)];
                return ["$c/" . Mapper::docId($c, $id)];
        }
    }

    // ================= links (random web ids <-> MySQL rows) =================

    private static array $linkMemo = [];

    public static function forgetMemo(): void
    {
        self::$linkMemo = [];
    }

    /** Doc id for a row: its recorded link, else the deterministic id. */
    public static function docFor(string $collection, int $row): string
    {
        $table = Mapper::COLLECTIONS[$collection][0];
        if (!isset(self::$linkMemo[$collection])) {
            self::$linkMemo[$collection] = DB::table('firestore_links')->where('collection', $collection)->pluck('doc_id', 'row_id')->all();
        }
        return self::$linkMemo[$collection][$row] ?? Mapper::docId($collection, $row);
    }

    /** MySQL row id of a doc: recorded link, else deterministic id; null when the row does not exist. */
    public static function rowFor(string $collection, string $doc): ?int
    {
        [$table] = Mapper::COLLECTIONS[$collection];
        $row = DB::table('firestore_links')->where('collection', $collection)->where('doc_id', $doc)->value('row_id');
        $row = $row !== null ? (int) $row : Mapper::rowId($collection, $doc);
        if ($row === null) return null;
        return DB::table($table)->where('id', $row)->exists() ? $row : null;
    }

    public static function link(string $collection, string $doc, int $row): void
    {
        if (Mapper::docId($collection, $row) === $doc) return;
        DB::table('firestore_links')->updateOrInsert(['collection' => $collection, 'doc_id' => $doc], ['table' => Mapper::COLLECTIONS[$collection][0], 'row_id' => $row]);
        unset(self::$linkMemo[$collection]);
    }

    public static function unlink(string $collection, string $doc): void
    {
        DB::table('firestore_links')->where('collection', $collection)->where('doc_id', $doc)->delete();
        unset(self::$linkMemo[$collection]);
    }

    private static function arr($row): ?array
    {
        return $row === null ? null : (array) $row;
    }

    private static function accounts(): array
    {
        return (array) config('finance.handcash_rules');
    }

    private static function ownerId(): ?int
    {
        return auth()->id() ?? (User::orderBy('id')->value('id'));
    }

    // ================= push =================

    /** The Firestore document MySQL says should exist for a target, or null when it should not. @return array|null fields */
    public static function desired(string $c, string $doc): ?array
    {
        $accounts = self::accounts();
        $cat = fn (int $id) => self::docFor('categories', $id);
        $ref = fn ($coll, $id) => self::docFor($coll, $id);
        if ($c === 'budgets') {
            $rows = DB::table('projected_expenses')->whereRaw('DATE(date) = ?', [$doc])->get()->map(fn ($r) => (array) $r)->all();
            return Mapper::budget($doc, $rows, $cat);
        }
        if ($c === 'stockSymbols') {
            $r = self::arr(DB::table('stock_symbols')->where('symbol', $doc)->first());
            return $r ? Mapper::legacy($c, $r)['data'] : null;
        }
        $row = self::rowFor($c, $doc);
        if ($row === null) return null;
        $r = self::arr(DB::table(Mapper::COLLECTIONS[$c][0])->find($row));
        switch ($c) {
            case 'entries':
                return Mapper::entry($r, DB::table('hand_cashes')->where('expense_calculation_id', $row)->orderBy('id')->get()->map(fn ($x) => (array) $x)->all(), $accounts, $cat)['data'];
            case 'transfers':
            case 'cash':
                if (!empty($r['expense_calculation_id']) && DB::table('expense_calculations')->where('id', $r['expense_calculation_id'])->exists()) return null; // folded into its entry
                $pair = !empty($r['transfer_pair_id']) ? self::arr(DB::table('hand_cashes')->find($r['transfer_pair_id'])) : null;
                if ($c === 'cash' && $pair) return null; // it is half of a transfer document
                if ($c === 'transfers' && !$pair) throw new BadDocument("$c/$doc: transfer half is missing");
                if ($c === 'transfers' && $pair['id'] < $r['id']) throw new BadDocument("$c/$doc: points at the larger half");
                return Mapper::cash($r, $pair, $accounts)['data'];
            case 'categories':
                return Mapper::category($r);
            case 'ventureInvoices':
                $ecs = DB::table('expense_calculations')->where('invoice_id', $row)->get()->map(fn ($x) => (array) $x)->all();
                $hcs = $ecs ? DB::table('hand_cashes')->whereIn('expense_calculation_id', array_column($ecs, 'id'))->get()->map(fn ($x) => (array) $x)->all() : [];
                $pays = array_map(fn ($p) => ['entry_id' => self::docFor('entries', (int) substr($p['entry_id'], 1))] + $p, FirestoreExport::venturePayments($ecs, $hcs));
                return Mapper::legacy($c, $r, $ref, $pays)['data'];
            default:
                return Mapper::legacy($c, $r, $ref)['data'];
        }
    }

    /** Settings: kinds with month summaries. */
    private const KIND = ['entries' => 'entry', 'transfers' => 'transfer', 'cash' => 'cash'];

    /**
     * Send the outbox. Reads the current documents (1 read per document), then one commit per 100 documents:
     * the writes plus month-summary increments. A commit rejected as a whole is retried document by document.
     * @return array{pushed: int, failed: int}
     */
    public static function push(Client $client): array
    {
        self::forgetMemo();
        $rows = DB::table('firestore_outbox')->where('attempts', '<', self::MAX_ATTEMPTS)->whereNotNull('doc')->orderBy('id')->limit(1000)->get();
        $byDoc = [];
        foreach ($rows as $r) $byDoc[$r->doc][] = $r->id;
        $res = ['pushed' => 0, 'failed' => 0];
        foreach (array_chunk(array_keys($byDoc), 100) as $chunk) {
            $plan = [];
            foreach ($chunk as $target) {
                [$c, $doc] = explode('/', $target, 2);
                try {
                    // A row made from the web keeps its random doc id (firestore_links).
                    $rid = Mapper::COLLECTIONS[$c][1] !== null ? Mapper::rowId($c, $doc) : null;
                    if ($rid !== null) $doc = self::docFor($c, $rid);
                    $plan[$target] = ['c' => $c, 'doc' => $doc, 'after' => self::desired($c, $doc)];
                } catch (BadDocument $e) {
                    self::fail($byDoc[$target], $e->getMessage());
                    $res['failed']++;
                }
            }
            foreach ($plan as &$p) $p['path'] = $p['c'] . '/' . $p['doc'];
            unset($p);
            $current = $plan ? $client->batchGet(array_column($plan, 'path')) : [];
            $work = [];
            foreach ($plan as $t => $p) {
                $before = $current[$p['path']] ?? null;
                if ($p['after'] === null && $before === null) { self::done($byDoc[$t]); continue; }
                if ($p['after'] !== null && $before !== null && self::same($p['after'], $before['data'])) { self::done($byDoc[$t]); continue; }
                $work[$t] = $p + ['before' => $before];
            }
            if (!$work) continue;
            try {
                self::commitWork($client, $work);
                foreach ($work as $t => $p) { self::done($byDoc[$t]); $res['pushed']++; }
            } catch (FirestoreException $e) {
                if (count($work) === 1) {
                    $t = array_key_first($work);
                    self::fail($byDoc[$t], $e->getMessage());
                    $res['failed']++;
                    continue;
                }
                foreach ($work as $t => $p) { // isolate the document Firestore refused
                    try {
                        self::commitWork($client, [$t => $p]);
                        self::done($byDoc[$t]);
                        $res['pushed']++;
                    } catch (FirestoreException $e2) {
                        self::fail($byDoc[$t], $e2->getMessage());
                        $res['failed']++;
                    }
                }
            }
        }
        self::state('last_push_at', now()->toDateTimeString());
        return $res;
    }

    private static function commitWork(Client $client, array $work): void
    {
        $writes = [];
        $months = [];
        foreach ($work as $p) {
            $pre = $p['before']['updateTime'] ?? 'missing';
            if ($p['after'] === null) $writes[] = ['delete' => $p['path'], 'precondition' => $pre];
            else $writes[] = ['set' => $p['path'], 'fields' => $p['after'], 'precondition' => $pre];
            if ($kind = self::KIND[$p['c']] ?? null) $months[] = Months::change($kind, $p['before']['data'] ?? null, $p['after']);
        }
        foreach (Months::merge(...$months) as $ym => $paths) $writes[] = ['increments' => $paths, 'path' => "months/$ym"];
        $client->commit($writes);
        foreach ($work as $p) if ($p['after'] === null) self::unlink($p['c'], $p['doc']);
    }

    private static function done(array $ids): void
    {
        DB::table('firestore_outbox')->whereIn('id', $ids)->delete();
    }

    private static function fail(array $ids, string $why): void
    {
        DB::table('firestore_outbox')->whereIn('id', $ids)->increment('attempts');
        Log::warning('Firestore push failed: ' . mb_substr($why, 0, 300));
    }

    /** Equal documents: null and missing alike, numbers compared to 4 decimals. */
    public static function same(array $a, array $b): bool
    {
        return json_encode(self::norm($a)) === json_encode(self::norm($b));
    }

    private static function norm($v)
    {
        if (is_array($v)) {
            $list = $v === [] || array_keys($v) === range(0, count($v) - 1);
            $v = array_map([self::class, 'norm'], $v);
            if ($list) return $v;
            $v = array_filter($v, fn ($x) => $x !== null);
            ksort($v);
            return $v;
        }
        return is_int($v) || is_float($v) ? round((float) $v, 4) : $v;
    }

    /** Rows changed since the last push by raw DB writes (no model events): queued by updated_at. First run only sets the mark. */
    public static function scan(): int
    {
        $since = self::state('last_push_at');
        $n = 0;
        if ($since === null) return 0;
        $since = \Carbon\Carbon::parse($since)->subSeconds(3)->toDateTimeString();
        foreach (array_keys(self::MODELS) as $class) {
            try {
                foreach ($class::where('updated_at', '>', $since)->limit(2000)->get() as $m) {
                    foreach (self::targets($m) as $doc) {
                        if (!DB::table('firestore_outbox')->where('doc', $doc)->exists()) {
                            DB::table('firestore_outbox')->insert(['model' => class_basename($m), 'model_id' => (int) $m->getKey(), 'op' => 'updated', 'doc' => $doc, 'created_at' => now()]);
                            $n++;
                        }
                    }
                }
            } catch (\Throwable $e) {
                Log::warning('Firestore scan: ' . class_basename($e));
            }
        }
        return $n;
    }

    // ================= pull =================

    /** @return array{applied: int, skipped: int, failed: int} */
    public static function pull(Client $client): array
    {
        self::forgetMemo();
        $res = ['applied' => 0, 'skipped' => 0, 'failed' => 0];
        for ($round = 0; $round < 5; $round++) {
            $log = $client->changes(300);
            $groups = [];
            $change = [];
            foreach ($log as $x) {
                $c = $x['c'] ?? null;
                $d = $x['d'] ?? null;
                if (($x['by'] ?? '') === 'pc') continue;
                if (!is_string($c) || !is_string($d) || $d === '' || str_contains($d, '/') || !isset(Mapper::COLLECTIONS[$c]) || $c === 'budgets' && !Mapper::isDate($d)) {
                    $res['skipped']++;
                    Log::warning('Firestore pull: skipped a change with an unknown collection or id');
                    $change[] = $x['id'];
                    continue;
                }
                $groups["$c/$d"]['ids'][] = $x['id'];
                $groups["$c/$d"]['c'] = $c;
                $groups["$c/$d"]['d'] = $d;
            }
            uasort($groups, fn ($a, $b) => self::RANK[$a['c']] <=> self::RANK[$b['c']]);
            $docs = $groups ? $client->batchGet(array_keys($groups)) : [];
            $dates = [];
            foreach ($groups as $path => $g) {
                try {
                    self::$applying = true;
                    DB::transaction(fn () => self::apply($g['c'], $g['d'], $docs[$path]['data'] ?? null));
                    $res['applied']++;
                    $change = array_merge($change, $g['ids']);
                    $dates[] = substr((string) ($docs[$path]['data']['date'] ?? ''), 0, 10);
                    Log::info("Firestore pull: applied $path");
                } catch (BadDocument $e) {
                    $res['skipped']++;
                    $change = array_merge($change, $g['ids']); // will not become valid by waiting
                    Log::warning('Firestore pull: skipped, ' . mb_substr($e->getMessage(), 0, 300));
                } catch (\Throwable $e) {
                    $res['failed']++;
                    Log::warning("Firestore pull: $path not applied (" . class_basename($e) . '), kept for the next sync');
                } finally {
                    self::$applying = false;
                }
            }
            self::forgetMemo();
            if ($change) {
                foreach (array_chunk($change, 400) as $ids) {
                    try {
                        $client->commit(array_map(fn ($id) => ['delete' => "changes/$id"], $ids));
                    } catch (FirestoreException $e) {
                        Log::warning('Firestore pull: could not delete change notes (' . $e->getMessage() . '); they re-apply harmlessly');
                    }
                }
            }
            if ($res['applied']) ExpenseCalculation::flushReportCaches(array_filter($dates));
            if (count($log) < 300) break;
        }
        self::state('last_pull_at', now()->toDateTimeString());
        return $res;
    }

    private static function ref(string $collection, string $doc): ?int
    {
        return self::rowFor($collection, $doc);
    }

    /** Apply the current state of one document ($data null = deleted). Runs inside a transaction. */
    public static function apply(string $c, string $d, ?array $data): void
    {
        $accounts = self::accounts();
        $ref = fn ($coll, $doc) => self::ref($coll, (string) $doc);
        $user = self::ownerId();
        $row = $c === 'stockSymbols' ? null : self::rowFor($c, $d);

        if ($c === 'budgets') {
            self::applyBudget($d, Mapper::toRow('budgets', $d, $data ?? ['date' => $d, 'lines' => []], $accounts, $ref), $user);
            return;
        }
        if ($c === 'entries') {
            $ec = $row ? ExpenseCalculation::find($row) : null;
            if ($data === null) {
                if ($ec) { HandCash::where('expense_calculation_id', $ec->id)->delete(); $ec->delete(); }
                self::unlink($c, $d);
                return;
            }
            $r = Mapper::toRow($c, $d, $data, $accounts, $ref);
            $ec ??= new ExpenseCalculation(['user_id' => $user]);
            $ec->forceFill($r['ec'])->save();
            self::link($c, $d, $ec->id);
            $hcs = HandCash::where('expense_calculation_id', $ec->id)->orderBy('id')->get();
            if ($r['hc'] === null) { foreach ($hcs as $h) $h->delete(); return; }
            $h = $hcs->shift() ?? new HandCash(['user_id' => $user, 'expense_calculation_id' => $ec->id]);
            $h->forceFill($r['hc'])->save();
            foreach ($hcs as $extra) $extra->delete();
            return;
        }
        if ($c === 'transfers') {
            $h = $row ? HandCash::find($row) : null;
            $p = $h && $h->transfer_pair_id ? HandCash::find($h->transfer_pair_id) : null;
            if ($data === null) {
                if ($h) { $p?->delete(); $h->delete(); }
                self::unlink($c, $d);
                return;
            }
            $r = Mapper::toRow($c, $d, $data, $accounts, $ref);
            if ($h && !$p) throw new BadDocument("transfers/$d: its row has no pair");
            if ($h) {
                [$out, $in] = $h->types === 'WIDROWS' ? [$h, $p] : [$p, $h];
            } else {
                $out = new HandCash(['user_id' => $user]);
                $in = new HandCash(['user_id' => $user]);
            }
            $out->forceFill($r['out'])->save();
            $in->forceFill($r['in'])->save();
            DB::table('hand_cashes')->where('id', $out->id)->update(['transfer_pair_id' => $in->id]);
            DB::table('hand_cashes')->where('id', $in->id)->update(['transfer_pair_id' => $out->id]);
            self::link($c, $d, min($out->id, $in->id));
            return;
        }

        $modelOf = ['cash' => HandCash::class, 'categories' => Category::class, 'stockSymbols' => StockSymbol::class, 'stockTrades' => StockTrade::class, 'stockCash' => StockCash::class,
            'stockDividends' => StockDividend::class, 'ventureInvoices' => VentureInvoice::class, 'ventureSchedules' => VentureSchedule::class, 'recurring' => RecurringTransaction::class,
            'buddyMemories' => BuddyMemory::class];
        $class = $modelOf[$c];
        $m = $c === 'stockSymbols' ? $class::where('symbol', $d)->first() : ($row ? $class::find($row) : null);
        if ($data === null) {
            if ($m) {
                if ($c === 'categories' && (ExpenseCalculation::where('category_id', $m->id)->exists() || RecurringTransaction::where('category_id', $m->id)->exists())) {
                    throw new BadDocument("categories/$d: deleted on the web but still used by rows here; kept");
                }
                $m->delete();
            }
            self::unlink($c, $d);
            return;
        }
        $symbols = $c === 'stockTrades' ? StockSymbol::pluck('symbol')->all() : [];
        $r = Mapper::toRow($c, $d, $data, $accounts, $ref, $symbols);
        if ($c === 'ventureInvoices') $r['items'] = $r['items'] ?? [];
        if ($c === 'cash') {
            if ($m && ($m->expense_calculation_id || $m->transfer_pair_id)) throw new BadDocument("cash/$d: that row is part of an entry or transfer here");
        }
        $m ??= new $class(in_array($c, ['stockSymbols', 'categories']) ? ($c === 'categories' ? ['user_id' => $user] : []) : ['user_id' => $user]);
        $m->forceFill($r)->save();
        if ($c !== 'stockSymbols') self::link($c, $d, $m->id);
        if ($c === 'ventureInvoices') {
            foreach ((array) ($data['payments'] ?? []) as $p) {
                $eid = is_array($p) && is_string($p['entryId'] ?? null) ? self::rowFor('entries', $p['entryId']) : null;
                if ($eid) DB::table('expense_calculations')->where('id', $eid)->update(['invoice_id' => $m->id]);
            }
        }
    }

    /** projected_expenses of one date become exactly $r['lines'] (category 34 rows are not part of budgets and stay). */
    private static function applyBudget(string $date, array $r, ?int $user): void
    {
        $q = fn () => DB::table('projected_expenses')->whereRaw('DATE(date) = ?', [$date]);
        $now = Mapper::budget($date, $q()->get()->map(fn ($x) => (array) $x)->all(), fn ($id) => (string) $id)['lines'] ?? [];
        $want = [];
        foreach ($r['lines'] as $cat => $v) $want[(string) $cat] = $v;
        ksort($now);
        ksort($want);
        if ($now == $want) return;
        $q()->where(fn ($x) => $x->whereNull('category_id')->orWhere('category_id', '<>', self::NOT_SPENDING))->delete();
        $rows = [];
        foreach ($want as $cat => $v) $rows[] = ['category_id' => (int) $cat, 'date' => $date, 'amount' => (string) $v, 'user_id' => $user, 'created_at' => now(), 'updated_at' => now()];
        if ($rows) ProjectedExpense::insert($rows);
        \App\Services\FinancialAnalyticsService::forgetAll();
        \App\Services\FinancialAnalysisService::forgetAll();
    }

    // ================= one cycle =================

    /**
     * Pull, then push (the PC's change wins a conflict), then note the time in settings/main.pcSyncedAt.
     * @return array{ok: bool, skipped?: string, error?: string, pulled?: array, pushed?: array, pending?: int, at: string}
     */
    public static function cycle(bool $force = true): array
    {
        $now = now()->toDateTimeString();
        $client = Client::fromConfig();
        if ($m = $client->missing()) return ['ok' => false, 'skipped' => 'Firestore sync is not set up: add ' . implode(', ', $m) . ' to .env.', 'at' => $now];
        if (!$force && !Cache::add('firestore:cycle', 1, 10)) return ['ok' => true, 'throttled' => true, 'pending' => self::pending(), 'at' => $now];
        $lock = Cache::lock('firestore:sync', 180);
        if (!$lock->get()) return ['ok' => true, 'busy' => true, 'pending' => self::pending(), 'at' => $now];
        try {
            $pulled = self::pull($client);
            if (self::state('last_push_at') === null) self::state('last_push_at', $now);
            self::scan();
            $pushed = self::push($client);
            $last = self::state('last_note_at');
            if ($pulled['applied'] || $pushed['pushed'] || !$last || now()->diffInSeconds(\Carbon\Carbon::parse($last)) >= 120) {
                $client->commit([['merge' => 'settings/main', 'fields' => ['pcSyncedAt' => new \DateTimeImmutable()]]]);
                self::state('last_note_at', $now);
            }
            self::state('last_error', null);
            return ['ok' => true, 'pulled' => $pulled, 'pushed' => $pushed, 'pending' => self::pending(), 'at' => $now];
        } catch (\Throwable $e) {
            $msg = $e instanceof FirestoreException ? $e->getMessage() : 'Sync failed (' . class_basename($e) . '), see the log.';
            self::state('last_error', $msg);
            Log::warning('Firestore sync: ' . $msg);
            return ['ok' => false, 'error' => $msg, 'pending' => self::pending(), 'at' => $now];
        } finally {
            $lock->release();
        }
    }

    /** After a request that enqueued something: push only (no pull), quietly, and back off for a minute after a network failure. */
    public static function pushQuietly(): void
    {
        $client = Client::fromConfig();
        if (!$client->configured() || Cache::has('firestore:backoff')) return;
        $lock = Cache::lock('firestore:sync', 180);
        if (!$lock->get()) return;
        try {
            self::push($client);
        } catch (\Throwable $e) {
            Cache::put('firestore:backoff', 1, 60);
            Log::info('Firestore push postponed: ' . class_basename($e));
        } finally {
            $lock->release();
        }
    }
}
