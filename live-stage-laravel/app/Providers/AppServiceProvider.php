<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\HostSession;
use App\Services\Stage;
use App\Services\StageStore;
use App\Services\Viewers;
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
        $this->app->singleton(Viewers::class, fn () => new Viewers(self::apiSecret()));
        $this->app->bind(HostSession::class, fn () => new HostSession(self::apiSecret(), config('services.host.passcode')));
        $this->app->bind(StageStore::class, fn () => new StageStore(Cache::store()));
        $this->app->bind(Stage::class, fn ($app) => new Stage(
            $app->make(AccessToken::class),
            $app->make(PurpleumeClient::class),
            $app->make(StageStore::class),
            (string) config('services.stage.room') ?: 'live-stage',
        ));
    }

    public function boot(): void
    {
        // Every viewer route counts requests per viewer, and 20 times that per
        // IP address (viewers behind one network share it), per minute.
        foreach (['join' => 20, 'token' => 30, 'hand' => 20, 'me' => 60, 'leave' => 10] as $kind => $max) {
            RateLimiter::for($kind, function (Request $request) use ($kind, $max) {
                $limits = [];
                if (($id = $request->attributes->get('viewer')) !== null) {
                    $limits[] = Limit::perMinute($max)->by("{$kind}:id:{$id}")->response(self::tooMany(...));
                }
                if (($ip = Viewers::ip($request)) !== '') {
                    $limits[] = Limit::perMinute($max * 20)->by("{$kind}:ip:{$ip}")->response(self::tooMany(...));
                }

                return $limits ?: Limit::none();
            });
        }
        // The host's routes count for the host as a whole.
        foreach (['host-token' => 30, 'whip' => 10, 'host-stage' => 120, 'host-change' => 60] as $kind => $max) {
            RateLimiter::for($kind, fn () => Limit::perMinute($max)->by("{$kind}:host")->response(self::tooMany(...)));
        }
        // Ten passcode attempts per IP address in ten minutes, so it cannot be guessed quickly.
        RateLimiter::for('sign-in', fn (Request $request) => Limit::perMinutes(10, 10)->by('sign-in:'.$request->ip())
            ->response(fn () => response()->json(['error' => 'too many attempts, wait 10 minutes'], 429)));
    }

    private static function tooMany(): \Illuminate\Http\JsonResponse
    {
        return response()->json(['error' => 'too many requests, slow down'], 429);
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
