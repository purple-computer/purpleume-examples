<?php

declare(strict_types=1);

namespace App\Tests;

use App\App;
use PHPUnit\Framework\TestCase;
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
        $this->requests[] = trim($request->method . ' ' . $path . (isset($url['query']) ? '?' . $url['query'] : '') . ' ' . ($request->body ?? ''));
        $json = ['content-type' => 'application/json'];

        return match (true) {
            $path === '/v1/moderation/settings' => new Response(200, $json, '{"enabled":true,"mode":"auto","actions":{},"thresholds":{"dangerous":0.8},"failMode":"closed","allowTokenOverride":false,"allowRemoteProcessing":true,"allowDistillation":false}'),
            $path === '/v1/moderation/incidents' => new Response(200, $json, '{"data":[{"id":"inc_1","createdAt":"2026-12-01T00:00:00Z","region":"global","room":{"name":"lobby"},"participant":{},"track":{"source":"camera"},"category":"violence","score":0.91,"action":"blur"}],"nextCursor":null}'),
            str_ends_with($path, '/participants/gone') => new Response(404, $json + ['x-request-id' => 'req_01JCM4T8Z2Q0V7N3K5R9XB6DYE'], '{"error":{"code":"not_found","message":"Not found.","requestId":"req_01JCM4T8Z2Q0V7N3K5R9XB6DYE"}}'),
            str_contains($path, '/participants/') => new Response(204, [], ''),
            default => new Response(404, $json, '{"error":{"code":"not_found","message":"Not found."}}'),
        };
    }
}

final class AppTest extends TestCase
{
    private const PASSCODE = 'correct-horse-battery';
    private const AUTH = 'Bearer ' . self::PASSCODE;
    // The right shape for the fake API; it signs nothing.
    private const SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    private FakeApi $api;
    /** @var list<string> */
    private array $log = [];

    private function app(string $passcode = self::PASSCODE, bool $withClient = true): App
    {
        $this->api = new FakeApi();
        $client = $withClient ? new PurpleumeClient(self::SECRET, maxRetries: 0, transport: $this->api) : null;

        return new App($client, $passcode, function (string $line): void {
            $this->log[] = $line;
        });
    }

    public function testHealthzAnswersWithoutThePasscode(): void
    {
        [$status] = $this->app('', false)->handle('GET', '/healthz', [], null, '');
        self::assertSame(200, $status);
    }

    public function testEveryOtherRouteNeedsThePasscode(): void
    {
        $app = $this->app();
        foreach ([['GET', '/moderation/settings'], ['PATCH', '/moderation/settings'], ['GET', '/moderation/incidents'], ['DELETE', '/rooms/r/participants/p']] as [$method, $path]) {
            foreach ([null, 'Bearer wrong-passcode-here', self::PASSCODE, 'Bearer '] as $auth) {
                [$status, $headers] = $app->handle($method, $path, [], $auth, '{"enabled":true}');
                self::assertSame(401, $status, "{$method} {$path}");
                self::assertSame('Bearer', $headers['WWW-Authenticate']);
            }
        }
        self::assertSame([], $this->api->requests);
    }

    public function testMissingSettingsAreA500ThatSaysWhatToDo(): void
    {
        [$status, , $body] = $this->app('short')->handle('GET', '/moderation/settings', [], 'Bearer short', '');
        self::assertSame(500, $status);
        self::assertStringContainsString('ADMIN_PASSCODE', $body);
        [$status, , $body] = $this->app(self::PASSCODE, false)->handle('GET', '/moderation/settings', [], self::AUTH, '');
        self::assertSame(500, $status);
        self::assertStringContainsString('PURPLEUME_API_SECRET', $body);
    }

    public function testReadsAndChangesTheSettings(): void
    {
        $app = $this->app();
        [$status, , $body] = $app->handle('GET', '/moderation/settings', [], self::AUTH, '');
        self::assertSame(200, $status);
        self::assertStringContainsString('"actions":{}', $body, 'an empty map stays an object');
        self::assertStringContainsString('"thresholds":{"dangerous":0.8}', $body);
        [$status] = $app->handle('PATCH', '/moderation/settings', [], self::AUTH, '{"failMode":"closed","actions":{"sexual":"block"}}');
        self::assertSame(200, $status);
        self::assertSame('PATCH /v1/moderation/settings {"failMode":"closed","actions":{"sexual":"block"}}', $this->api->requests[1]);
        self::assertStringContainsString('"action":"update_settings"', $this->log[0]);
    }

    public function testRefusesSettingsItDoesNotKnowWithoutCallingPurpleume(): void
    {
        $app = $this->app();
        foreach (['{"thresholds":{"sexual":0.1}}', '{', '{"allowDistillation":true}'] as $body) {
            [$status] = $app->handle('PATCH', '/moderation/settings', [], self::AUTH, $body);
            self::assertSame(400, $status, $body);
        }
        self::assertSame([], $this->api->requests);
    }

    public function testListsIncidentsWithTheFilters(): void
    {
        $app = $this->app();
        [$status, , $body] = $app->handle('GET', '/moderation/incidents', ['room' => 'lobby', 'since' => '2026-12-01T00:00:00Z', 'limit' => '10', 'cursor' => 'abc'], self::AUTH, '');
        self::assertSame(200, $status);
        self::assertStringContainsString('"id":"inc_1"', $body);
        self::assertStringContainsString('"participant":{}', $body);
        self::assertStringContainsString('"nextCursor":null', $body);
        foreach (['room=lobby', 'since=2026-12-01T00%3A00%3A00', 'limit=10', 'cursor=abc'] as $part) {
            self::assertStringContainsString($part, $this->api->requests[0]);
        }
        [$status] = $app->handle('GET', '/moderation/incidents', ['room' => 'no spaces'], self::AUTH, '');
        self::assertSame(400, $status);
    }

    public function testRemovesAndRemovesWithBan(): void
    {
        $app = $this->app();
        [$status] = $app->handle('DELETE', '/rooms/lobby/participants/alice', [], self::AUTH, '');
        self::assertSame(204, $status);
        [$status] = $app->handle('DELETE', '/rooms/lobby/participants/bob', ['ban' => 'true'], self::AUTH, '');
        self::assertSame(204, $status);
        self::assertSame(['DELETE /v1/rooms/lobby/participants/alice', 'DELETE /v1/rooms/lobby/participants/bob?ban=true'], $this->api->requests);
    }

    public function testPassesOnPurpleumesError(): void
    {
        [$status, , $body] = $this->app()->handle('DELETE', '/rooms/lobby/participants/gone', [], self::AUTH, '');
        self::assertSame(404, $status);
        self::assertStringContainsString('"error":"not_found"', $body);
        self::assertStringContainsString('req_01JCM4T8Z2Q0V7N3K5R9XB6DYE', $body);
    }
}
