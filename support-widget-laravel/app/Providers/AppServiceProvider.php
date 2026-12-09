<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\AgentSession;
use App\Services\Tickets;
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
        $this->app->bind(Tickets::class, fn () => new Tickets(Cache::store()));
        $this->app->bind(AgentSession::class, fn () => new AgentSession(config('services.widget.agent_passcode')));
    }

    public function boot(): void
    {
        $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
        RateLimiter::for('api', fn (Request $request) => Limit::perMinute(240)->by($request->ip())->response($tooMany));
        // One address cannot fill the queue or try passcodes quickly.
        RateLimiter::for('call', fn (Request $request) => Limit::perMinutes(10, 5)->by($request->ip())->response($tooMany));
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinutes(10, 10)->by($request->ip())->response($tooMany));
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
