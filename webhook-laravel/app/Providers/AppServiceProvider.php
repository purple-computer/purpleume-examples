<?php

namespace App\Providers;

use Illuminate\Support\ServiceProvider;
use Purpleume\PurpleumeClient;
use RuntimeException;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // Only purpleume:catch-up calls the REST API; the webhook needs no API key.
        $this->app->singleton(PurpleumeClient::class, function () {
            $secret = (string) config('services.purpleume.api_secret');
            if ($secret === '') {
                throw new RuntimeException('Set PURPLEUME_API_SECRET in .env to catch up (see .env.example).');
            }

            return new PurpleumeClient($secret);
        });
    }
}
