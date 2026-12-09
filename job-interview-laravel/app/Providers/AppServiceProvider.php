<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Interviews;
use App\Services\Keys;
use App\Services\Recorder;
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
        // The API key secret stays on the server: it signs tokens, calls the
        // REST API, and the keys of the session cookie and the candidate's
        // link are derived from it.
        $this->app->singleton(AccessToken::class, fn () => new AccessToken(self::apiSecret()));
        $this->app->singleton(PurpleumeClient::class, fn () => new PurpleumeClient(self::apiSecret()));
        $this->app->singleton(Keys::class, fn () => new Keys(self::apiSecret()));
        $this->app->singleton(Interviews::class, fn () => new Interviews(Cache::store()));
        $this->app->singleton(Recorder::class, fn () => new Recorder(config('services.recorder.url'), config('services.recorder.secret')));
    }

    public function boot(): void
    {
        // Ten tries of the interviewer passcode per address in ten minutes,
        // so it cannot be guessed.
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinutes(10, 10)->by((string) $request->ip())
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
