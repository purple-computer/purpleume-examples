<?php

namespace App\Http\Controllers;

use App\Services\Stage;
use App\Services\WebinarTokens;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Purpleume\Exception\ApiException;
use Purpleume\PurpleumeClient;

/** The token, the stage (approved questions) and the upvotes. */
class StageController extends Controller
{
    public const MAX_QUESTION = 300;

    public function __construct(private Stage $stage, private PurpleumeClient $purpleume)
    {
    }

    /** A token for the webinar room, by role. The SDK calls it again (getToken) when it reconnects. */
    public function token(Request $request, WebinarTokens $tokens): JsonResponse
    {
        $person = $request->attributes->get('person');

        return response()->json(['token' => $tokens->mint($person), 'role' => $person['role'], 'identity' => $person['identity']]);
    }

    /** The questions on stage, for a page that joins late. */
    public function index(): JsonResponse
    {
        return response()->json(['questions' => $this->stage->questions()]);
    }

    // purpleume:excerpt start
    /**
     * A presenter approves a question: {"key", "text", "asker"}. It is saved
     * first, then sent to everyone in the room on the topic "stage".
     */
    public function approve(Request $request): JsonResponse
    {
        $person = $request->attributes->get('person');
        if ($person['role'] !== 'presenter') {
            return response()->json(['error' => 'only presenters approve questions'], 403);
        }
        $key = $request->input('key');
        $text = mb_substr(trim((string) $request->input('text')), 0, self::MAX_QUESTION);
        $asker = mb_substr(trim((string) $request->input('asker')), 0, 40);
        // "<asker's identity>:<question id>", from the message's verified sender.
        if (! is_string($key) || ! preg_match('/^attendee-[\w-]{1,20}:[\w-]{1,40}$/', $key) || $text === '') {
            return response()->json(['error' => 'send {"key", "text", "asker"}'], 422);
        }
        $approved = $this->stage->approve($key, $text, $asker, $person['identity']);
        if ($approved === null) {
            return response()->json(['error' => 'the stage is full'], 409);
        }
        [$question, $created] = $approved;
        if ($created) {
            $this->sendToRoom('stage', $question);
        }

        return response()->json(['question' => $question, 'sent' => $created]);
    }
    // purpleume:excerpt end

    /** One upvote per identity for a question on stage; the new count goes to everyone on the topic "votes". */
    public function vote(Request $request): JsonResponse
    {
        $key = (string) $request->input('key');
        $votes = $this->stage->vote($key, $request->attributes->get('person')['identity']);
        if ($votes === null) {
            return response()->json(['error' => 'no such question on stage'], 404);
        }
        if ($votes === false) {
            return response()->json(['error' => 'you voted for this question already'], 409);
        }
        $this->sendToRoom('votes', ['key' => $key, 'votes' => $votes]);

        return response()->json(['key' => $key, 'votes' => $votes]);
    }

    /**
     * A message from the server: it arrives without `from`, which is how
     * pages tell it from a message an attendee could have sent.
     */
    private function sendToRoom(string $topic, array $payload): void
    {
        try {
            $this->purpleume->rooms->sendMessage(config('services.webinar.room'), ['topic' => $topic, 'payload' => json_encode($payload)]);
        } catch (ApiException $e) {
            // not_found: the room is not open; pages that join later read GET /api/stage.
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }
    }
}
