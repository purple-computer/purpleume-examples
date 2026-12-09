<?php

namespace App\Http\Controllers;

use App\Services\HostSession;
use App\Services\Stage;
use App\Services\StageStore;
use App\Services\Viewers;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Symfony\Component\HttpFoundation\Cookie;

/** The host's routes. Every one but sign-in and sign-out is behind the "host" middleware. */
class HostController extends Controller
{
    public function __construct(private StageStore $store, private Stage $stage)
    {
    }

    /** POST /api/host/sign-in {passcode}: 10 attempts per IP address in 10 minutes (throttle:sign-in). */
    public function signIn(Request $request, HostSession $host): Response|JsonResponse
    {
        $cookie = $host->signIn($request->json('passcode'), $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->noContent()->withCookie($cookie);
    }

    /** POST /api/host/sign-out */
    public function signOut(): Response
    {
        return response()->noContent()->withCookie(Cookie::create(HostSession::COOKIE, '', 1));
    }

    /** POST /api/host/token: the host's token for the browser. */
    public function token(): JsonResponse
    {
        return response()->json(['token' => $this->stage->hostToken()]);
    }

    /** POST /api/host/whip: the settings for OBS over WHIP. */
    public function whip(): JsonResponse
    {
        return response()->json(['server' => Stage::WHIP_SERVER, 'token' => $this->stage->whipToken(), 'hours' => Stage::WHIP_HOURS]);
    }

    /** POST /api/host/stage: raised hands and the guests on stage. The host's page asks every 2 seconds. */
    public function stage(): JsonResponse
    {
        ['hands' => $hands, 'stage' => $stage] = $this->store->list();
        // Only what the host's page shows.
        $show = fn (array $v) => array_filter(['id' => $v['id'], 'name' => $v['name'], 'identity' => $v['stageIdentity'] ?: null], fn ($x) => $x !== null);

        return response()->json(['hands' => array_map($show, $hands), 'stage' => array_map($show, $stage)]);
    }

    /**
     * POST /api/host/bring {viewer}: brings a viewer whose hand is up on
     * stage. Their page notices within 2 seconds, asks /api/token for a token
     * that can publish, and joins again with it.
     */
    public function bring(Request $request): Response|JsonResponse
    {
        $viewer = $request->json('viewer');
        if (! Viewers::isId($viewer)) {
            return response()->json(['error' => 'viewer is required'], 400);
        }

        return match ($this->store->bring($viewer, StageStore::newStageIdentity($viewer))) {
            'full' => response()->json(['error' => 'the stage is full'], 409),
            'not_raised' => response()->json(['error' => 'that hand is no longer up'], 409),
            'ok' => response()->noContent(),
        };
    }

    /** POST /api/host/send-back {viewer}: the guest goes back to the audience. */
    public function sendBack(Request $request): Response|JsonResponse
    {
        $viewer = $request->json('viewer');
        if (! Viewers::isId($viewer)) {
            return response()->json(['error' => 'viewer is required'], 400);
        }
        $this->stage->sendToAudience($viewer);

        return response()->noContent();
    }
}
