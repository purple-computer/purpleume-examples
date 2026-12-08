<?php

namespace App\Http\Middleware;

use App\Services\Visitors;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;

/**
 * Puts the visitor's identity in the request attribute "visitor", or null
 * when the visitor has no cookie yet. With "visitor:create" a new visitor gets
 * a cookie. The server decides the identity; the browser never sends one.
 */
class IdentifyVisitor
{
    public function handle(Request $request, Closure $next, string $mode = 'existing'): Response
    {
        $value = $request->cookies->get(Visitors::COOKIE);
        $fresh = null;
        if (! Visitors::isCookieValue($value) && $mode === 'create') {
            $value = $fresh = Visitors::newCookieValue();
        }
        $request->attributes->set('visitor', Visitors::isCookieValue($value) ? app(Visitors::class)->identityOf($value) : null);

        $response = $next($request);

        if ($fresh !== null) {
            $response->headers->setCookie(Cookie::create(
                Visitors::COOKIE,
                $fresh,
                expire: now()->addDays(30),
                secure: $request->isSecure(),
                httpOnly: true,
                sameSite: Cookie::SAMESITE_LAX,
            ));
        }

        return $response;
    }
}
