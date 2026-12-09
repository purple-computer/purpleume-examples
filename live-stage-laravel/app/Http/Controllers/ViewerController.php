<?php

namespace App\Http\Controllers;

use App\Services\Stage;
use App\Services\StageStore;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/** The viewer's routes. The viewer is the cookie (the "viewer" middleware), never the body. */
class ViewerController extends Controller
{
    public function __construct(private StageStore $store, private Stage $stage)
    {
    }

    /**
     * POST /api/join {name}: a viewer starts watching. The server decides the
     * room, the identity and what the token allows.
     */
    public function join(Request $request): JsonResponse
    {
        $viewer = $this->store->touch($request->attributes->get('viewer'), self::cleanName($request->json('name')));

        return response()->json(['state' => $viewer['state'], 'token' => $this->stage->viewerToken($viewer)]);
    }

    /**
     * POST /api/token: a new token for where the viewer is now. The page asks
     * when it moves between the audience and the stage, and the SDK
     * (getToken) when it reconnects after the first token's 10 minutes.
     */
    public function token(Request $request): JsonResponse
    {
        $viewer = $this->store->touch($request->attributes->get('viewer'));

        return response()->json(['state' => $viewer['state'], 'token' => $this->stage->viewerToken($viewer)]);
    }

    /** POST /api/hand {raised}: raises or lowers the viewer's hand. */
    public function hand(Request $request): JsonResponse
    {
        return response()->json(['state' => $this->store->setHand($request->attributes->get('viewer'), $request->json('raised') === true)['state']]);
    }

    /**
     * POST /api/me: where the viewer is now. The page asks every 2 seconds
     * while the hand is up or it is on stage, which also tells the server
     * that the page is still open.
     */
    public function me(Request $request): JsonResponse
    {
        return response()->json(['state' => $this->store->touch($request->attributes->get('viewer'))['state']]);
    }

    /** POST /api/leave-stage: a guest steps off the stage by themselves. */
    public function leaveStage(Request $request): Response
    {
        $this->stage->sendToAudience($request->attributes->get('viewer'));

        return response()->noContent();
    }

    /** A display name as typed by a viewer: one line, at most 40 characters. */
    public static function cleanName(mixed $value): string
    {
        if (! is_string($value)) {
            return '';
        }
        $text = (string) preg_replace('/\s+/u', ' ', (string) preg_replace('/[\p{Cc}\p{Cf}]/u', '', $value));

        return trim(mb_substr(trim($text), 0, 40));
    }
}
