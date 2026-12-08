<?php

namespace App\Models;

use App\Models\Concerns\BelongsToUser;
use Illuminate\Database\Eloquent\Model;

/** What Planner Buddy was taught (a fact, or an alias for a category). Synced to Firestore buddyMemories. */
class BuddyMemory extends Model
{
    use BelongsToUser;

    protected $guarded = [];
}
