<?php

namespace App\Http\Controllers;

use App\Services\CallTokens;
use App\Services\Matchmaker;
use App\Services\Visitors;
use Illuminate\Contracts\Cache\LockTimeoutException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class MatchController extends Controller
{
    public function __construct(
        private Matchmaker $matchmaker,
        private CallTokens $tokens,
    ) {
    }

    /**
     * POST /api/match: pairs the visitor with someone, or keeps them waiting.
     * The page calls it about once a second while it waits. When a match is
     * made, the answer carries a token for the new room; the browser never
     * picks the room.
     */
    public function match(Request $request): JsonResponse
    {
        $id = $request->attributes->get('visitor');

        try {
            $result = $this->matchmaker->match($id, Visitors::ip($request));
        } catch (LockTimeoutException) {
            return response()->json(['error' => 'busy, try again'], 503);
        }

        return match ($result->status) {
            'banned' => response()->json(['status' => 'banned'], 403),
            'waiting' => response()->json(['status' => 'waiting']),
            'matched' => response()->json(['status' => 'matched', 'token' => $this->tokens->mint($result->room, $id)]),
        };
    }

    /**
     * POST /api/token: a new token for the room of the visitor's current
     * match. The SDK asks for it (getToken) when it has to reconnect after the
     * first token's 10 minutes are over.
     */
    public function token(Request $request): JsonResponse
    {
        $id = $request->attributes->get('visitor');
        $call = $id === null ? null : $this->matchmaker->call($id);
        if ($call === null) {
            return response()->json(['error' => 'no match'], 404);
        }

        return response()->json(['token' => $this->tokens->mint($call->room, $id)]);
    }

    /**
     * POST /api/leave: out of the queue and out of the current match, before
     * looking for the next person or stopping.
     */
    public function leave(Request $request): Response
    {
        $id = $request->attributes->get('visitor');
        if ($id !== null) {
            try {
                $this->matchmaker->leave($id);
            } catch (LockTimeoutException) {
                // Their ticket expires 15 seconds after they stop asking anyway.
            }
        }

        return response()->noContent();
    }
}
