<?php

namespace App\Http\Middleware;

use App\Services\Viewers;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;

/**
 * Puts the viewer's id in the request attribute "viewer", or null when the
 * viewer has no cookie yet. With "viewer:create" a new viewer gets a cookie;
 * with "viewer:required" a request without one is answered 404.
 * The server decides the identity; the browser never sends one.
 */
class IdentifyViewer
{
    public function handle(Request $request, Closure $next, string $mode = 'existing'): Response
    {
        $value = $request->cookies->get(Viewers::COOKIE);
        $fresh = null;
        if (! Viewers::isCookieValue($value) && $mode === 'create') {
            $value = $fresh = Viewers::newCookieValue();
        }
        if (! Viewers::isCookieValue($value) && $mode === 'required') {
            return response()->json(['error' => 'join first'], 404);
        }
        $request->attributes->set('viewer', Viewers::isCookieValue($value) ? app(Viewers::class)->idOf($value) : null);

        $response = $next($request);

        if ($fresh !== null) {
            $response->headers->setCookie(Cookie::create(
                Viewers::COOKIE,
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
