<?php

namespace App\Http\Controllers;

use App\Exceptions\MissingSetting;
use App\Services\Interviews;
use App\Services\Keys;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * A stand-in for your sign-in: a name and the shared INTERVIEWER_PASSCODE give
 * a signed cookie with an identity made here. Candidates never sign in; they
 * use the link they are sent.
 */
class SessionController extends Controller
{
    public function __construct(private Keys $keys)
    {
    }

    /** POST /api/session {name, passcode} */
    public function store(Request $request): JsonResponse
    {
        $passcode = (string) config('services.interviewer.passcode');
        if (strlen($passcode) < 12) {
            throw new MissingSetting('Set INTERVIEWER_PASSCODE (12 or more characters) in .env (see .env.example).');
        }
        $name = Interviews::cleanText($request->json('name'), 60);
        if ($name === null) {
            return response()->json(['error' => 'name: 1 to 60 characters'], 400);
        }
        $given = $request->json('passcode');
        if (! is_string($given) || ! $this->keys->same($given, $passcode)) {
            return response()->json(['error' => 'wrong passcode'], 403);
        }

        return response()->json(['name' => $name])
            ->withCookie($this->keys->sessionCookie(Interviews::newIdentity(), $name, $request));
    }

    /** GET /api/session: who is signed in. */
    public function show(Request $request): JsonResponse
    {
        $me = $this->keys->interviewerOf($request);

        return $me === null ? response()->json(['error' => 'sign in first'], 401) : response()->json($me);
    }

    /** DELETE /api/session */
    public function destroy(): JsonResponse
    {
        return response()->json(['ok' => true])->withCookie(Cookie::create(Keys::COOKIE, '', expire: 1, sameSite: Cookie::SAMESITE_LAX));
    }
}
