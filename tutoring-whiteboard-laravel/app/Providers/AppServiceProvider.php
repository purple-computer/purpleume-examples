<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Lessons;
use App\Services\TutorSession;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Purpleume\AccessToken;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        // The API key secret stays on the server: it signs the tokens.
        $this->app->singleton(AccessToken::class, fn () => new AccessToken(self::apiSecret()));
        $this->app->bind(Lessons::class, fn () => new Lessons(Cache::store()));
        $this->app->bind(TutorSession::class, fn () => new TutorSession(config('services.tutoring.passcode')));
    }

    public function boot(): void
    {
        $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
        // Nobody can try passcodes or link keys quickly.
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinutes(10, 10)->by($request->ip())->response($tooMany));
        RateLimiter::for('link', fn (Request $request) => Limit::perMinutes(10, 30)->by($request->ip())->response($tooMany));
        RateLimiter::for('token', fn (Request $request) => Limit::perMinute(30)->by($request->ip())->response($tooMany));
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
