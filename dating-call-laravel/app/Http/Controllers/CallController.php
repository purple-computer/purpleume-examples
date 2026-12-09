<?php

namespace App\Http\Controllers;

use App\Services\Call;
use App\Services\Calls;
use App\Support\Users;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * The calls: start, ring, answer and end. The page asks GET /api/call once a
 * second, which is also how a call rings on the other side and how the server
 * knows that both people are still there.
 */
class CallController extends Controller
{
    public function __construct(private Calls $calls)
    {
    }

    /** GET /api/call: the signed-in user's latest call. */
    public function show(Request $request): JsonResponse
    {
        $me = $request->attributes->get('user');

        return self::answer($this->calls->poll($me), $me);
    }

    /**
     * POST /api/call {"to": "sam"}: calls someone the user is matched with.
     * The server makes a new room for the call; the browser never picks one.
     */
    public function store(Request $request): JsonResponse
    {
        $me = $request->attributes->get('user');
        $to = $request->input('to');
        // Your matching decides who may call whom.
        if (! is_string($to) || ! Users::areMatched($me, $to)) {
            return response()->json(['error' => 'you can only call your matches'], 403);
        }

        $call = $this->calls->start($me, $to);
        if (is_string($call)) {
            return response()->json(['error' => $call], 409);
        }

        return self::answer($call, $me);
    }

    /** POST /api/call/accept {"id": "..."}: the person called answers. Only they can, and only while it rings. */
    public function accept(Request $request): JsonResponse
    {
        $me = $request->attributes->get('user');
        $id = self::callId($request);
        if ($id === null) {
            return response()->json(['error' => 'no such call'], 404);
        }
        $call = $this->calls->accept($id, $me);
        if ($call === null) {
            return response()->json(['error' => 'the call is no longer ringing'], 409);
        }

        return self::answer($call, $me);
    }

    /**
     * POST /api/call/end {"id": "..."}: cancel (the caller, while it rings),
     * decline (the person called, while it rings) or hang up.
     */
    public function end(Request $request): JsonResponse
    {
        $me = $request->attributes->get('user');
        $id = self::callId($request);
        $call = $id === null ? null : $this->calls->get($id);
        if ($call === null || ! $call->has($me)) {
            return response()->json(['error' => 'no such call'], 404);
        }
        if ($call->state !== Call::ENDED) {
            $reason = match (true) {
                $call->state === Call::ACTIVE => 'hung_up',
                $call->caller === $me => 'canceled',
                default => 'declined',
            };
            $call = $this->calls->end($call->id, $reason, $me);
        }

        return self::answer($call, $me);
    }

    /** The call's id from the request body: letters, digits and hyphens. */
    public static function callId(Request $request): ?string
    {
        $id = $request->input('id');

        return is_string($id) && preg_match('/^[a-z0-9][a-z0-9-]{0,99}$/', $id) === 1 ? $id : null;
    }

    private static function answer(?Call $call, string $me): JsonResponse
    {
        return response()
            ->json(['call' => $call?->viewFor($me)])
            ->header('Cache-Control', 'no-store');
    }
}
