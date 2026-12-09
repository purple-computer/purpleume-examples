<?php

namespace App\Http\Controllers;

use App\Services\Classes;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Purpleume\AccessToken;
use Purpleume\Exception\ApiException;
use Purpleume\Grants;
use Purpleume\PurpleumeClient;
use Symfony\Component\HttpFoundation\Cookie;

class ClassController extends Controller
{
    public const COOKIE = 'online-class-session';

    /** Seconds a token can be used to join; people already in the class stay connected. */
    public const TOKEN_TTL = 600;

    public function __construct(private Classes $classes)
    {
    }

    /**
     * POST /api/teacher { passcode }: the passcode stands in for your sign-in.
     * The server makes the class code and the room name. The route allows few
     * tries per address (throttle:passcode), so the passcode cannot be guessed.
     */
    public function teacher(Request $request): JsonResponse
    {
        $passcode = $request->json('passcode');
        $expected = (string) config('services.teacher.passcode');
        if (! is_string($passcode) || ! hash_equals(hash('sha256', $expected), hash('sha256', $passcode))) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }
        $code = $this->classes->create();

        return $this->withSession($request, response()->json(['code' => $code]), ['role' => 'teacher', 'code' => $code, 'identity' => Classes::TEACHER_IDENTITY]);
    }

    /**
     * POST /api/join { code, name }: a student joins with the class code. The
     * server makes their identity and looks up the room.
     */
    public function join(Request $request): JsonResponse
    {
        $code = $request->json('code');
        $code = is_string($code) ? strtoupper(trim($code)) : '';
        $name = Classes::cleanName($request->json('name'));
        if ($name === '') {
            return response()->json(['error' => 'enter your name'], 400);
        }
        $identity = Classes::isCode($code) ? $this->classes->addStudent($code) : null;
        if ($identity === null) {
            return response()->json(['error' => 'no class with this code'], 404);
        }

        return $this->withSession($request, response()->json(['code' => $code]), ['role' => 'student', 'code' => $code, 'identity' => $identity, 'name' => $name]);
    }

    /**
     * GET /api/me: who the visitor is in which class, so that a reload goes
     * back into the class. A student page also asks after it may have missed
     * a message.
     */
    public function me(Request $request): JsonResponse
    {
        $session = $this->session($request);
        if ($session === null) {
            return response()->json(['role' => null]);
        }
        if ($this->classes->get($session['code']) === null) {
            return response()->json(['role' => null, 'ended' => true]);
        }
        if ($session['role'] === 'teacher') {
            return response()->json(['role' => 'teacher', 'code' => $session['code']]);
        }

        return response()->json([
            'role' => 'student',
            'code' => $session['code'],
            'name' => $session['name'],
            'allowed' => $this->classes->isAllowed($session['code'], $session['identity']),
        ]);
    }

    // purpleume:excerpt start
    /**
     * POST /api/token: a token for the visitor's class. The room and the
     * identity come from the session; whether a student may publish comes from
     * the class, where only the teacher can change it. The page asks again to
     * join after Allow to speak, and the SDK asks (getToken) when it reconnects.
     */
    public function token(Request $request, AccessToken $tokens): JsonResponse
    {
        $session = $this->session($request);
        if ($session === null) {
            return response()->json(['error' => 'not in a class'], 404);
        }
        $class = $this->classes->get($session['code']);
        if ($class === null) {
            return response()->json(['error' => 'the class has ended'], 410);
        }

        $teacher = $session['role'] === 'teacher';
        $allowed = $teacher || $this->classes->isAllowed($session['code'], $session['identity']);

        return response()->json(['token' => $tokens->mint(
            room: $class['room'],
            identity: $session['identity'],
            name: $teacher ? 'Teacher' : $session['name'],
            metadata: json_encode(['role' => $session['role']]),
            ttl: self::TOKEN_TTL,
            // Written out: a token without grants allows everything. A student who
            // is not allowed to speak watches, listens and chats; publishing is refused.
            grants: $allowed
                ? new Grants(publish: true, subscribe: true, sources: $teacher ? ['camera', 'microphone', 'screen'] : ['camera', 'microphone'], message: true)
                : new Grants(publish: false, subscribe: true, sources: [], message: true),
            // Moderate this participant's video, whatever the project's default is.
            moderation: true,
        )]);
    }
    // purpleume:excerpt end

    /**
     * POST /api/speak { identity, allowed }: the teacher lets a student speak,
     * or stops them. Grants are fixed for the connection a token opens, so the
     * server records the decision and tells the student's page, which joins
     * again with a new token.
     */
    public function speak(Request $request, PurpleumeClient $purpleume): JsonResponse
    {
        $session = $this->teacherSession($request);
        if ($session === null) {
            return response()->json(['error' => 'teachers only'], 403);
        }
        $code = $session['code'];
        $identity = $request->json('identity');
        $allowed = $request->json('allowed') === true;
        if (! is_string($identity) || ! $this->classes->isStudent($code, $identity)) {
            return response()->json(['error' => 'no such student in this class'], 404);
        }
        $room = $this->classes->get($code)['room'];
        $this->classes->setAllowed($code, $identity, $allowed);

        // Stopping does not wait for the student's page: from now on the room
        // forwards nothing this identity publishes. Allowing again lifts that first.
        $muted = self::ignoreAbsent(fn () => $purpleume->participants->mute($room, $identity, ['muted' => ! $allowed, 'sources' => ['camera', 'microphone']]));
        // Sent by the server, so it arrives without `from`: the student's page
        // trusts only such messages on this topic.
        $delivered = self::ignoreAbsent(fn () => $purpleume->rooms->sendMessage($room, ['topic' => 'speak', 'payload' => json_encode(['allowed' => $allowed]), 'to' => [$identity]]));

        return response()->json(['allowed' => $allowed, 'delivered' => $delivered && $muted]);
    }

    /**
     * POST /api/end: the teacher ends the class. The code goes first, so that
     * nobody gets a new token, then the room is closed, which disconnects everyone.
     */
    public function end(Request $request, PurpleumeClient $purpleume): Response|JsonResponse
    {
        $session = $this->teacherSession($request);
        if ($session === null) {
            return response()->json(['error' => 'teachers only'], 403);
        }
        $class = $this->classes->get($session['code']);
        $this->classes->end($session['code']);
        if ($class !== null) {
            self::ignoreAbsent(fn () => $purpleume->rooms->close($class['room']));
        }

        return $this->endSession($request);
    }

    /** POST /api/leave: a student leaves. To come back they join again with the code. */
    public function leave(Request $request): Response
    {
        return $this->endSession($request);
    }

    /** @return array{role: string, code: string, identity: string, name?: string}|null */
    private function session(Request $request): ?array
    {
        return $this->classes->session($request->cookies->get(self::COOKIE));
    }

    /** The session of the teacher of a class, or null for anyone else. */
    private function teacherSession(Request $request): ?array
    {
        $session = $this->session($request);

        return $session !== null && $session['role'] === 'teacher' ? $session : null;
    }

    private function withSession(Request $request, JsonResponse $response, array $session): JsonResponse
    {
        return $response->withCookie(Cookie::create(
            self::COOKIE,
            $this->classes->startSession($session),
            expire: time() + Classes::CLASS_SECONDS,
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        ));
    }

    private function endSession(Request $request): Response
    {
        $this->classes->endSession($request->cookies->get(self::COOKIE));

        return response()->noContent()->withCookie(Cookie::create(self::COOKIE, '', expire: 1, httpOnly: true, sameSite: Cookie::SAMESITE_LAX));
    }

    /** Runs a REST call; false when the student (or the room) is not there right now. */
    private static function ignoreAbsent(Closure $call): bool
    {
        try {
            $call();

            return true;
        } catch (ApiException $e) {
            if ($e->errorCode === 'not_found') {
                return false;
            }
            throw $e;
        }
    }
}
