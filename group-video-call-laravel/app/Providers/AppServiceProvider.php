<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Meetings;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Purpleume\AccessToken;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // The API key secret stays on the server: it signs tokens, meeting ids
        // and the attendee cookie.
        $this->app->singleton(AccessToken::class, fn () => new AccessToken(self::apiSecret()));
        $this->app->singleton(Meetings::class, fn () => new Meetings(self::apiSecret()));
    }

    public function boot(): void
    {
        // Ten tries of the host passcode per address in ten minutes, so it
        // cannot be guessed.
        RateLimiter::for('passcode', fn (Request $request) => Limit::perMinutes(10, 10)->by((string) $request->ip())
            ->response(fn () => response()->json(['error' => 'too many tries, wait a few minutes'], 429)));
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
