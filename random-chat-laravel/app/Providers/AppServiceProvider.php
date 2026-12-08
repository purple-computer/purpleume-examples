<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Matchmaker;
use App\Services\Visitors;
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
        $this->app->singleton(Visitors::class, fn () => new Visitors(self::apiSecret()));
        $this->app->singleton(Matchmaker::class, fn () => new Matchmaker(Cache::store()));
    }

    public function boot(): void
    {
        // Every endpoint counts requests per visitor and per IP address, so
        // one client cannot drain the queue or your allowance.
        $this->limit('match', 90, 60);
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

    /** At most $max requests of this kind per visitor in $seconds, and four times that per IP address. */
    private function limit(string $kind, int $max, int $seconds): void
    {
        RateLimiter::for($kind, function (Request $request) use ($kind, $max, $seconds) {
            $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
            $limits = [];
            if (($id = $request->attributes->get('visitor')) !== null) {
                $limits[] = (new Limit("{$kind}:id:{$id}", $max, $seconds))->response($tooMany);
            }
            if (($ip = Visitors::ip($request)) !== '') {
                $limits[] = (new Limit("{$kind}:ip:{$ip}", $max * 4, $seconds))->response($tooMany);
            }

            return $limits ?: Limit::none();
        });
    }
}
