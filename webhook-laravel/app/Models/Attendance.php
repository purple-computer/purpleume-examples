<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

/** One participant session in a room, from participant.joined to participant.left. */
class Attendance extends Model
{
    protected $guarded = [];

    protected $casts = ['joined_at' => 'datetime', 'left_at' => 'datetime'];
}
