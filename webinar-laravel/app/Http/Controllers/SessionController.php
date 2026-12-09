<?php

namespace App\Http\Controllers;

use App\Services\People;
use App\Services\PresenterSession;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Joining as an attendee with a name, and the presenters' sign-in. */
class SessionController extends Controller
{
    public function __construct(private People $people, private PresenterSession $presenters)
    {
    }

    /**
     * An attendee joins with a name. JSON only, so another site's HTML form
     * cannot make this browser join under a name it chose.
     */
    public function join(Request $request): JsonResponse
    {
        if (! $request->isJson()) {
            return response()->json(['error' => 'send JSON'], 415);
        }
        $name = People::cleanName($request->input('name'));
        if ($name === null) {
            return response()->json(['error' => 'Enter your name (up to 40 characters).'], 422);
        }
        // Here anyone with the address can attend. Check your registration list here if you need one.
        return response()->json(['name' => $name])->withCookie($this->people->joinAsAttendee($name, $request));
    }

    public function signIn(Request $request): JsonResponse
    {
        if (! $request->isJson()) {
            return response()->json(['error' => 'send JSON'], 415);
        }
        $name = People::cleanName($request->input('name')) ?? 'Presenter';
        $cookie = $this->presenters->signIn($request->input('passcode'), $name, $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->json(['name' => $name])->withCookie($cookie);
    }

    public function signOut(): JsonResponse
    {
        return response()->json(['ok' => true])->withCookie($this->presenters->signOut());
    }
}
