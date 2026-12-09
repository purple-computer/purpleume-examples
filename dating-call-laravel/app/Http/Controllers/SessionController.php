<?php

namespace App\Http\Controllers;

use App\Http\Middleware\SignedIn;
use App\Support\Users;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\View\View;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The demo's pages: sign in as Alex or Sam, then the phone. A stand-in for
 * your sign-in and your app's pages.
 */
class SessionController extends Controller
{
    /** GET /: the sign-in buttons, or the phone of the signed-in user. */
    public function show(Request $request): View
    {
        $me = SignedIn::userOf($request);
        if ($me === null) {
            return view('sign-in', ['users' => Users::ALL]);
        }

        return view('phone', ['me' => $me, 'name' => Users::name($me), 'matches' => Users::matchesOf($me)]);
    }

    /** POST /sign-in: be the chosen user. Anyone can be anyone in the demo. */
    public function store(Request $request): RedirectResponse
    {
        $id = $request->input('user');
        $response = redirect('/');
        if (Users::exists($id)) {
            $response->headers->setCookie(Cookie::create(
                SignedIn::COOKIE,
                $id,
                expire: now()->addDays(30),
                secure: $request->isSecure(),
                httpOnly: true,
                sameSite: Cookie::SAMESITE_LAX,
            ));
        }

        return $response;
    }

    /** POST /sign-out */
    public function destroy(): RedirectResponse
    {
        return redirect('/')->withoutCookie(SignedIn::COOKIE);
    }
}
