<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\HostSession;
use App\Services\Meeting;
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
        $this->app->bind(Meeting::class, fn ($app) => new Meeting(
            Cache::store(),
            $app->make(AccessToken::class),
            $app->make(PurpleumeClient::class),
            (string) config('services.purpleume.room'),
        ));
        $this->app->bind(HostSession::class, fn () => new HostSession(config('services.host.passcode')));
    }

    public function boot(): void
    {
        $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
        // Nobody can try ticket codes or passcodes quickly.
        RateLimiter::for('redeem', fn (Request $request) => Limit::perMinute(10)->by($request->ip())->response($tooMany));
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinute(5)->by($request->ip())->response($tooMany));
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
