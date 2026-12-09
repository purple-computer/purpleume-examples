<?php

namespace App\Http\Controllers;

use App\Services\Interviews;
use App\Services\Keys;
use App\Services\Recorder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;
use RuntimeException;

/** The interviewers' routes (behind the "signed-in" middleware), and the candidate's consent. */
class InterviewController extends Controller
{
    /** The recorder's identity: its tile is hidden, and nobody can remove it from the page. */
    public const RECORDER_IDENTITY = 'recorder';

    public function __construct(private Interviews $interviews, private Recorder $recorder)
    {
    }

    /** GET /api/interviews */
    public function index(): JsonResponse
    {
        return response()->json(array_map(fn ($i) => [
            'id' => $i['id'], 'candidateName' => $i['candidateName'], 'position' => $i['position'],
            'consentAt' => $i['consentAt'], 'finishedAt' => $i['finishedAt'],
        ], $this->interviews->list()));
    }

    /**
     * POST /api/interviews {candidateName, position}: the answer carries the
     * candidate's link. The key in it is an HMAC, not stored anywhere, and it
     * comes after #, so the browser never sends it with the page request.
     */
    public function store(Request $request, Keys $keys): JsonResponse
    {
        $candidateName = Interviews::cleanText($request->json('candidateName'), 80);
        $position = Interviews::cleanText($request->json('position'), 80);
        if ($candidateName === null || $position === null) {
            return response()->json(['error' => 'candidate name and position: 1 to 80 characters'], 400);
        }
        $interview = $this->interviews->create($candidateName, $position);

        return response()->json(['id' => $interview['id'], 'candidateLink' => "/i/{$interview['id']}#k={$keys->candidateKey($interview['id'])}"]);
    }

    /** GET /api/interviews/{id}: what the interviewer page shows and polls. */
    public function show(Request $request, string $id): JsonResponse
    {
        $i = $this->interviews->get($id);
        if ($i === null) {
            return $this->noSuchInterview();
        }
        $me = $request->attributes->get('interviewer');

        return response()->json([
            'me' => $me,
            'candidateName' => $i['candidateName'],
            'position' => $i['position'],
            'consentAt' => $i['consentAt'],
            'recording' => $i['recording'],
            'finishedAt' => $i['finishedAt'],
            'criteria' => Interviews::CRITERIA,
            'card' => $i['scorecards'][$me['id']] ?? null,
            'recorderReady' => $this->recorder->ready(),
        ]);
    }

    /** GET /api/interviews/{id}/summary: every interviewer's scores and notes. */
    public function summary(string $id): JsonResponse
    {
        $i = $this->interviews->get($id);
        if ($i === null) {
            return $this->noSuchInterview();
        }

        return response()->json([
            'candidateName' => $i['candidateName'], 'position' => $i['position'], 'room' => $i['room'],
            'consentAt' => $i['consentAt'], 'finishedAt' => $i['finishedAt'], 'recording' => $i['recording'],
            'criteria' => Interviews::CRITERIA, 'totals' => Interviews::summary($i), 'cards' => array_values($i['scorecards']),
        ]);
    }

    /**
     * POST /api/interviews/{id}/consent {key, consent: true}: the candidate
     * agrees to be recorded. Stored with the time; recording starts only after.
     */
    public function consent(Request $request, Keys $keys, string $id): JsonResponse
    {
        if ($this->interviews->get($id) === null || ! $keys->isCandidateKey($id, $request->json('key'))) {
            return $this->noSuchInterview();
        }
        if ($request->json('consent') !== true) {
            return response()->json(['error' => 'consent: true'], 400);
        }
        $this->interviews->update($id, fn ($i) => [...$i, 'consentAt' => $i['consentAt'] ?? Interviews::now()]);

        return response()->json(['ok' => true]);
    }

    /**
     * PUT /api/interviews/{id}/scorecard {scores, notes}: the signed-in
     * interviewer's own scorecard. The candidate has no route that reads it.
     */
    public function scorecard(Request $request, string $id): JsonResponse
    {
        $me = $request->attributes->get('interviewer');
        $card = Interviews::cleanScorecard($request->json()->all(), $me['name']);
        if ($card === null) {
            return response()->json(['error' => 'scores: 1 to 5 for known criteria; notes: up to 5,000 characters'], 400);
        }
        $saved = $this->interviews->update($id, function ($i) use ($me, $card) {
            $i['scorecards'][$me['id']] = $card;

            return $i;
        });

        return $saved === null ? $this->noSuchInterview() : response()->json(['savedAt' => $card['updatedAt']]);
    }

    /**
     * POST /api/interviews/{id}/record: asks the Go recorder to join the room.
     * Refused until the candidate's consent is stored.
     */
    public function record(string $id): JsonResponse
    {
        if (! $this->recorder->ready()) {
            return response()->json(['error' => 'Set RECORDER_URL and RECORDER_SECRET (16 or more characters) to record (see the README).'], 500);
        }
        $i = $this->interviews->get($id);
        if ($i === null) {
            return $this->noSuchInterview();
        }
        if ($i['consentAt'] === null) {
            return response()->json(['error' => 'the candidate has not agreed to be recorded'], 409);
        }
        if (in_array($i['recording']['state'], ['starting', 'recording'], true)) {
            return response()->json(['state' => $i['recording']['state']]);
        }
        $this->interviews->update($id, fn ($i) => [...$i, 'recording' => ['state' => 'starting', 'files' => []]]);
        try {
            $this->recorder->start($i['room']);
        } catch (RuntimeException $e) {
            $this->interviews->update($id, fn ($i) => [...$i, 'recording' => ['state' => 'failed', 'files' => [], 'error' => $e->getMessage()]]);

            return response()->json(['error' => "the recorder did not start: {$e->getMessage()}"], 502);
        }

        return response()->json(['state' => 'starting']);
    }

    /**
     * POST /api/interviews/{id}/remove {identity}: disconnects someone who
     * joined the wrong interview. Without a ban: the candidate may come back.
     */
    public function remove(Request $request, PurpleumeClient $purpleume, string $id): JsonResponse
    {
        $i = $this->interviews->get($id);
        if ($i === null) {
            return $this->noSuchInterview();
        }
        $identity = $request->json('identity');
        if (! is_string($identity) || preg_match('/^[\w.:@-]{1,128}$/', $identity) !== 1
            || $identity === $request->attributes->get('interviewer')['id'] || $identity === self::RECORDER_IDENTITY) {
            return response()->json(['error' => 'identity: someone else in the room'], 400);
        }
        try {
            $purpleume->participants->remove($i['room'], $identity);
        } catch (ApiException $e) {
            if ($e->errorCode === 'not_found') {
                return response()->json(['error' => 'not in the room'], 404);
            }
            throw $e;
        }

        return response()->json(['removed' => $identity]);
    }

    private function noSuchInterview(): JsonResponse
    {
        return response()->json(['error' => 'no such interview'], 404);
    }
}
