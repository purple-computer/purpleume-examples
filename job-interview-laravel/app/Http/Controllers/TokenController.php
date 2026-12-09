<?php

namespace App\Http\Controllers;

use App\Services\Interviews;
use App\Services\Keys;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Purpleume\AccessToken;
use Purpleume\Grants;

class TokenController extends Controller
{
    /** Seconds a token can be used to join; the SDK asks for a new one when it reconnects. */
    public const TTL = 600;

    // purpleume:excerpt start
    /**
     * POST /api/interviews/{id}/token {key?}: a token for the interview's room.
     * Signed in: an interviewer. With the key of the candidate's link: the
     * candidate. The page asks again on every reconnect (getToken).
     */
    public function __invoke(Request $request, Interviews $interviews, Keys $keys, AccessToken $tokens, string $id): JsonResponse
    {
        $interview = $interviews->get($id);
        if ($interview === null) {
            return response()->json(['error' => 'no such interview'], 404);
        }
        if ($interview['finishedAt'] !== null) {
            return response()->json(['error' => 'this interview has ended'], 410);
        }
        $interviewer = $keys->interviewerOf($request);
        $isCandidate = $interviewer === null && $keys->isCandidateKey($id, $request->json('key'));
        if ($interviewer === null && ! $isCandidate) {
            return response()->json(['error' => 'sign in, or open the link you were sent'], 403);
        }

        $identity = $isCandidate ? "candidate-{$id}" : $interviewer['id'];
        $token = $tokens->mint(
            room: $interview['room'], // from the record, never from the browser
            identity: $identity,
            name: $isCandidate ? $interview['candidateName'] : $interviewer['name'],
            metadata: json_encode(['role' => $isCandidate ? 'candidate' : 'interviewer']),
            ttl: self::TTL,
            // Written out: a token without grants allows everything. Interviewers
            // get panel chat (message: true). The candidate cannot send, and
            // panel lines go with `to` the interviewers, never to them.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: ! $isCandidate),
        );

        return response()->json(['token' => $token, 'identity' => $identity, 'role' => $isCandidate ? 'candidate' : 'interviewer']);
    }
    // purpleume:excerpt end
}
