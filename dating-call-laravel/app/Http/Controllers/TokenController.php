<?php

namespace App\Http\Controllers;

use App\Services\CallTokens;
use App\Services\Calls;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * POST /api/token {"id": "..."}: a connection token for the room of a call.
 * The SDK asks again (getToken) when it has to reconnect.
 */
class TokenController extends Controller
{
    public function __invoke(Request $request, Calls $calls, CallTokens $tokens): JsonResponse
    {
        $me = $request->attributes->get('user');
        $id = CallController::callId($request);
        $call = $id === null ? null : $calls->get($id);
        if ($call === null || ! $call->has($me)) {
            return response()->json(['error' => 'no such call'], 404);
        }
        $token = $tokens->forCall($call, $me);
        if ($token === null) {
            return response()->json(['error' => "the call is {$call->state}"], 409);
        }

        return response()->json(['token' => $token])->header('Cache-Control', 'no-store');
    }
}
