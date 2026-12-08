<?php

namespace App\Console\Commands;

use App\Services\Firestore\Client;
use App\Services\Firestore\FirestoreException;
use App\Services\Firestore\Reconcile;
use App\Services\Firestore\Sync;
use Illuminate\Console\Command;

class FirestoreSync extends Command
{
    protected $signature = 'firestore:sync {--watch : keep syncing every 30 seconds} {--reconcile : compare both sides (reads every Firestore document, about 3.5k reads); report only} {--apply : with --reconcile, also fix the drift}';
    protected $description = 'Two-way sync with Firestore: pull web changes, push the outbox (see firebase-app/SYNC.md)';

    public function handle()
    {
        $client = Client::fromConfig();
        if ($m = $client->missing()) {
            $this->warn('Firestore sync is not set up: add ' . implode(', ', $m) . ' to .env. Nothing done.');
            return 0;
        }
        if ($this->option('reconcile')) return $this->reconcile($client);

        do {
            $r = Sync::cycle(true);
            if (!empty($r['error'])) $this->error($r['error']);
            elseif (!empty($r['busy'])) $this->line('Another sync is running.');
            else $this->info(sprintf('%s  pulled %d (skipped %d, failed %d), pushed %d (failed %d), %d waiting', date('H:i:s'), $r['pulled']['applied'], $r['pulled']['skipped'], $r['pulled']['failed'],
                $r['pushed']['pushed'], $r['pushed']['failed'], $r['pending']));
            if ($this->option('watch')) sleep(30);
        } while ($this->option('watch'));

        return empty($r['error']) ? 0 : 1;
    }

    private function reconcile(Client $client): int
    {
        $apply = (bool) $this->option('apply');
        $this->line($apply ? 'Reconcile (APPLY): reads every synced Firestore document (about 3.5k reads) and fixes the drift.' : 'Reconcile (dry run, nothing is changed): reads every synced Firestore document (about 3.5k reads).');
        try {
            $r = Reconcile::run($client, $apply);
        } catch (FirestoreException $e) {
            $this->error($e->getMessage());
            return 1;
        }
        $this->table(['collection', 'PC', 'Firestore', 'only PC', 'differ', 'only FS (PC deleted)', 'only FS (web made)'],
            array_map(fn ($c, $x) => [$c, $x['pc'], $x['firestore'], $x['only_pc'], $x['differ'], $x['only_firestore_pc_deleted'], $x['only_firestore_web_made']], array_keys($r['collections']), $r['collections']));
        $this->line('months: PC-built ' . $r['months']['pc_built'] . ', Firestore ' . $r['months']['firestore'] . ', differing ' . $r['months']['differ'] . ' (report only; summaries are never overwritten)');
        $this->line('web change notes not yet pulled: ' . $r['pending_changes'] . '; Firestore reads used: ' . $r['reads']);
        if ($r['applied']) $this->info('applied: ' . json_encode($r['applied']));
        return 0;
    }
}
