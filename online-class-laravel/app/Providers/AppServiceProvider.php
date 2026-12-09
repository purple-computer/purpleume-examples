<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Classes;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Purpleume\AccessToken;
use Purpleume\PurpleumeClient;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // The API key secret stays on the server: it signs tokens and calls the REST API.
        $this->app->singleton(AccessToken::class, fn () => new AccessToken(self::apiSecret()));
        $this->app->singleton(PurpleumeClient::class, fn () => new PurpleumeClient(self::apiSecret()));
        $this->app->singleton(Classes::class, fn () => new Classes(Cache::store()));
    }

    public function boot(): void
    {
        $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
        // A brake on scripts: requests per IP address and minute on /api.
        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(120)->by((string) $request->ip())->response($tooMany));
        // Ten tries of the teacher's passcode per IP address in ten minutes.
        RateLimiter::for('passcode', fn (Request $request) => Limit::perMinutes(10, 10)->by((string) $request->ip())->response($tooMany));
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
