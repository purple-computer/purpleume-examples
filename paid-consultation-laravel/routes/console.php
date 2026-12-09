<?php

use App\Services\RoomCloser;
use App\Services\Rules;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Schedule;

// Closes the rooms of consultations whose slot has ended. The scheduler runs
// it every 30 seconds: `php artisan schedule:work` (the Docker image starts it
// next to the web server), or `php artisan schedule:run` from cron.
Artisan::command('consultations:close-ended', function (RoomCloser $closer) {
    $this->info($closer->closeEnded(Rules::now()).' room(s) closed');
})->purpose('Close the rooms of consultations that have ended');

Schedule::command('consultations:close-ended')->everyThirtySeconds()->withoutOverlapping();
