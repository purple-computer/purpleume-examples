<?php

namespace Tests;

use App\Http\Controllers\FanController;
use App\Services\HostSession;
use App\Services\Meeting;
use App\Services\Ticket;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Http\Request;
use Illuminate\Testing\TestResponse;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;

abstract class TestCase extends BaseTestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    public const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public const PASSCODE = 'a passcode for the tests';

    public const ROOM = 'fan-meeting-test';

    protected FakeTransport $api;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'services.purpleume.api_secret' => self::API_SECRET,
            'services.purpleume.room' => self::ROOM,
            'services.host.passcode' => self::PASSCODE,
        ]);
        $this->fakeApi();
    }

    protected function meeting(): Meeting
    {
        return $this->app->make(Meeting::class);
    }

    /** Issues tickets of $seconds and redeems them with these names, in this order. */
    protected function queueFans(int $seconds, string ...$names): array
    {
        $tickets = $this->meeting()->issue(count($names), $seconds);
        foreach ($tickets as $i => $t) {
            $this->asFan($t)->postJson('/api/redeem', ['code' => $t->code, 'name' => $names[$i]])->assertOk();
        }

        return $tickets;
    }

    /** The next request is sent by the fan with this ticket (the cookie set by /api/redeem). */
    protected function asFan(?Ticket $t): static
    {
        $this->resetCookies();
        if ($t !== null) {
            $this->withCredentials()->withUnencryptedCookie(FanController::TICKET_COOKIE, $t->code);
        }

        return $this;
    }

    /** The next request is sent by the talent or the staff, signed in. */
    protected function asHost(): static
    {
        $this->resetCookies();
        $cookie = $this->app->make(HostSession::class)->signIn(self::PASSCODE, Request::create('/'));

        return $this->withCredentials()->withUnencryptedCookie(HostSession::COOKIE, $cookie->getValue());
    }

    protected function anonymous(): static
    {
        $this->resetCookies();

        return $this;
    }

    protected function fanTurn(Ticket $t): TestResponse
    {
        return $this->asFan($t)->getJson('/api/turn');
    }

    /** Sends the REST calls to a fake that answers with $responses (then 204). */
    protected function fakeApi(Response ...$responses): FakeTransport
    {
        $this->api = new FakeTransport($responses);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $this->api, maxRetries: 0));

        return $this->api;
    }

    /** The answer of participants.list with these identities in the room. */
    protected static function inRoom(string ...$identities): Response
    {
        $data = array_map(fn ($id) => ['identity' => $id, 'sid' => "PA_{$id}", 'joinedAt' => '2026-12-09T00:00:00Z'], $identities);

        return new Response(200, ['content-type' => 'application/json'], json_encode(['data' => $data, 'nextCursor' => null]));
    }

    private function resetCookies(): void
    {
        $this->defaultCookies = [];
        $this->unencryptedCookies = [];
    }
}
