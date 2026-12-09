<?php

namespace App\Http\Controllers;

use App\Services\AgentSession;
use App\Services\CallTokens;
use App\Services\Tickets;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;

/** The agents' console. All but the session routes are behind the "agent" middleware. */
class AgentController extends Controller
{
    public function __construct(
        private Tickets $tickets,
        private CallTokens $tokens,
        private PurpleumeClient $purpleume,
    ) {
    }

    /** GET /api/agent/session */
    public function session(Request $request, AgentSession $agents): JsonResponse
    {
        $agents->passcode(); // says what to do when AGENT_PASSCODE is missing
        $agent = $agents->agent($request);

        return response()->json($agent ? ['signedIn' => true, 'name' => $agent['name']] : ['signedIn' => false]);
    }

    /** POST /api/agent/session {"passcode", "name"}: the mock sign-in. */
    public function signIn(Request $request, AgentSession $agents): JsonResponse
    {
        $name = VisitorController::clean($request->input('name'), 40) ?: 'Support';
        $cookie = $agents->signIn($request->input('passcode'), $name, $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->json(['signedIn' => true, 'name' => $name])->withCookie($cookie);
    }

    /** DELETE /api/agent/session */
    public function signOut(AgentSession $agents): JsonResponse
    {
        return response()->json(['signedIn' => false])->withCookie($agents->signOut());
    }

    /** GET /api/agent/queue: who is waiting, asked every two seconds. */
    public function queue(): JsonResponse
    {
        $now = now()->getTimestampMs();

        return response()->json(['waiting' => array_map(fn ($t) => [
            'id' => $t['id'],
            'name' => $t['name'],
            'page' => $t['page'],
            'site' => $t['origin'],
            'waitedSeconds' => max(0, intdiv($now - $t['createdAt'], 1000)),
        ], $this->tickets->waiting())]);
    }

    /** POST /api/agent/accept {"id"}: answers a visitor. Two agents cannot answer the same one. */
    public function accept(Request $request): JsonResponse
    {
        $agent = $request->attributes->get('agent');
        $id = $request->input('id');
        $t = is_string($id) ? $this->tickets->accept($id, $agent['identity'], $agent['name']) : null;
        if ($t === null) {
            return response()->json(['error' => 'someone else answered, or the visitor left'], 409);
        }

        return response()->json([
            'token' => $this->tokens->mint($t, $agent['identity'], $agent['name'], agent: true),
            'visitor' => ['name' => $t['name'], 'page' => $t['page'], 'site' => $t['origin']],
        ]);
    }

    /** POST /api/agent/token {"id"}: a new token for the agent's own call (reconnecting). */
    public function token(Request $request): JsonResponse
    {
        $agent = $request->attributes->get('agent');
        $t = $this->tickets->get((string) $request->input('id'));
        if ($t === null || $t['state'] !== 'accepted' || $t['agent'] !== $agent['identity']) {
            return response()->json(['error' => 'no such call'], 404);
        }

        return response()->json(['token' => $this->tokens->mint($t, $agent['identity'], $agent['name'], agent: true)]);
    }

    /** POST /api/agent/end {"id"}: hangs up the agent's own call. */
    public function end(Request $request): JsonResponse
    {
        $agent = $request->attributes->get('agent');
        $t = $this->tickets->get((string) $request->input('id'));
        if ($t === null || $t['agent'] !== $agent['identity']) {
            return response()->json(['error' => 'no such call'], 404);
        }
        $this->endCall($t['id']);

        return response()->json(['status' => 'ended']);
    }

    /** Ends a call. When it had been answered, closes the room, which disconnects whoever is still in it. */
    public function endCall(string $id): void
    {
        $before = $this->tickets->end($id);
        if (($before['state'] ?? null) !== 'accepted') {
            return;
        }
        try {
            $this->purpleume->rooms->close(Tickets::roomOf($id));
        } catch (ApiException $e) {
            // not_found: nobody is in the room any more.
            if ($e->errorCode !== 'not_found') {
                Log::error('closing the room failed', ['room' => Tickets::roomOf($id), 'error' => $e->errorCode]);
            }
        }
    }
}
