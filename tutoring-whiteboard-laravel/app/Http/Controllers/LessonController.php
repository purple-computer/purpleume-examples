<?php

namespace App\Http\Controllers;

use App\Services\Lessons;
use App\Services\LessonTokens;
use App\Services\TutorSession;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\View\View;
use Symfony\Component\HttpFoundation\Cookie;

/** The pages, the student link and the token route. */
class LessonController extends Controller
{
    /** The student's browser: a random session, set when they open the link. */
    public const STUDENT_COOKIE = 'tutoring-student';

    public function __construct(private Lessons $lessons, private TutorSession $session)
    {
    }

    /** The tutor's start page: sign in, Open a lesson, and their open lessons. */
    public function home(Request $request): View
    {
        $tutor = $this->session->tutor($request);

        return view('home', ['tutor' => $tutor, 'lessons' => $tutor ? $this->lessons->forTutor($tutor['id']) : []]);
    }

    /** The tutor joins here, and copies the student link from the page. */
    public function tutorPage(Request $request, string $room): View|Response
    {
        $lesson = $this->lessons->find($room);
        if ($lesson === null || $lesson['tutor'] !== $request->attributes->get('tutor')['id']) {
            return response()->view('expired', status: 404);
        }

        return view('lesson', ['lesson' => $lesson, 'role' => 'tutor', 'studentUrl' => url("/join/{$lesson['key']}")]);
    }

    /** The link the tutor sent: a session cookie for this browser, then the lesson page without the key in the address bar. */
    public function join(Request $request, string $key): RedirectResponse|Response
    {
        $started = $this->lessons->startStudent($key);
        if ($started === null) {
            return response()->view('expired', status: 404);
        }
        [$lesson, $session] = $started;

        return redirect("/student/{$lesson['room']}")->withCookie(Cookie::create(
            self::STUDENT_COOKIE,
            $session,
            expire: $lesson['expiresAt'],
            path: '/',
            secure: $request->isSecure(),
            httpOnly: true,
            sameSite: Cookie::SAMESITE_LAX,
        ));
    }

    public function studentPage(Request $request, string $room): View|Response
    {
        $lesson = $this->lessons->find($room);
        if ($lesson === null || $this->lessons->studentRoom($request->cookies->get(self::STUDENT_COOKIE)) !== $room) {
            return response()->view('expired', status: 403);
        }

        return view('lesson', ['lesson' => $lesson, 'role' => 'student', 'studentUrl' => null]);
    }

    /**
     * A connection token for the lesson's room. The page says which seat it
     * asks for; the server checks the cookie for that seat: the tutor who
     * opened the lesson, or a browser that opened its student link.
     */
    public function token(Request $request, LessonTokens $tokens, string $room): JsonResponse
    {
        $lesson = $this->lessons->find($room);
        if ($lesson === null) {
            return response()->json(['error' => 'no such lesson, or it has ended'], 404);
        }
        if ($request->input('role') === 'student') {
            $session = $request->cookies->get(self::STUDENT_COOKIE);
            if ($this->lessons->studentRoom($session) !== $lesson['room']) {
                return response()->json(['error' => 'open the link your tutor sent'], 403);
            }
            $name = self::cleanName($request->input('name'));
            if ($name === null) {
                return response()->json(['error' => 'name: 1 to 40 characters'], 422);
            }
            // The same browser comes back as the same participant after a
            // reconnect (getToken) or a reload.
            $role = 'student';
            $identity = 'student-'.substr(hash('sha256', "identity\n{$session}"), 0, 16);
        } else {
            $tutor = $this->session->tutor($request);
            if ($tutor === null || $tutor['id'] !== $lesson['tutor']) {
                return response()->json(['error' => 'only the tutor who opened the lesson'], 403);
            }
            [$role, $name] = ['tutor', $tutor['name']];
            $identity = 'tutor-'.substr(hash('sha256', "{$tutor['id']}\n{$lesson['room']}"), 0, 16);
        }

        return response()->json([
            'token' => $tokens->mint($lesson, $role, $identity, $name),
            'identity' => $identity,
            'role' => $role,
        ]);
    }

    /** A display name of 1 to 40 characters without control characters, or null. */
    public static function cleanName(mixed $value): ?string
    {
        $name = is_string($value) ? trim($value) : '';
        if ($name === '' || mb_strlen($name) > 40 || preg_match('/\p{Cc}/u', $name) !== 0) {
            return null;
        }

        return $name;
    }
}
