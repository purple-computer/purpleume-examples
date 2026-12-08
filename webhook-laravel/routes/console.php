<?php

use Illuminate\Support\Facades\Schedule;

// With an API key secret, recover missed events every hour while the
// scheduler runs (php artisan schedule:work, or cron with schedule:run).
Schedule::command('purpleume:catch-up')
    ->hourly()
    ->withoutOverlapping()
    ->when(fn () => (string) config('services.purpleume.api_secret') !== '');
