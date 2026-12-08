<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One run of a room, from room.started to room.finished; a new run has a new sid. */
class RoomSession extends Model
{
    protected $guarded = [];

    protected $casts = ['started_at' => 'datetime', 'finished_at' => 'datetime'];
}
