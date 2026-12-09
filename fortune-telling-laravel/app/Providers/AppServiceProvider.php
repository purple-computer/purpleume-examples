<?php

namespace App\Providers;

use App\Exceptions\MissingSetting;
use App\Services\Payments;
use App\Services\Readings;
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
        // The API key secret stays on the server: it signs tokens and closes rooms.
        $this->app->singleton(AccessToken::class, fn () => new AccessToken(self::apiSecret()));
        $this->app->singleton(PurpleumeClient::class, fn () => new PurpleumeClient(self::apiSecret()));
        $this->app->singleton(Readings::class, fn () => new Readings(Cache::store()));
        $this->app->singleton(Payments::class);
    }

    public function boot(): void
    {
        // Requests are counted per client and per IP address, so one client
        // cannot start readings without end or guess the reader's passcode.
        $this->limit('start', 10, 600);
        $this->limit('status', 120, 60);
        $this->limit('token', 30, 60);
        $this->limit('sign-in', 10, 600);
        $this->limit('cron', 10, 60);
    }

    private static function apiSecret(): string
    {
        $secret = (string) config('services.purpleume.api_secret');
        if ($secret === '') {
            throw new MissingSetting('Set PURPLEUME_API_SECRET in .env (see .env.example).');
        }

        return $secret;
    }

    /** At most $max requests of this kind per client in $seconds, and four times that per IP address. */
    private function limit(string $kind, int $max, int $seconds): void
    {
        RateLimiter::for($kind, function (Request $request) use ($kind, $max, $seconds) {
            $tooMany = fn () => response()->json(['error' => 'too many requests, slow down'], 429);
            $limits = [];
            if (($id = $request->attributes->get('client')) !== null) {
                $limits[] = (new Limit("{$kind}:id:{$id}", $max, $seconds))->response($tooMany);
            }
            if (($ip = self::ip($request)) !== '') {
                $limits[] = (new Limit("{$kind}:ip:{$ip}", $max * 4, $seconds))->response($tooMany);
            }

            return $limits ?: Limit::none();
        });
    }

    /**
     * The client's IP address as the hosting platform reports it, or "" on
     * your computer, where everyone shares the loopback address. Which
     * proxies are trusted is set in bootstrap/app.php.
     */
    public static function ip(Request $request): string
    {
        $ip = (string) $request->ip();

        return $ip === '::1' || preg_match('/^(::ffff:)?127\./i', $ip) === 1 ? '' : $ip;
    }
}
