<?php

namespace Tests\Feature;

use App\Services\Lessons;
use Tests\TestCase;

use function Purpleume\decodeToken;

class TokenTest extends TestCase
{
    public function test_the_tutor_gets_a_tutor_token_for_their_lesson_only(): void
    {
        $lesson = $this->openLesson('Mia');
        $body = $this->asTutor('Mia')->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'tutor'])
            ->assertOk()->assertJson(['role' => 'tutor'])->json();
        $claims = decodeToken($body['token'])->claims;
        $this->assertSame($lesson['room'], $claims['room']);
        $this->assertSame($body['identity'], $claims['sub']);
        $this->assertMatchesRegularExpression('/^tutor-[0-9a-f]{16}$/', $claims['sub']);
        $this->assertSame('Mia', $claims['name']);
        $this->assertSame('{"role":"tutor"}', $claims['metadata']);
        $this->assertSame(['camera', 'microphone'], $claims['grants']['sources']);
        $this->assertTrue($claims['grants']['message']);
        $this->assertTrue($claims['grants']['publish']);
        $this->assertLessThanOrEqual(600, $claims['exp'] - $claims['iat']);

        // The same identity on the next request (a reconnect).
        $again = $this->asTutor('Mia')->postJson("/api/lessons/{$lesson['room']}/token")->json('identity');
        $this->assertSame($body['identity'], $again);

        $this->asTutor('Leo')->postJson("/api/lessons/{$lesson['room']}/token")->assertForbidden();
        $this->asStudent(null)->postJson("/api/lessons/{$lesson['room']}/token")->assertForbidden();
        $this->asTutor('Mia')->postJson('/api/lessons/lesson-000000000000/token')->assertNotFound();
    }

    public function test_the_student_needs_the_link_of_this_very_lesson(): void
    {
        $lesson = $this->openLesson();
        $other = $this->openLesson();
        $cookie = $this->openLink($lesson);

        $body = $this->asStudent($cookie)->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => 'Ana'])
            ->assertOk()->assertJson(['role' => 'student'])->json();
        $claims = decodeToken($body['token'])->claims;
        $this->assertSame($lesson['room'], $claims['room']);
        $this->assertMatchesRegularExpression('/^student-[0-9a-f]{16}$/', $claims['sub']);
        $this->assertSame('Ana', $claims['name']);
        $this->assertSame('{"role":"student"}', $claims['metadata']);
        $this->assertTrue($claims['grants']['message']);

        // Reconnecting or reloading: the same participant.
        $again = $this->asStudent($cookie)->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => 'Ana'])->json('identity');
        $this->assertSame($body['identity'], $again);
        // A second browser with the same link is someone else.
        $second = $this->asStudent($this->openLink($lesson))->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => 'Ben'])->json('identity');
        $this->assertNotSame($body['identity'], $second);

        // The cookie of one lesson does not open another, nor make anyone the tutor.
        $this->asStudent($cookie)->postJson("/api/lessons/{$other['room']}/token", ['role' => 'student', 'name' => 'Ana'])->assertForbidden();
        $this->asStudent($cookie)->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'tutor'])->assertForbidden();
        $this->asStudent('made-up-cookie-value-123456')->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => 'Ana'])->assertForbidden();
    }

    public function test_student_names_are_checked(): void
    {
        $lesson = $this->openLesson();
        $cookie = $this->openLink($lesson);
        foreach (['', '   ', str_repeat('a', 41), "Ana\u{0007}", ['Ana']] as $name) {
            $this->asStudent($cookie)->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => $name])->assertStatus(422);
        }
        $this->asStudent($cookie)->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => ' 小林 '])
            ->assertOk();
    }

    public function test_lessons_and_links_end_after_three_hours(): void
    {
        $lesson = $this->openLesson();
        $cookie = $this->openLink($lesson);
        $this->travel(Lessons::LESSON_SECONDS + 1)->seconds();
        $this->asStudent($cookie)->postJson("/api/lessons/{$lesson['room']}/token", ['role' => 'student', 'name' => 'Ana'])->assertNotFound();
        $this->asTutor()->postJson("/api/lessons/{$lesson['room']}/token")->assertNotFound();
        $this->resetCookies();
        $this->get("/join/{$lesson['key']}")->assertNotFound();
    }

    public function test_token_requests_are_limited(): void
    {
        $lesson = $this->openLesson();
        for ($i = 0; $i < 30; $i++) {
            $this->asTutor()->postJson("/api/lessons/{$lesson['room']}/token")->assertOk();
        }
        $this->asTutor()->postJson("/api/lessons/{$lesson['room']}/token")->assertStatus(429);
    }

    public function test_a_missing_secret_says_what_to_do(): void
    {
        $lesson = $this->openLesson();
        config(['services.purpleume.api_secret' => '']);
        $this->app->forgetInstance(\Purpleume\AccessToken::class);
        $this->asTutor()->postJson("/api/lessons/{$lesson['room']}/token")
            ->assertStatus(500)->assertJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }
}
