<?php

namespace App\Http\Controllers;

use App\Services\Lessons;
use App\Services\TutorSession;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** The tutor's sign-in and Open a lesson. */
class TutorController extends Controller
{
    public function __construct(private TutorSession $session, private Lessons $lessons)
    {
    }

    public function signIn(Request $request): JsonResponse
    {
        $name = LessonController::cleanName($request->input('name')) ?? 'Tutor';
        $cookie = $this->session->signIn($request->input('passcode'), $name, $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->json(['name' => $name])->withCookie($cookie);
    }

    public function signOut(): JsonResponse
    {
        return response()->json(['ok' => true])->withCookie($this->session->signOut());
    }

    public function open(Request $request): JsonResponse
    {
        $lesson = $this->lessons->open($request->attributes->get('tutor'));

        return response()->json(['room' => $lesson['room'], 'url' => url("/lessons/{$lesson['room']}")], 201);
    }
}
