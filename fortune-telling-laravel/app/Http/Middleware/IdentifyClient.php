<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;

/**
 * The client is anonymous: a random id in a cookie, made when they first
 * start a reading. Their readings open only in the browser that holds it.
 * Puts the id in the request attribute "client", or null. With
 * "client:create" a new client gets a cookie.
 */
class IdentifyClient
{
    public const COOKIE = 'fortune-telling-client';

    public function handle(Request $request, Closure $next, string $mode = 'existing'): Response
    {
        $id = $request->cookies->get(self::COOKIE);
        $fresh = null;
        if (! self::isId($id) && $mode === 'create') {
            $id = $fresh = 'c-'.Str::uuid();
        }
        $request->attributes->set('client', self::isId($id) ? $id : null);

        $response = $next($request);

        if ($fresh !== null) {
            $response->headers->setCookie(Cookie::create(self::COOKIE, $fresh, now()->addDays(180), secure: $request->isSecure(), httpOnly: true, sameSite: Cookie::SAMESITE_LAX));
        }

        return $response;
    }

    public static function isId(mixed $value): bool
    {
        return is_string($value) && preg_match('/^c-[0-9a-f-]{36}$/', $value) === 1;
    }
}
