<?php

namespace Tests\Feature;

use App\Services\HostSession;
use App\Services\Stage;
use Tests\TestCase;

use function Purpleume\decodeToken;

class HostTest extends TestCase
{
    public function test_only_the_passcode_signs_the_host_in(): void
    {
        $this->postWith([], '/api/host/sign-in', ['passcode' => 'wrong passcode'])->assertUnauthorized()->assertJson(['error' => 'wrong passcode']);
        $this->postWith([], '/api/host/sign-in', [])->assertUnauthorized();

        $res = $this->postWith([], '/api/host/sign-in', ['passcode' => self::HOST_PASSCODE])->assertNoContent();
        $cookie = $res->headers->getCookies()[0];
        $this->assertSame(HostSession::COOKIE, $cookie->getName());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('strict', $cookie->getSameSite());
    }

    public function test_the_host_routes_refuse_no_cookie_a_forged_one_and_an_expired_one(): void
    {
        $value = $this->hostCookie();
        [$until, $mac] = explode('.', $value);
        foreach (['/api/host/token', '/api/host/whip', '/api/host/stage', '/api/host/bring', '/api/host/send-back'] as $path) {
            $this->postWith([], $path)->assertUnauthorized()->assertJson(['error' => 'sign in as the host']);
            $this->asHost(($until + 60).".{$mac}", $path)->assertUnauthorized();
            $this->asHost((time() - 1).".{$mac}", $path)->assertUnauthorized();
        }
        // Another passcode signs every host out.
        config(['services.host.passcode' => 'another long passcode']);
        $this->asHost($value, '/api/host/stage')->assertUnauthorized();
    }

    public function test_the_host_and_obs_tokens(): void
    {
        $cookie = $this->hostCookie();
        $claims = decodeToken($this->asHost($cookie, '/api/host/token')->assertOk()->json('token'))->claims;
        $this->assertSame(['live-stage', 'host', 'Host', 600, true], [$claims['room'], $claims['sub'], $claims['name'], $claims['exp'] - $claims['iat'], $claims['moderation']]);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);

        $whip = $this->asHost($cookie, '/api/host/whip')->assertOk();
        $this->assertSame([Stage::WHIP_SERVER, 4], [$whip->json('server'), $whip->json('hours')]);
        $claims = decodeToken($whip->json('token'))->claims;
        $this->assertSame(['studio', 4 * 3600, true], [$claims['sub'], $claims['exp'] - $claims['iat'], $claims['moderation']]);
        $this->assertEquals(['publish' => true, 'subscribe' => false, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);
    }

    public function test_the_host_sees_hands_and_the_stage_and_brings_people_up(): void
    {
        $host = $this->hostCookie();
        $res = $this->postWith([], '/api/join', ['name' => 'Ada']);
        $viewer = $res->headers->getCookies()[0]->getValue();
        $id = decodeToken($res->json('token'))->claims['sub'];

        $this->asHost($host, '/api/host/bring', ['viewer' => $id])->assertStatus(409)->assertJson(['error' => 'that hand is no longer up']);
        $this->asHost($host, '/api/host/bring', ['viewer' => 'someone'])->assertStatus(400);
        $this->asViewer($viewer, '/api/hand', ['raised' => true]);
        $this->asHost($host, '/api/host/stage')->assertExactJson(['hands' => [['id' => $id, 'name' => 'Ada']], 'stage' => []]);

        $this->asHost($host, '/api/host/bring', ['viewer' => $id])->assertNoContent();
        $stage = $this->asHost($host, '/api/host/stage')->assertOk()->json();
        $this->assertSame([], $stage['hands']);
        $this->assertSame($id, $stage['stage'][0]['id']);
        $this->assertMatchesRegularExpression('/\.stage-[0-9a-f]{8}$/', $stage['stage'][0]['identity']);
    }

    public function test_the_stage_takes_three_guests(): void
    {
        $host = $this->hostCookie();
        $ids = [];
        foreach (range(1, 4) as $i) {
            $res = $this->postWith([], '/api/join', ['name' => "Guest {$i}"]);
            $this->asViewer($res->headers->getCookies()[0]->getValue(), '/api/hand', ['raised' => true]);
            $ids[] = decodeToken($res->json('token'))->claims['sub'];
        }
        foreach (array_slice($ids, 0, 3) as $id) {
            $this->asHost($host, '/api/host/bring', ['viewer' => $id])->assertNoContent();
        }
        $this->asHost($host, '/api/host/bring', ['viewer' => $ids[3]])->assertStatus(409)->assertJson(['error' => 'the stage is full']);
    }

    public function test_the_passcode_cannot_be_guessed_quickly(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->postWith([], '/api/host/sign-in', ['passcode' => "guess {$i}"])->assertUnauthorized();
        }
        $this->postWith([], '/api/host/sign-in', ['passcode' => self::HOST_PASSCODE])->assertTooManyRequests();
    }

    public function test_a_missing_or_short_passcode_is_named(): void
    {
        config(['services.host.passcode' => '']);
        $this->postWith([], '/api/host/sign-in', ['passcode' => 'x'])->assertServerError()->assertJson(['error' => 'Set HOST_PASSCODE in .env (see .env.example).']);
        config(['services.host.passcode' => 'short']);
        $this->postWith([], '/api/host/stage')->assertServerError()->assertJson(['error' => 'HOST_PASSCODE must be at least 12 characters.']);
    }

    public function test_sign_out_clears_the_cookie(): void
    {
        $res = $this->postWith([], '/api/host/sign-out')->assertNoContent();
        $cookie = $res->headers->getCookies()[0];
        $this->assertSame([HostSession::COOKIE, ''], [$cookie->getName(), (string) $cookie->getValue()]);
        $this->assertTrue($cookie->isCleared());
    }
}
