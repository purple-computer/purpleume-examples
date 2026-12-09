<?php

use App\Services\Sweeper;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

// php artisan readings:sweep: ends readings and charges ended ones once.
Artisan::command('readings:sweep', function (Sweeper $sweeper) {
    foreach ($sweeper->sweep(now()->getTimestampMs()) as $line) {
        $this->line($line);
    }
})->purpose('End readings whose time is up and charge ended ones');

// With `php artisan schedule:work` running (the Docker image starts it next
// to the web server), readings end and are charged even when nobody has a
// page open.
Schedule::command('readings:sweep')->everyThirtySeconds()->withoutOverlapping();
