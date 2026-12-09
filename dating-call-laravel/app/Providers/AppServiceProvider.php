<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Calls;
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
        $this->app->singleton(Calls::class, fn () => new Calls(Cache::store(), self::roomPrefix()));
    }

    public function boot(): void
    {
        // Every endpoint counts requests per user and per IP address, so one
        // client cannot flood the server or your allowance.
        $this->limit('poll', 150, 60);
        $this->limit('call', 20, 60);
        $this->limit('token', 30, 60);
        $this->limit('report', 5, 600);
    }

    private static function apiSecret(): string
    {
        $secret = (string) config('services.purpleume.api_secret');
        if ($secret === '') {
            throw new MissingSetting('Set PURPLEUME_API_SECRET in .env (see .env.example).');
        }

        return $secret;
    }

    private static function roomPrefix(): string
    {
        $prefix = (string) config('services.purpleume.room_prefix');
        if (preg_match('/^[a-z0-9][a-z0-9-]{0,50}$/', $prefix) !== 1) {
            throw new MissingSetting('ROOM_PREFIX may hold only lowercase letters, digits and hyphens.');
        }

        return $prefix;
    }

    /** At most $max requests of this kind per user in $seconds, and four times that per IP address. */
    private function limit(string $kind, int $max, int $seconds): void
    {
        RateLimiter::for($kind, function (Request $request) use ($kind, $max, $seconds) {
            $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
            $limits = [];
            if (($user = $request->attributes->get('user')) !== null) {
                $limits[] = (new Limit("{$kind}:id:{$user}", $max, $seconds))->response($tooMany);
            }
            $ip = (string) $request->ip();
            // On your computer everyone shares the loopback address.
            if ($ip !== '' && $ip !== '::1' && preg_match('/^(::ffff:)?127\./i', $ip) !== 1) {
                $limits[] = (new Limit("{$kind}:ip:{$ip}", $max * 4, $seconds))->response($tooMany);
            }

            return $limits ?: Limit::none();
        });
    }
}
