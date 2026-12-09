<?php

namespace App\Http\Middleware;

use App\Support\Users;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * A stand-in for your sign-in: the user id is in a cookie that is not signed,
 * so anyone can be anyone. Puts the user id in the request attribute "user",
 * or answers 401. In your application, use your own auth middleware and take
 * the id from $request->user().
 */
class SignedIn
{
    public const COOKIE = 'dating-call-user';

    public function handle(Request $request, Closure $next): Response
    {
        $id = self::userOf($request);
        if ($id === null) {
            return response()->json(['error' => 'not signed in'], 401);
        }
        $request->attributes->set('user', $id);

        return $next($request);
    }

    public static function userOf(Request $request): ?string
    {
        $id = $request->cookies->get(self::COOKIE);

        return Users::exists($id) ? $id : null;
    }
}
