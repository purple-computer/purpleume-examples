<?php

declare(strict_types=1);

namespace App\Tests;

use App\App;
use App\Removals;
use PHPUnit\Framework\TestCase;
use Purpleume\AccessToken;
use Purpleume\Http\Request;
use Purpleume\Http\Response;
use Purpleume\Http\Transport;
use Purpleume\PurpleumeClient;

/**
 * Stands in for api.purpleume.com and records the requests the SDK sends.
 */
final class FakeApi implements Transport
{
    /** @var list<string> */
    public array $requests = [];

    public function send(Request $request): Response
    {
        $url = parse_url($request->url);
        $path = $url['path'] ?? '';
        $this->requests[] = $request->method . ' ' . $path . (isset($url['query']) ? '?' . $url['query'] : '');
        $json = ['content-type' => 'application/json'];

        return match (true) {
            str_ends_with($path, '/participants/gone'), str_starts_with($path, '/v1/rooms/empty/') => new Response(404, $json, '{"error":{"code":"not_found","message":"Not found."}}'),
            $request->method === 'GET' && str_ends_with($path, '/participants') => new Response(200, $json, '{"data":[{"sid":"pa_1","identity":"ann","name":"Ann","joinedAt":"2026-12-09T10:00:00Z","tracks":[]}],"nextCursor":null}'),
            $request->method === 'DELETE' => new Response(204, [], ''),
            default => new Response(404, $json, '{"error":{"code":"not_found","message":"Not found."}}'),
        };
    }
}

final class AppTest extends TestCase
{
    // A made-up secret of the right shape: tokens are signed locally and the
    // REST calls go to FakeApi, so nothing is sent to purpleUMe.
    private const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
    private const HOST = 'Bearer host-passcode-123';

    private FakeApi $api;
    private string $file;
    /** @var list<string> */
    private array $log = [];

    protected function setUp(): void
    {
        $this->file = tempnam(sys_get_temp_dir(), 'removals');
    }

    protected function tearDown(): void
    {
        @unlink($this->file);
    }

    private function app(bool $withSecret = true, string $hostPasscode = 'host-passcode-123'): App
    {
        $this->api = new FakeApi();

        return new App(
            $withSecret ? new PurpleumeClient(self::SECRET, maxRetries: 0, transport: $this->api) : null,
            $withSecret ? new AccessToken(self::SECRET) : null,
            new Removals($this->file),
            $hostPasscode,
            'room-passcode-123',
            function (string $line): void {
                $this->log[] = $line;
            },
        );
    }

    /** @return array{int, array<string, mixed>|null} */
    private static function call(App $app, string $method, string $path, ?array $body = null, ?string $auth = null): array
    {
        [$status, , $out] = $app->handle($method, $path, $auth, $body === null ? '' : (string) json_encode($body));

        return [$status, $out === '' ? null : json_decode($out, true)];
    }

    private static function token(App $app, string $name, string $room = 'demo'): array
    {
        return self::call($app, 'POST', '/api/token', ['room' => $room, 'name' => $name, 'passcode' => 'room-passcode-123']);
    }

    /** @return array<string, mixed> the claims of a JWT, without checking it */
    private static function claims(string $jwt): array
    {
        return json_decode(base64_decode(strtr(explode('.', $jwt)[1], '-_', '+/')), true);
    }

    public function testHealthzAnswersWithoutSettings(): void
    {
        $this->assertSame([200, ['ok' => true]], self::call($this->app(false, ''), 'GET', '/healthz'));
    }

    public function testHostRoutesNeedTheHostPasscode(): void
    {
        $app = $this->app();
        $this->assertSame(401, self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'ann'])[0]);
        $this->assertSame(401, self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'ann'], 'Bearer nope')[0]);
        $this->assertSame(401, self::call($app, 'GET', '/api/rooms/demo/participants', null, 'Bearer room-passcode-123')[0]);
        $this->assertSame([], $this->api->requests);
    }

    public function testAShortPasscodeSettingIsRefused(): void
    {
        [$status, $body] = self::call($this->app(true, 'short'), 'GET', '/api/rooms/demo/participants', null, 'Bearer short');
        $this->assertSame(500, $status);
        $this->assertStringContainsString('HOST_PASSCODE', $body['error']);
    }

    public function testParticipantsListsWhoIsThere(): void
    {
        $app = $this->app();
        $this->assertSame([200, ['participants' => [['identity' => 'ann', 'name' => 'Ann', 'joinedAt' => '2026-12-09T10:00:00Z']]]], self::call($app, 'GET', '/api/rooms/demo/participants', null, self::HOST));
        $this->assertSame([200, ['participants' => []]], self::call($app, 'GET', '/api/rooms/empty/participants', null, self::HOST));
    }

    public function testRemoveCallsTheApiAndKeepsThemOut(): void
    {
        $app = $this->app();
        [$status] = self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'ann', 'minutes' => 10], self::HOST);
        $this->assertSame(204, $status);
        $this->assertSame(['DELETE /v1/rooms/demo/participants/ann'], $this->api->requests);
        $this->assertStringContainsString('"action":"remove"', $this->log[0]);

        [$status, $body] = self::token($app, 'Ann');
        $this->assertSame(403, $status);
        $this->assertSame('removed', $body['error']);
        $this->assertEqualsWithDelta((time() + 600) * 1000, $body['until'], 5000);
        // Other rooms, and other people, still get tokens.
        $this->assertSame(200, self::token($app, 'Ann', 'other-room')[0]);
        $this->assertSame(200, self::token($app, 'Bob')[0]);
    }

    public function testRemoveOnlyLetsThemComeBack(): void
    {
        $app = $this->app();
        $this->assertSame(204, self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'ann', 'minutes' => 0], self::HOST)[0]);
        $this->assertSame(200, self::token($app, 'Ann')[0]);
    }

    public function testSomeoneWhoLeftIsNotKeptOut(): void
    {
        $app = $this->app();
        $this->assertSame([404, ['error' => 'Not in the room any more']], self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'gone'], self::HOST));
        $this->assertNull((new Removals($this->file))->until('demo', 'gone'));
        $this->assertSame([], $this->log);
    }

    public function testBadInputIsRefusedBeforeAnyCall(): void
    {
        $app = $this->app();
        $this->assertSame(400, self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'not valid!'], self::HOST)[0]);
        $this->assertSame(400, self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'ann', 'minutes' => 5000], self::HOST)[0]);
        $this->assertSame(400, self::call($app, 'POST', '/api/rooms/demo/remove', ['identity' => 'ann', 'minutes' => '10'], self::HOST)[0]);
        $this->assertSame([], $this->api->requests);
    }

    public function testTokenNeedsTheRoomPasscode(): void
    {
        $app = $this->app();
        $this->assertSame(401, self::call($app, 'POST', '/api/token', ['room' => 'demo', 'name' => 'Ann', 'passcode' => 'nope'])[0]);
        $this->assertSame(401, self::call($app, 'POST', '/api/token', ['room' => 'demo', 'name' => 'Ann'])[0]);
    }

    public function testTokenIdentityComesFromTheName(): void
    {
        [$status, $body] = self::token($this->app(), 'Ann Lee');
        $this->assertSame(200, $status);
        $claims = self::claims($body['token']);
        $this->assertSame(['demo', 'ann-lee', 'Ann Lee'], [$claims['room'], $claims['sub'], $claims['name']]);
        $this->assertSame(600, $claims['exp'] - $claims['iat']);
        $this->assertSame(['camera', 'microphone'], $claims['grants']['sources']);
        $this->assertSame(400, self::token($this->app(), '???')[0]);
        $this->assertSame(400, self::token($this->app(), 'Ann', 'no spaces')[0]);
    }

    public function testWithoutTheSecretTheRoutesSayWhatToSet(): void
    {
        [$status, $body] = self::token($this->app(false), 'Ann');
        $this->assertSame(500, $status);
        $this->assertStringContainsString('PURPLEUME_API_SECRET', $body['error']);
    }

    public function testExpiredRemovalsDropOut(): void
    {
        $removals = new Removals($this->file);
        $removals->add('demo', 'ann', time() - 1);
        $removals->add('demo', 'bob', time() + 60);
        $this->assertNull($removals->until('demo', 'ann'));
        $this->assertSame(['demo|bob'], array_keys(json_decode((string) file_get_contents($this->file), true)));
    }
}
