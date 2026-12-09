<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Shop;
use App\Services\Visitors;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\ServiceProvider;
use Purpleume\AccessToken;
use Purpleume\PurpleumeClient;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // The API key secret stays on the server: it signs tokens and the
        // visitor's cookie, and calls the REST API.
        $this->app->singleton(AccessToken::class, fn () => new AccessToken(self::apiSecret()));
        $this->app->singleton(PurpleumeClient::class, fn () => new PurpleumeClient(self::apiSecret()));
        $this->app->bind(Visitors::class, fn () => new Visitors(self::apiSecret(), config('services.host.passcode')));
        $this->app->bind(Shop::class, fn () => new Shop(
            Cache::store(),
            (string) (config('services.show.room') ?: 'live-shop'),
            strtolower((string) (config('services.show.currency') ?: 'usd')),
        ));
    }

    private static function apiSecret(): string
    {
        $secret = (string) config('services.purpleume.api_secret');
        if ($secret === '') {
            throw new MissingSetting('Set PURPLEUME_API_SECRET in .env (see .env.example).');
        }

        return $secret;
    }
}
