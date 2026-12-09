<?php

namespace App\Http\Controllers;

use App\Services\Visits;
use App\Services\VisitTokens;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The patient's routes. The patient has no account: the link from the clinic
 * starts a session in a cookie, and the server decides everything from it.
 */
class PatientController extends Controller
{
    public const COOKIE = 'telehealth-patient';

    public function __construct(private Visits $visits)
    {
    }

    /**
     * GET /v/{key}: the link the clinic sent. Starts a patient session in an
     * HttpOnly cookie and redirects to /visit, so the key leaves the address
     * bar. Opening the link again ends the earlier session.
     */
    public function open(Request $request, string $key): RedirectResponse|Response
    {
        $session = $this->visits->openLink($key);
        if ($session === null) {
            return response()->view('gone', status: 404);
        }

        return redirect('/visit')->withCookie(Cookie::create(
            self::COOKIE,
            $session,
            expire: now()->addHours(12),
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        ));
    }

    /** GET /api/visit: the patient's visit. */
    public function show(Request $request): JsonResponse
    {
        $visit = $this->visits->forPatient($request->cookies->get(self::COOKIE));
        if ($visit === null) {
            return response()->json(['error' => 'Open the link your clinic sent you.'], 404);
        }

        return response()->json(['patientName' => $visit->patientName, 'state' => $visit->state]);
    }

    /**
     * POST /api/visit/wait: in the waiting room. The page asks every two
     * seconds while it waits; a page that stops asking leaves the waiting room.
     * The answer is the state: waiting, admitted or finished.
     */
    public function wait(Request $request): JsonResponse
    {
        $visit = $this->visits->forPatient($request->cookies->get(self::COOKIE));
        if ($visit === null) {
            return response()->json(['error' => 'Open the link your clinic sent you.'], 404);
        }

        return response()->json(['state' => $this->visits->wait($visit)->state]);
    }

    /** POST /api/visit/leave: out of the waiting room. */
    public function leave(Request $request): Response
    {
        $visit = $this->visits->forPatient($request->cookies->get(self::COOKIE));
        if ($visit !== null) {
            $this->visits->leaveWaiting($visit);
        }

        return response()->noContent();
    }

    /**
     * POST /api/visit/token: the patient's token, only once the clinician has
     * admitted them, and only until the visit ends. The page passes this route
     * as getToken, so a reconnect is checked again.
     */
    public function token(Request $request, VisitTokens $tokens): JsonResponse
    {
        $visit = $this->visits->forPatient($request->cookies->get(self::COOKIE));
        if ($visit === null) {
            return response()->json(['error' => 'Open the link your clinic sent you.'], 404);
        }
        if ($visit->state !== 'admitted') {
            return response()->json(['error' => 'The clinician has not let you in yet.'], 403);
        }

        return response()->json(['token' => $tokens->mint($visit, 'patient')]);
    }
}
