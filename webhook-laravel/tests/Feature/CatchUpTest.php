<?php

namespace Tests\Feature;

use App\Models\Attendance;
use Illuminate\Support\Facades\DB;
use Purpleume\Http\Response;
use Purpleume\PurpleumeClient;
use Tests\Support\FakeTransport;
use Tests\TestCase;

class CatchUpTest extends TestCase
{
    /** A well-formed API key secret from the SDK's test vectors. It belongs to no project. */
    private const API_SECRET = 'pum_sk_01JCM4T8Z2Q0V7N3K5R9XB6DYE_AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';

    public function test_it_records_what_did_not_arrive_and_skips_what_did(): void
    {
        $room = ['name' => 'standup', 'sid' => 'rm_1'];
        $arrived = self::event('evt_arrived', 'room.started', ['room' => $room]);
        $missed = self::event('evt_missed', 'participant.joined', ['room' => $room, 'participant' => ['sid' => 'pa_1', 'identity' => 'user-42']]);
        $this->deliver($arrived)->assertNoContent();

        // GET /v1/events answers one page with both events.
        $api = new FakeTransport([new Response(200, [], json_encode(['data' => [$arrived, $missed], 'nextCursor' => null]))]);
        $this->app->instance(PurpleumeClient::class, new PurpleumeClient(self::API_SECRET, transport: $api, maxRetries: 0));

        $this->artisan('purpleume:catch-up')
            ->expectsOutputToContain('2 events listed, 1 queued now, 1 recorded before')
            ->assertSuccessful();

        $this->assertStringStartsWith('https://api.purpleume.com/v1/events?since=', $api->requests[0]->url);
        $this->assertSame('catch-up', DB::table('webhook_events')->where('id', 'evt_missed')->value('via'));
        $this->assertSame('user-42', Attendance::sole()->identity);
    }
}
