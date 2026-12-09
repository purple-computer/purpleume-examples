<?php

namespace Tests\Feature;

use App\Http\Controllers\ClassController;
use App\Services\Classes;
use Purpleume\Http\Response;
use Tests\TestCase;

use function Purpleume\decodeToken;

class ClassTest extends TestCase
{
    /** @return array{teacher: string, code: string, room: string} */
    private function startClass(): array
    {
        $res = $this->as(null, 'POST', '/api/teacher', ['passcode' => self::TEACHER_PASSCODE])->assertOk();
        $code = $res->json('code');

        return ['teacher' => $this->cookieOf($res), 'code' => $code, 'room' => $this->app->make(Classes::class)->get($code)['room']];
    }

    /** @return array{cookie: string, identity: string} */
    private function joinAs(string $code, string $name = 'Ada'): array
    {
        $cookie = $this->cookieOf($this->as(null, 'POST', '/api/join', ['code' => $code, 'name' => $name])->assertOk());

        return ['cookie' => $cookie, 'identity' => $this->claims($cookie)['sub']];
    }

    private function claims(string $cookie): array
    {
        return decodeToken($this->as($cookie, 'POST', '/api/token')->assertOk()->json('token'))->claims;
    }

    /** The REST calls sent so far, as [method, path, body]. */
    private function calls(): array
    {
        return array_map(fn ($r) => [$r->method, parse_url($r->url, PHP_URL_PATH), json_decode((string) $r->body, true)], $this->api->requests);
    }

    private static function notFound(): Response
    {
        return new Response(404, ['content-type' => 'application/json'], json_encode(['error' => ['code' => 'not_found', 'message' => 'not found']]));
    }

    public function test_healthz_and_the_page_are_served(): void
    {
        $this->withoutVite();
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('Online class')->assertSee('Teach a class');
    }

    public function test_a_wrong_passcode_starts_no_class(): void
    {
        foreach (['wrong', '', 123, null] as $passcode) {
            $this->as(null, 'POST', '/api/teacher', ['passcode' => $passcode])->assertUnauthorized();
        }
    }

    public function test_the_teachers_token_allows_camera_microphone_and_screen_in_the_class_room(): void
    {
        ['teacher' => $teacher, 'code' => $code, 'room' => $room] = $this->startClass();
        $this->assertTrue(Classes::isCode($code));
        $res = $this->as($teacher, 'POST', '/api/token');
        $this->assertStringContainsString('no-store', $res->headers->get('cache-control'));
        $c = decodeToken($res->json('token'))->claims;
        $this->assertSame($room, $c['room']);
        $this->assertSame(Classes::TEACHER_IDENTITY, $c['sub']);
        $this->assertSame('Teacher', $c['name']);
        $this->assertSame('{"role":"teacher"}', $c['metadata']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone', 'screen'], 'message' => true], $c['grants']);
        $this->assertTrue($c['moderation']);
        $this->assertSame(ClassController::TOKEN_TTL, $c['exp'] - $c['iat']);
    }

    public function test_a_student_joins_with_the_code_and_gets_a_token_that_cannot_publish(): void
    {
        ['code' => $code, 'room' => $room] = $this->startClass();
        $this->as(null, 'POST', '/api/join', ['code' => 'ZZZZZZ', 'name' => 'Ada'])->assertNotFound();
        $this->as(null, 'POST', '/api/join', ['code' => $code, 'name' => "  \x07 "])->assertStatus(400);
        $res = $this->as(null, 'POST', '/api/join', ['code' => strtolower($code), 'name' => " Ada\u{200B}  Lovelace "])->assertOk();
        $cookie = $res->headers->getCookies()[0];
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());

        $c = $this->claims($this->cookieOf($res));
        $this->assertSame($room, $c['room']);
        $this->assertMatchesRegularExpression('/^s-[0-9a-f-]{36}$/', $c['sub']);
        $this->assertSame('Ada Lovelace', $c['name']);
        $this->assertEquals(['publish' => false, 'subscribe' => true, 'sources' => [], 'message' => true], $c['grants']);
        // Without a session, or with a forged one, there is no token.
        $this->as(null, 'POST', '/api/token')->assertNotFound();
        $this->as('forged', 'POST', '/api/token')->assertNotFound();
    }

    public function test_allow_to_speak_lifts_the_mute_tells_the_student_and_gives_a_token_that_publishes(): void
    {
        ['teacher' => $teacher, 'code' => $code, 'room' => $room] = $this->startClass();
        $student = $this->joinAs($code);
        $this->as($teacher, 'POST', '/api/speak', ['identity' => $student['identity'], 'allowed' => true])
            ->assertExactJson(['allowed' => true, 'delivered' => true]);
        $this->assertSame([
            ['POST', "/v1/rooms/{$room}/participants/{$student['identity']}/mute", ['muted' => false, 'sources' => ['camera', 'microphone']]],
            ['POST', "/v1/rooms/{$room}/messages", ['topic' => 'speak', 'payload' => '{"allowed":true}', 'to' => [$student['identity']]]],
        ], $this->calls());
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => true], $this->claims($student['cookie'])['grants']);
        $this->as($student['cookie'], 'GET', '/api/me')->assertJson(['role' => 'student', 'allowed' => true, 'name' => 'Ada']);

        $this->api->requests = [];
        $this->as($teacher, 'POST', '/api/speak', ['identity' => $student['identity'], 'allowed' => false])->assertOk();
        $this->assertSame(['POST', "/v1/rooms/{$room}/participants/{$student['identity']}/mute", ['muted' => true, 'sources' => ['camera', 'microphone']]], $this->calls()[0]);
        $this->assertFalse($this->claims($student['cookie'])['grants']['publish']);
    }

    public function test_a_student_who_is_not_connected_right_now_is_reported_as_not_delivered(): void
    {
        ['teacher' => $teacher, 'code' => $code] = $this->startClass();
        $student = $this->joinAs($code);
        $this->fakeApi(self::notFound(), self::notFound());
        $this->as($teacher, 'POST', '/api/speak', ['identity' => $student['identity'], 'allowed' => true])
            ->assertExactJson(['allowed' => true, 'delivered' => false]);
    }

    public function test_only_the_teacher_of_the_class_can_allow_speaking_or_end_the_class(): void
    {
        $a = $this->startClass();
        $b = $this->startClass();
        $student = $this->joinAs($a['code']);
        $this->as($student['cookie'], 'POST', '/api/speak', ['identity' => $student['identity'], 'allowed' => true])->assertForbidden();
        // The teacher of another class.
        $this->as($b['teacher'], 'POST', '/api/speak', ['identity' => $student['identity'], 'allowed' => true])->assertNotFound();
        $this->as($student['cookie'], 'POST', '/api/end')->assertForbidden();
        $this->as(null, 'POST', '/api/end')->assertForbidden();
        $this->assertSame([], $this->api->requests);
    }

    public function test_ending_the_class_closes_the_room_and_no_more_tokens_are_given(): void
    {
        ['teacher' => $teacher, 'code' => $code, 'room' => $room] = $this->startClass();
        $student = $this->joinAs($code);
        $this->as($teacher, 'POST', '/api/end')->assertNoContent();
        $this->assertSame([['DELETE', "/v1/rooms/{$room}", null]], $this->calls());
        $this->as($student['cookie'], 'POST', '/api/token')->assertStatus(410);
        $this->as($student['cookie'], 'GET', '/api/me')->assertExactJson(['role' => null, 'ended' => true]);
        $this->as(null, 'POST', '/api/join', ['code' => $code, 'name' => 'Late'])->assertNotFound();
    }

    public function test_leaving_ends_the_session(): void
    {
        ['code' => $code] = $this->startClass();
        $student = $this->joinAs($code);
        $this->as($student['cookie'], 'POST', '/api/leave')->assertNoContent();
        $this->as($student['cookie'], 'POST', '/api/token')->assertNotFound();
        $this->as($student['cookie'], 'GET', '/api/me')->assertExactJson(['role' => null]);
    }

    public function test_the_passcode_cannot_be_guessed_by_trying(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->as(null, 'POST', '/api/teacher', ['passcode' => 'wrong'])->assertUnauthorized();
        }
        $this->as(null, 'POST', '/api/teacher', ['passcode' => self::TEACHER_PASSCODE])->assertTooManyRequests();
        // Another address still can.
        $this->as(null, 'POST', '/api/teacher', ['passcode' => self::TEACHER_PASSCODE], ['REMOTE_ADDR' => '198.51.100.7'])->assertOk();
    }

    public function test_without_the_settings_healthz_works_and_the_api_says_what_to_set(): void
    {
        config(['services.teacher.passcode' => 'short']);
        $this->get('/healthz')->assertOk();
        $this->as(null, 'POST', '/api/token')->assertServerError()->assertJson(['error' => 'Set TEACHER_PASSCODE to at least 8 characters in .env (see .env.example).']);
        config(['services.purpleume.api_secret' => '', 'services.teacher.passcode' => self::TEACHER_PASSCODE]);
        $this->as(null, 'POST', '/api/token')->assertServerError()->assertJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
    }
}
