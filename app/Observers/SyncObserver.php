<?php

namespace App\Observers;

use App\Services\Firestore\Sync;
use Illuminate\Database\Eloquent\Model;

/** Queues every change of a synced model for Firestore (see App\Services\Firestore\Sync). */
class SyncObserver
{
    public function created(Model $m): void
    {
        Sync::observe($m, 'created');
    }

    public function updated(Model $m): void
    {
        Sync::observe($m, 'updated');
    }

    public function deleted(Model $m): void
    {
        Sync::observe($m, 'deleted');
    }
}
