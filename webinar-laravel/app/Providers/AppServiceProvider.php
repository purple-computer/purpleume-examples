<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Attendance;
use App\Services\People;
use App\Services\PresenterSession;
use App\Services\Stage;
use App\Services\WebinarTokens;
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
        $this->app->bind(WebinarTokens::class, fn ($app) => new WebinarTokens($app->make(AccessToken::class), (string) config('services.webinar.room')));
        $this->app->bind(PresenterSession::class, fn () => new PresenterSession(config('services.webinar.presenter_passcode')));
        $this->app->bind(People::class, fn ($app) => new People(Cache::store(), $app->make(PresenterSession::class)));
        $this->app->bind(Stage::class, fn () => new Stage(Cache::store()));
        $this->app->bind(Attendance::class, fn () => new Attendance(Cache::store()));
    }

    public function boot(): void
    {
        $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
        // Nobody can try passcodes quickly.
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinutes(10, 10)->by($request->ip())->response($tooMany));
        RateLimiter::for('join', fn (Request $request) => Limit::perMinutes(10, 20)->by($request->ip())->response($tooMany));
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
