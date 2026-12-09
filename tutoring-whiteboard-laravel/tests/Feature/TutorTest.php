<?php

namespace Tests\Feature;

use App\Services\TutorSession;
use Tests\TestCase;

class TutorTest extends TestCase
{
    public function test_the_passcode_signs_the_tutor_in(): void
    {
        $this->postJson('/api/tutor/session', ['passcode' => 'wrong', 'name' => 'Mia'])->assertUnauthorized();
        $res = $this->postJson('/api/tutor/session', ['passcode' => self::PASSCODE, 'name' => 'Mia'])
            ->assertOk()->assertJson(['name' => 'Mia']);
        $cookie = $res->getCookie(TutorSession::COOKIE, decrypt: false);
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());

        $this->withUnencryptedCookie(TutorSession::COOKIE, $cookie->getValue())->get('/')->assertSee('Signed in as Mia')->assertSee('Open a lesson');
        $this->resetCookies();
        $this->withUnencryptedCookie(TutorSession::COOKIE, $cookie->getValue().'x')->get('/')->assertSee('Passcode');
    }

    public function test_a_short_passcode_is_refused_with_what_to_do(): void
    {
        config(['services.tutoring.passcode' => 'short']);
        $this->postJson('/api/tutor/session', ['passcode' => 'short'])
            ->assertStatus(500)->assertJson(['error' => 'Set TUTOR_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_only_a_tutor_opens_lessons_and_sees_their_own(): void
    {
        $this->postJson('/api/lessons')->assertUnauthorized();
        $this->get('/lessons/lesson-000000000000')->assertRedirect('/');

        $lesson = $this->openLesson('Mia');
        $this->assertMatchesRegularExpression('/^lesson-[0-9a-f]{12}$/', $lesson['room']);
        $this->asTutor('Mia')->get("/lessons/{$lesson['room']}")->assertOk()
            ->assertSee("/join/{$lesson['key']}")->assertSee('Join the lesson as the tutor');
        $this->asTutor('Mia')->get('/')->assertSee($lesson['room']);

        // Another tutor neither sees the page nor the link.
        $this->asTutor('Leo')->get("/lessons/{$lesson['room']}")->assertNotFound()->assertDontSee($lesson['key']);
        $this->asTutor('Leo')->get('/')->assertDontSee($lesson['room']);
    }

    public function test_sign_in_attempts_are_limited(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->postJson('/api/tutor/session', ['passcode' => 'wrong'])->assertUnauthorized();
        }
        $this->postJson('/api/tutor/session', ['passcode' => self::PASSCODE])->assertStatus(429);
    }
}
