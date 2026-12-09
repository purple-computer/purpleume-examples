<?php

namespace Tests\Feature;

use App\Services\People;
use App\Services\PresenterSession;
use Tests\TestCase;

use function Purpleume\decodeToken;

class TokenTest extends TestCase
{
    public function test_presenters_publish_and_attendees_only_watch(): void
    {
        $p = decodeToken($this->asPresenter('Mia')->postJson('/api/token')->assertOk()->assertJson(['role' => 'presenter'])->json('token'))->claims;
        $this->assertSame(self::ROOM, $p['room']);
        $this->assertMatchesRegularExpression('/^presenter-[0-9a-f]{24}$/', $p['sub']);
        $this->assertSame('Mia', $p['name']);
        $this->assertSame(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone', 'screen'], 'message' => true], $p['grants']);
        $this->assertLessThanOrEqual(600, $p['exp'] - $p['iat']);

        $cookie = $this->join('Ana');
        $a = decodeToken($this->asAttendee($cookie)->postJson('/api/token')->assertOk()->assertJson(['role' => 'attendee'])->json('token'))->claims;
        $this->assertSame(self::ROOM, $a['room']);
        $this->assertMatchesRegularExpression('/^attendee-[0-9a-f]{12}$/', $a['sub']);
        $this->assertSame('Ana', $a['name']);
        $this->assertFalse($a['grants']['publish']);
        $this->assertTrue($a['grants']['message']);
        // The same identity on the next request (a reconnect).
        $this->assertSame($a['sub'], decodeToken($this->asAttendee($cookie)->postJson('/api/token')->json('token'))->claims['sub']);
    }

    public function test_the_body_never_decides_the_role(): void
    {
        $cookie = $this->join('Ana');
        $res = $this->asAttendee($cookie)->postJson('/api/token', ['role' => 'presenter', 'identity' => 'presenter-x']);
        $this->assertSame('attendee', $res->json('role'));
        $this->asAttendee(null)->postJson('/api/token')->assertUnauthorized();
        $this->asAttendee('made-up-cookie-value-000000000000')->postJson('/api/token')->assertUnauthorized();
        $this->withUnencryptedCookie(PresenterSession::COOKIE, '9999999999.000000000000000000000000.TWlh.forged')->postJson('/api/token')->assertUnauthorized();
    }

    public function test_joining_needs_a_name_and_json(): void
    {
        foreach (['', '  ', str_repeat('a', 41), "Ana\u{0007}"] as $name) {
            $this->postJson('/api/attendee', ['name' => $name])->assertStatus(422);
        }
        // An HTML form from another site cannot make a browser join.
        $this->post('/api/attendee', ['name' => 'Ana'])->assertStatus(415);
        $this->asAttendee(null)->get('/')->assertSee('Your name');
        $this->asAttendee($this->join('Ana'))->get('/')->assertSee('Ask the presenters a question')->assertSee('data-role="attendee"', false);
        $this->asPresenter()->get('/')->assertSee('Waiting for approval')->assertSee('Share slides');
    }

    public function test_the_presenter_passcode(): void
    {
        $this->postJson('/api/presenter/session', ['passcode' => 'wrong'])->assertUnauthorized();
        $cookie = $this->postJson('/api/presenter/session', ['passcode' => self::PASSCODE, 'name' => 'Mia'])->assertOk()
            ->getCookie(PresenterSession::COOKIE, decrypt: false);
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());
    }

    public function test_a_short_passcode_is_refused_with_what_to_do(): void
    {
        config(['services.webinar.presenter_passcode' => 'short']);
        $this->postJson('/api/presenter/session', ['passcode' => 'short'])->assertStatus(500)
            ->assertJson(['error' => 'Set PRESENTER_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_a_missing_secret_says_what_to_do(): void
    {
        config(['services.purpleume.api_secret' => '']);
        $this->app->forgetInstance(\Purpleume\AccessToken::class);
        $this->asPresenter()->postJson('/api/token')->assertStatus(500)
            ->assertJson(['error' => 'Set PURPLEUME_API_SECRET in .env (see .env.example).']);
        $this->assertNotNull(People::cleanName('Ana'));
    }
}
