<?php

namespace App\Http\Controllers;

use App\Exceptions\MissingSetting;
use App\Services\Meetings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Str;
use Illuminate\View\View;
use Purpleume\AccessToken;
use Purpleume\Grants;
use Symfony\Component\HttpFoundation\Cookie;

class MeetingController extends Controller
{
    public const COOKIE = 'group-video-call-laravel';

    /** Seconds a token can be used to join. People already in the meeting stay connected. */
    public const TOKEN_TTL = 600;

    public function __construct(private Meetings $meetings)
    {
    }

    /**
     * POST /api/meetings { passcode }: a new meeting link. The passcode stands
     * in for your sign-in: in your app, signed-in users create meetings.
     */
    public function create(Request $request): JsonResponse
    {
        $passcode = (string) config('services.host.passcode');
        if (strlen($passcode) < 12) {
            throw new MissingSetting('Set HOST_PASSCODE to at least 12 characters in .env (see .env.example).');
        }
        if (! Meetings::samePasscode($request->json('passcode'), $passcode)) {
            return response()->json(['error' => 'wrong passcode'], 403);
        }
        $id = $this->meetings->newId();

        return response()->json(['id' => $id, 'path' => "/m/{$id}"]);
    }

    /**
     * POST /api/meetings/{id}/join { name }: anyone with the link enters a
     * name. The server makes the identity and keeps it, with the meeting, in a
     * signed cookie: the same person after a reload, and nobody can pick
     * someone else's.
     */
    public function join(Request $request, string $id): Response|JsonResponse
    {
        if ($this->meetings->roomOf($id) === null) {
            return response()->json(['error' => 'no such meeting'], 404);
        }
        $name = Meetings::cleanName($request->json('name'));
        if ($name === '') {
            return response()->json(['error' => 'enter your name'], 400);
        }
        $attendee = ['meeting' => $id, 'identity' => 'u-'.Str::uuid(), 'name' => $name];

        return response()->noContent()->withCookie(Cookie::create(
            self::COOKIE,
            $this->meetings->seal($attendee),
            expire: time() + Meetings::SESSION_SECONDS,
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        ));
    }

    // purpleume:excerpt start
    /**
     * POST /api/meetings/{id}/token: a token for the meeting's room, for the
     * person who entered their name for this meeting. The page calls it to
     * join, and again (getToken) when a reconnect needs a fresh token.
     */
    public function token(Request $request, AccessToken $tokens, string $id): JsonResponse
    {
        $room = $this->meetings->roomOf($id);
        if ($room === null) {
            return response()->json(['error' => 'no such meeting'], 404);
        }
        $attendee = $this->meetings->unseal($request->cookies->get(self::COOKIE));
        if ($attendee === null) {
            return response()->json(['error' => 'enter your name first'], 401);
        }
        // A cookie from another meeting does not open this one.
        if ($attendee['meeting'] !== $id) {
            return response()->json(['error' => 'enter your name for this meeting'], 403);
        }

        return response()->json(['token' => $tokens->mint(
            // Both from the server: the room from the signed meeting id, the
            // identity and the name from the signed cookie.
            room: $room,
            identity: $attendee['identity'],
            name: $attendee['name'],
            ttl: self::TOKEN_TTL,
            // Written out: a token without grants allows everything. Screen
            // share needs 'screen' in sources; nobody here sends messages.
            grants: new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone', 'screen'], message: false),
        )]);
    }
    // purpleume:excerpt end

    /**
     * GET /m/{id}, the meeting link. An id this server did not make is a 404;
     * the token route checks it again, since that check is the one that matters.
     */
    public function show(string $id): View
    {
        abort_if($this->meetings->roomOf($id) === null, 404, 'No such meeting.');

        return view('meeting');
    }
}
