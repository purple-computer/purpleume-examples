<?php

namespace Tests;

use App\Http\Controllers\LessonController;
use App\Services\TutorSession;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Http\Request;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const PASSCODE = 'a passcode for the tests';

    /** @var array<string, string> tutor name => cookie value */
    private array $tutors = [];

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.tutoring.passcode' => self::PASSCODE,
        ]);
        // The pages render without the Vite build (npm run build).
        $this->withoutVite();
    }

    /** The next request is sent by this tutor, signed in (the same cookie each time). */
    protected function asTutor(string $name = 'Mia'): static
    {
        $this->resetCookies();
        $this->tutors[$name] ??= $this->app->make(TutorSession::class)->signIn(self::PASSCODE, $name, Request::create('/'))->getValue();

        return $this->withCredentials()->withUnencryptedCookie(TutorSession::COOKIE, $this->tutors[$name]);
    }

    /** The next request is sent by a student's browser with this cookie (set by the link). */
    protected function asStudent(?string $cookie): static
    {
        $this->resetCookies();
        if ($cookie !== null) {
            $this->withCredentials()->withUnencryptedCookie(LessonController::STUDENT_COOKIE, $cookie);
        }

        return $this;
    }

    /** Opens a lesson as the tutor; returns the lesson as stored. */
    protected function openLesson(string $tutor = 'Mia'): array
    {
        $room = $this->asTutor($tutor)->postJson('/api/lessons')->assertCreated()->json('room');

        return app(\App\Services\Lessons::class)->find($room);
    }

    /** Opens the student link in a fresh browser; returns the cookie it set. */
    protected function openLink(array $lesson): string
    {
        $this->resetCookies();
        $res = $this->get("/join/{$lesson['key']}")->assertRedirect("/student/{$lesson['room']}");
        $cookie = $res->getCookie(LessonController::STUDENT_COOKIE, decrypt: false);
        $this->assertTrue($cookie->isHttpOnly());

        return $cookie->getValue();
    }

    protected function resetCookies(): void
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
    }
}
