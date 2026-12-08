<?php

declare(strict_types=1);

namespace Tests;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Purpleume\AccessToken;
use Purpleume\Exception\ConnectionException;
use Purpleume\Http\Response as ApiResponse;
use Purpleume\PurpleumeClient;
use Purpleume\Token;
use RestPhp\App;
use RestPhp\Console;
use RestPhp\Lockout;
use RestPhp\Response;

final class AppTest extends TestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    private const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    private const PASSCODE = 'correct horse battery';

    private FakeTransport $api;
    private string $lockDir;
    private int $now = 1_794_787_200;

    protected function setUp(): void
    {
        $this->lockDir = sys_get_temp_dir() . '/rest-php-test-' . bin2hex(random_bytes(4));
        mkdir($this->lockDir);
    }

    protected function tearDown(): void
    {
        array_map('unlink', glob($this->lockDir . '/*') ?: []);
        rmdir($this->lockDir);
    }

    private function app(ApiResponse|\Throwable ...$responses): App
    {
        $this->api = new FakeTransport($responses);
        $client = new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0);
        $console = new Console($client, new AccessToken(self::API_SECRET));

        return new App($console, self::PASSCODE, new Lockout($this->lockDir, fn () => $this->now));
    }

    /** A session that has signed in. */
    private static function operator(): array
    {
        return ['operator' => true, 'csrf' => 'csrf-token'];
    }

    private static function json(array $body, int $status = 200): ApiResponse
    {
        return new ApiResponse($status, ['content-type' => 'application/json'], json_encode($body));
    }

    private static function room(): array
    {
        return ['name' => 'standup', 'region' => 'global', 'sid' => 'rm_1', 'createdAt' => '2026-12-09T09:00:00Z', 'participantCount' => 2, 'moderated' => true];
    }

    public function test_healthz_answers_200_without_a_session(): void
    {
        $session = [];
        $res = $this->app()->handle('GET', '/healthz', [], [], $session, '203.0.113.1');
        $this->assertSame(200, $res->status);
        $this->assertSame([], $session);
    }

    public function test_without_settings_every_page_says_what_is_missing(): void
    {
        $app = new App(null, '', new Lockout($this->lockDir), 'Set PURPLEUME_API_SECRET (see .env.example).');
        $session = [];
        $this->assertSame(200, $app->handle('GET', '/healthz', [], [], $session, '')->status);
        $res = $app->handle('GET', '/', [], [], $session, '');
        $this->assertSame(500, $res->status);
        $this->assertStringContainsString('Set PURPLEUME_API_SECRET', $res->body);
    }

    public function test_signing_in_needs_the_passcode_and_the_csrf_token(): void
    {
        $app = $this->app();
        $session = [];
        $page = $app->handle('GET', '/', [], [], $session, '203.0.113.1');
        $this->assertStringContainsString('name="passcode"', $page->body);
        $csrf = $session['csrf'];

        $this->assertSame(403, $app->handle('POST', '/signin', [], ['passcode' => self::PASSCODE, 'csrf' => 'wrong'], $session, '203.0.113.1')->status);
        $this->assertSame(401, $app->handle('POST', '/signin', [], ['passcode' => 'not it at all', 'csrf' => $csrf], $session, '203.0.113.1')->status);
        $this->assertArrayNotHasKey('operator', $session);

        $res = $app->handle('POST', '/signin', [], ['passcode' => self::PASSCODE, 'csrf' => $csrf], $session, '203.0.113.1');
        $this->assertSame(303, $res->status);
        $this->assertTrue($session['operator']);
        $this->assertTrue($session['_regenerate']);
        $this->assertNotSame($csrf, $session['csrf']);
        $this->assertCount(0, $this->api->requests);
    }

    public function test_ten_wrong_passcodes_lock_the_address_for_a_minute(): void
    {
        $app = $this->app();
        $session = ['csrf' => 'c'];
        for ($i = 0; $i < Lockout::MAX_FAILURES; $i++) {
            $app->handle('POST', '/signin', [], ['passcode' => 'nope', 'csrf' => 'c'], $session, '203.0.113.9');
        }
        $this->assertSame(429, $app->handle('POST', '/signin', [], ['passcode' => self::PASSCODE, 'csrf' => 'c'], $session, '203.0.113.9')->status);
        // Another address is not affected, and the lock ends after a minute.
        $this->assertSame(303, $app->handle('POST', '/signin', [], ['passcode' => self::PASSCODE, 'csrf' => 'c'], $session, '198.51.100.1')->status);
        $this->now += Lockout::WINDOW_SECONDS + 1;
        $session = ['csrf' => 'c'];
        $this->assertSame(303, $app->handle('POST', '/signin', [], ['passcode' => self::PASSCODE, 'csrf' => 'c'], $session, '203.0.113.9')->status);
    }

    public static function protectedRequests(): array
    {
        return [
            ['GET', '/room', ['name' => 'standup'], []],
            ['POST', '/room/close', [], ['room' => 'standup', 'csrf' => 'csrf-token']],
            ['POST', '/participant/remove', [], ['room' => 'standup', 'identity' => 'aiko', 'ban' => '1', 'csrf' => 'csrf-token']],
            ['POST', '/participant/mute', [], ['room' => 'standup', 'identity' => 'aiko', 'muted' => '1', 'csrf' => 'csrf-token']],
            ['POST', '/room/message', [], ['room' => 'standup', 'payload' => 'hi', 'csrf' => 'csrf-token']],
            ['POST', '/token', [], ['room' => 'standup', 'identity' => 'x', 'csrf' => 'csrf-token']],
        ];
    }

    #[DataProvider('protectedRequests')]
    public function test_nothing_happens_without_signing_in(string $method, string $path, array $query, array $post): void
    {
        $app = $this->app();
        $session = ['csrf' => 'csrf-token'];
        $res = $app->handle($method, $path, $query, $post, $session, '203.0.113.1');
        $this->assertSame(303, $res->status);
        $this->assertSame('/', $res->headers['Location']);
        $this->assertCount(0, $this->api->requests);
        $this->assertArrayNotHasKey('token', $session);
    }

    #[DataProvider('protectedRequests')]
    public function test_a_post_without_the_csrf_token_is_refused(string $method, string $path, array $query, array $post): void
    {
        if ($method !== 'POST') {
            $this->expectNotToPerformAssertions();

            return;
        }
        $app = $this->app();
        $session = self::operator();
        $post['csrf'] = 'from another site';
        $this->assertSame(403, $app->handle($method, $path, $query, $post, $session, '203.0.113.1')->status);
        $this->assertCount(0, $this->api->requests);
    }

    public function test_the_rooms_page_lists_open_rooms(): void
    {
        $app = $this->app(self::json(['data' => [self::room()], 'nextCursor' => null]));
        $session = self::operator();
        $res = $app->handle('GET', '/', [], [], $session, '');
        $this->assertSame(200, $res->status);
        $this->assertStringContainsString('data-room="standup" data-count="2"', $res->body);
        $this->assertSame('https://api.purpleume.com/v1/rooms', $this->api->requests[0]->url);
        $this->assertSame('Bearer ' . self::API_SECRET, $this->api->requests[0]->headers['authorization']);
    }

    public function test_the_room_page_lists_participants_and_escapes_what_they_chose(): void
    {
        $participant = ['sid' => 'pa_1', 'identity' => 'aiko', 'name' => '<script>alert(1)</script>', 'joinedAt' => '2026-12-09T09:00:01Z', 'tracks' => [['sid' => 'tr_1', 'kind' => 'audio', 'source' => 'microphone', 'muted' => true]]];
        $app = $this->app(self::json(self::room()), self::json(['data' => [$participant], 'nextCursor' => null]));
        $session = self::operator();
        $res = $app->handle('GET', '/room', ['name' => 'standup'], [], $session, '');
        $this->assertSame(200, $res->status);
        $this->assertStringContainsString('data-identity="aiko" data-tracks="microphone" data-muted="microphone"', $res->body);
        $this->assertStringNotContainsString('<script>alert(1)</script>', $res->body);
        $this->assertStringContainsString('&lt;script&gt;', $res->body);
        $this->assertSame('https://api.purpleume.com/v1/rooms/standup/participants', $this->api->requests[1]->url);
    }

    public function test_a_room_that_is_not_open_is_a_404(): void
    {
        $app = $this->app(self::json(['error' => ['code' => 'not_found', 'message' => 'The room is not open.']], 404));
        $session = self::operator();
        $res = $app->handle('GET', '/room', ['name' => 'empty'], [], $session, '');
        $this->assertSame(404, $res->status);
        $this->assertStringContainsString('the room is not open', $res->body);
    }

    public static function actions(): array
    {
        return [
            'close' => ['/room/close', ['room' => 'standup'], 'DELETE', '/v1/rooms/standup', null, '/'],
            'remove' => ['/participant/remove', ['room' => 'standup', 'identity' => 'aiko'], 'DELETE', '/v1/rooms/standup/participants/aiko', null, '/room?name=standup'],
            'remove and ban' => ['/participant/remove', ['room' => 'standup', 'identity' => 'aiko', 'ban' => '1'], 'DELETE', '/v1/rooms/standup/participants/aiko?ban=true', null, '/room?name=standup'],
            'mute' => ['/participant/mute', ['room' => 'standup', 'identity' => 'aiko', 'muted' => '1'], 'POST', '/v1/rooms/standup/participants/aiko/mute', ['muted' => true, 'sources' => ['microphone']], '/room?name=standup'],
            'unmute' => ['/participant/mute', ['room' => 'standup', 'identity' => 'aiko', 'muted' => '0'], 'POST', '/v1/rooms/standup/participants/aiko/mute', ['muted' => false, 'sources' => ['microphone']], '/room?name=standup'],
            'announce' => ['/room/message', ['room' => 'standup', 'payload' => 'Five minutes left'], 'POST', '/v1/rooms/standup/messages', ['payload' => 'Five minutes left', 'topic' => 'announcements'], '/room?name=standup'],
        ];
    }

    #[DataProvider('actions')]
    public function test_each_action_makes_its_rest_call(string $path, array $post, string $method, string $apiPath, ?array $body, string $back): void
    {
        $app = $this->app();
        $session = self::operator();
        $res = $app->handle('POST', $path, [], $post + ['csrf' => 'csrf-token'], $session, '');
        $this->assertSame(303, $res->status);
        $this->assertSame($back, $res->headers['Location']);
        $this->assertCount(1, $this->api->requests);
        $this->assertSame($method, $this->api->requests[0]->method);
        $this->assertSame('https://api.purpleume.com' . $apiPath, $this->api->requests[0]->url);
        $this->assertSame($body, $this->api->requests[0]->body === null ? null : json_decode($this->api->requests[0]->body, true));
        $this->assertNotEmpty($session['flash']);
    }

    public function test_an_action_on_a_room_that_ended_says_so(): void
    {
        $app = $this->app(self::json(['error' => ['code' => 'not_found', 'message' => 'The room is not open.']], 404));
        $session = self::operator();
        $res = $app->handle('POST', '/room/close', [], ['room' => 'gone', 'csrf' => 'csrf-token'], $session, '');
        $this->assertSame('/', $res->headers['Location']);
        $this->assertSame('Nobody is in gone any more.', $session['flash']);
    }

    public function test_when_purpleume_cannot_be_reached_the_page_says_so(): void
    {
        $down = new ConnectionException('network_error', 'GET /v1/rooms failed: could not connect');
        $app = $this->app($down, new ConnectionException('network_error', 'DELETE /v1/rooms/standup failed: could not connect'));
        $session = self::operator();
        $res = $app->handle('GET', '/', [], [], $session, '');
        $this->assertSame(502, $res->status);
        $this->assertStringContainsString('Could not reach purpleUMe', $res->body);

        $app->handle('POST', '/room/close', [], ['room' => 'standup', 'csrf' => 'csrf-token'], $session, '');
        $this->assertStringContainsString('it is not known whether this was done', $session['flash']);
    }

    public function test_tokens_watch_only_by_default_and_are_shown_once(): void
    {
        $empty = self::json(['data' => [], 'nextCursor' => null]);
        $app = $this->app($empty, $empty);
        foreach ([false, true] as $publish) {
            $session = self::operator();
            $app->handle('POST', '/token', [], ['room' => 'standup', 'identity' => 'operator-1', 'publish' => $publish ? '1' : '', 'csrf' => 'csrf-token'], $session, '');
            $claims = Token::decode($session['token']['value'])->claims;
            $this->assertSame(['standup', 'operator-1', 'global'], [$claims['room'], $claims['sub'], $claims['region']]);
            $this->assertSame($publish, $claims['grants']['publish']);
            $this->assertFalse($claims['grants']['message']);
            $this->assertSame(Console::TOKEN_TTL, $claims['exp'] - $claims['iat']);

            $page = $app->handle('GET', '/', [], [], $session, '');
            $this->assertStringContainsString('<code id="token">', $page->body);
            $this->assertArrayNotHasKey('token', $session);
        }
        // Two room lists, no token request: tokens are signed locally.
        $this->assertSame(['GET', 'GET'], array_map(fn ($r) => $r->method, $this->api->requests));
    }

    public function test_an_invalid_identity_is_refused_before_signing(): void
    {
        $app = $this->app();
        $session = self::operator();
        $app->handle('POST', '/token', [], ['room' => 'standup', 'identity' => 'has space', 'csrf' => 'csrf-token'], $session, '');
        $this->assertArrayNotHasKey('token', $session);
        $this->assertNotEmpty($session['flash']);
    }

    public function test_signing_out_clears_the_session(): void
    {
        $app = $this->app();
        $session = self::operator();
        $this->assertSame(303, $app->handle('POST', '/signout', [], ['csrf' => 'csrf-token'], $session, '')->status);
        $this->assertSame([], $session);
    }
}
