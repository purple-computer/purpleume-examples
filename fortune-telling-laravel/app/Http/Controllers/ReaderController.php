<?php

namespace App\Http\Controllers;

use App\Services\ReaderSession;
use App\Services\Readings;
use App\Services\ReadingView;
use App\Services\Sweeper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/**
 * The reader: the mock sign-in, "Available", and the list of readings.
 * Replace the sign-in with your real one (see the README).
 */
class ReaderController extends Controller
{
    /** The reader counts as available for this long after the last heartbeat. */
    private const HEARTBEAT_MS = 30_000;

    /** GET /api/reader/session: whether the reader is signed in. */
    public function session(Request $request): JsonResponse
    {
        return response()->json(['signedIn' => ReaderSession::isReader($request)]);
    }

    /** POST /api/reader/session {"passcode": "..."}: signs in. */
    public function signIn(Request $request): JsonResponse
    {
        $cookie = ReaderSession::signIn($request, (string) $request->json('passcode', ''));
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->json(['signedIn' => true])->withCookie($cookie);
    }

    /** DELETE /api/reader/session: signs out. */
    public function signOut(): Response
    {
        return response()->noContent()->withCookie(ReaderSession::signOut());
    }

    /**
     * POST /api/reader/availability {"available": true|false}: the reader's
     * page sends this every 10 seconds while the reader waits for clients.
     * Clients can start a reading only while the reader is available.
     */
    public function availability(Request $request, Readings $readings): JsonResponse
    {
        if (! ReaderSession::isReader($request)) {
            return response()->json(['error' => 'not signed in'], 401);
        }
        $on = $request->json('available') === true;
        $readings->readerHeartbeat($on ? now()->getTimestampMs() + self::HEARTBEAT_MS : 0);

        return response()->json(['available' => $on]);
    }

    /** GET /api/reader/readings: the newest readings that were paid for. */
    public function readings(Request $request, Readings $readings, Sweeper $sweeper): JsonResponse
    {
        if (! ReaderSession::isReader($request)) {
            return response()->json(['error' => 'not signed in'], 401);
        }
        $sweeper->soon();
        $list = array_filter($readings->recent(30), fn ($r) => ! in_array($r['status'], ['pending', 'expired'], true));

        return response()->json(['readings' => array_values(array_map(ReadingView::listItem(...), $list))]);
    }
}
