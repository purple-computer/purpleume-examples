<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\ClinicianSession;
use App\Services\Visits;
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
        $this->app->bind(Visits::class, fn () => new Visits(Cache::store()));
        $this->app->bind(ClinicianSession::class, fn () => new ClinicianSession(config('services.clinic.passcode')));
    }

    public function boot(): void
    {
        $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
        // Nobody can try passcodes or link keys quickly.
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinutes(10, 10)->by($request->ip())->response($tooMany));
        RateLimiter::for('link', fn (Request $request) => Limit::perMinutes(10, 30)->by($request->ip())->response($tooMany));
        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(120)->by($request->ip())->response($tooMany));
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
