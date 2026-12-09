<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * The widget's routes: only from the sites in ALLOWED_ORIGINS and from this
 * server's own pages. Every widget request carries the page's Origin, which
 * the page cannot change. Laravel's HandleCors (config/cors.php) adds the
 * CORS headers for the same sites.
 */
class WidgetOrigin
{
    public function handle(Request $request, Closure $next): Response
    {
        $origin = (string) $request->headers->get('Origin');
        if (! self::allowed($request, $origin)) {
            return response()->json(['error' => 'this site may not use the widget'], 403);
        }

        return $next($request);
    }

    public static function allowed(Request $request, string $origin): bool
    {
        return $origin !== '' && ($origin === $request->getSchemeAndHttpHost() || in_array($origin, self::allowedOrigins(), true));
    }

    /** @return list<string> ALLOWED_ORIGINS, as origins (scheme, host and port) */
    public static function allowedOrigins(): array
    {
        return self::parse((string) config('services.widget.allowed_origins'));
    }

    /**
     * @return list<string> a comma-separated list of URLs, as origins.
     * config/cors.php calls this with the environment variable: that file is
     * read before config/services.php.
     */
    public static function parse(string $list): array
    {
        $out = [];
        foreach (explode(',', $list) as $value) {
            $parts = parse_url(trim($value));
            if (isset($parts['scheme'], $parts['host']) && in_array($parts['scheme'], ['http', 'https'], true)) {
                $out[] = "{$parts['scheme']}://{$parts['host']}".(isset($parts['port']) ? ":{$parts['port']}" : '');
            }
        }

        return $out;
    }
}
