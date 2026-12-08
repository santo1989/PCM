<?php

namespace App\Services\Firestore;

use App\Console\Commands\FirestoreExport;
use Illuminate\Support\Facades\DB;

/**
 * Compares every synced document on both sides (reads ALL Firestore documents of the synced collections: about one read per document)
 * and, with $apply, fixes the drift: PC-only or differing documents are pushed (the PC wins, after a pull), documents the PC no longer has
 * are deleted in Firestore, web-made documents the PC has not got are created in MySQL.
 */
class Reconcile
{
    public const COLLECTIONS = ['entries', 'transfers', 'cash', 'categories', 'budgets', 'stockSymbols', 'stockTrades', 'stockCash', 'stockDividends', 'ventureInvoices', 'ventureSchedules', 'recurring', 'buddyMemories'];

    /** Pure: ids only on one side, and ids on both whose documents differ. @return array{only_pc: string[], only_fs: string[], differ: string[]} */
    public static function diff(array $mine, array $theirs): array
    {
        $differ = [];
        foreach (array_intersect_key($mine, $theirs) as $id => $doc) if (!Sync::same($doc, $theirs[$id])) $differ[] = (string) $id;
        return ['only_pc' => array_map('strval', array_keys(array_diff_key($mine, $theirs))), 'only_fs' => array_map('strval', array_keys(array_diff_key($theirs, $mine))), 'differ' => $differ];
    }

    /** What MySQL says Firestore should hold. @return array{docs: array<string, array<string, array>>, target: array<string, array<string, string>>} docs[collection][docId] = fields */
    public static function mysqlDocs(): array
    {
        $all = fn (string $t) => DB::table($t)->orderBy('id')->get()->map(fn ($r) => (array) $r)->all();
        Sync::forgetMemo();
        $cat = fn ($id) => Sync::docFor('categories', (int) $id);
        $map = FirestoreExport::map($all('categories'), $all('expense_calculations'), $all('hand_cashes'), $all('projected_expenses'), (array) config('finance.handcash_rules'))['data'];
        $docs = $target = [];
        foreach (['entries', 'transfers', 'cash', 'categories'] as $c) {
            foreach ($map[$c] as $r) {
                if (array_key_exists('amount', $r) && $r['amount'] === null) continue; // unmappable row: the export would have refused it
                $row = Mapper::rowId($c, $r['id']);
                $id = Sync::docFor($c, $row);
                unset($r['id']);
                if ($c === 'entries') $r['categoryId'] = $cat($r['categoryId']);
                $docs[$c][$id] = $r;
                $target[$c][$id] = $c . '/' . Mapper::docId($c, $row);
            }
        }
        foreach ($map['budgets'] as $b) {
            $lines = [];
            foreach ($b['lines'] as $k => $v) $lines[$cat($k)] = $v;
            $docs['budgets'][$b['date']] = ['date' => $b['date'], 'lines' => $lines];
            $target['budgets'][$b['date']] = 'budgets/' . $b['date'];
        }
        $ecs = $all('expense_calculations');
        $hcs = $all('hand_cashes');
        $pays = [];
        foreach (FirestoreExport::venturePayments(array_values(array_filter($ecs, fn ($e) => !empty($e['invoice_id']))), $hcs) as $p) {
            $pays[$p['invoice_id']][] = ['entry_id' => Sync::docFor('entries', (int) substr($p['entry_id'], 1))] + $p;
        }
        $ref = fn ($coll, $id) => Sync::docFor($coll, $id);
        foreach (['stockSymbols', 'stockTrades', 'stockCash', 'stockDividends', 'ventureInvoices', 'ventureSchedules', 'recurring', 'buddyMemories'] as $c) {
            foreach ($all(Mapper::COLLECTIONS[$c][0]) as $r) {
                $m = Mapper::legacy($c, $r, $ref, $pays[$r['id']] ?? []);
                $id = $c === 'stockSymbols' ? $m['id'] : Sync::docFor($c, (int) $r['id']);
                $docs[$c][$id] = $m['data'];
                $target[$c][$id] = $c === 'stockSymbols' ? "$c/$id" : $c . '/' . Mapper::docId($c, (int) $r['id']);
            }
        }
        return compact('docs', 'target');
    }

    /** Counts only. @return array{collections: array, months: array, pending_changes: int, reads: int} */
    public static function run(Client $client, bool $apply): array
    {
        $out = ['collections' => [], 'months' => [], 'pending_changes' => 0, 'reads' => 0, 'applied' => null];
        if ($apply) {
            $out['pull'] = Sync::pull($client); // web changes first, so nothing newer on the web is overwritten
        }
        $out['pending_changes'] = count($client->changes(1000));
        $out['reads'] += $out['pending_changes'];
        $my = self::mysqlDocs();
        $fixes = ['push' => [], 'delete' => [], 'create' => []];
        $monthRows = ['entries' => [], 'transfers' => [], 'cash' => []];
        foreach (self::COLLECTIONS as $c) {
            $fs = [];
            foreach ($client->listAll($c) as $d) $fs[$d['id']] = $d['data'];
            $out['reads'] += count($fs);
            $mine = $my['docs'][$c] ?? [];
            $d = self::diff($mine, $fs);
            $gone = $web = [];
            foreach ($d['only_fs'] as $id) {
                $linked = DB::table('firestore_links')->where('collection', $c)->where('doc_id', $id)->exists();
                if ($linked || (Mapper::rowId($c, $id) !== null && $c !== 'stockSymbols')) $gone[] = $id;
                else $web[] = $id;
            }
            $out['collections'][$c] = ['pc' => count($mine), 'firestore' => count($fs), 'only_pc' => count($d['only_pc']), 'differ' => count($d['differ']),
                'only_firestore_pc_deleted' => count($gone), 'only_firestore_web_made' => count($web)];
            foreach (array_merge($d['only_pc'], $d['differ']) as $id) $fixes['push'][] = $my['target'][$c][$id];
            foreach ($gone as $id) $fixes['delete'][] = [$c, $id];
            foreach ($web as $id) $fixes['create'][] = [$c, $id, $fs[$id]];
            if (isset($monthRows[$c])) foreach ($mine as $doc) $monthRows[$c][] = $doc;
        }
        $theirs = [];
        foreach ($client->listAll('months') as $d) $theirs[$d['id']] = Months::flatten($d['data']);
        $out['reads'] += count($theirs);
        $built = Months::build($monthRows);
        $bad = 0;
        foreach (array_unique(array_merge(array_keys($built), array_keys($theirs))) as $ym) {
            $a = $built[$ym] ?? [];
            $b = $theirs[$ym] ?? [];
            $keys = array_unique(array_merge(array_keys($a), array_keys($b)));
            $bad += (int) (bool) array_filter($keys, fn ($k) => ($a[$k] ?? 0) !== ($b[$k] ?? 0));
        }
        $out['months'] = ['pc_built' => count($built), 'firestore' => count($theirs), 'differ' => $bad];

        if ($apply) {
            DB::table('firestore_outbox')->update(['attempts' => 0]);
            foreach (array_unique($fixes['push']) as $t) DB::table('firestore_outbox')->insert(['model' => 'reconcile', 'model_id' => 0, 'op' => 'updated', 'doc' => $t, 'created_at' => now()]);
            foreach ($fixes['delete'] as [$c, $id]) DB::table('firestore_outbox')->insert(['model' => 'reconcile', 'model_id' => 0, 'op' => 'deleted', 'doc' => "$c/$id", 'created_at' => now()]);
            usort($fixes['create'], fn ($x, $y) => (Sync::RANK[$x[0]] ?? 9) <=> (Sync::RANK[$y[0]] ?? 9));
            $made = 0;
            foreach ($fixes['create'] as [$c, $id, $data]) {
                try {
                    Sync::$applying = true;
                    DB::transaction(fn () => Sync::apply($c, $id, $data));
                    $made++;
                } catch (\Throwable $e) {
                    \Illuminate\Support\Facades\Log::warning("Firestore reconcile: $c/$id not created (" . class_basename($e) . ': ' . mb_substr($e->getMessage(), 0, 200) . ')');
                } finally {
                    Sync::$applying = false;
                }
            }
            $out['applied'] = ['queued_push' => count(array_unique($fixes['push'])), 'queued_delete' => count($fixes['delete']), 'created_in_mysql' => $made] + ['push' => Sync::push($client)];
        }
        return $out;
    }
}
