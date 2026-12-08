<?php

namespace Tests\Feature;

use App\Models\Attendance;
use App\Models\RoomSession;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class WebhookTest extends TestCase
{
    private const ROOM = ['name' => 'standup', 'sid' => 'rm_01JCM4T8Z2Q0V7N3K5R9XB6DYE'];
    private const PARTICIPANT = ['sid' => 'pa_01JCM4TA1B8F3H6J9M2P5S7VWX', 'identity' => 'user-42', 'name' => 'Aiko'];

    public function test_healthz_answers_200(): void
    {
        $this->get('/healthz')->assertOk();
    }

    public function test_a_signed_join_is_recorded_and_handled_once_even_when_delivered_twice(): void
    {
        $logged = [];
        Event::listen(MessageLogged::class, function (MessageLogged $m) use (&$logged) {
            $logged[] = $m->message;
        });
        $event = self::event('evt_join_1', 'participant.joined', ['room' => self::ROOM, 'participant' => self::PARTICIPANT]);

        $this->deliver($event)->assertNoContent();
        // The retry, signed again a second later: 2xx so the retries stop, not handled again.
        $this->deliver($event, at: time() + 1)->assertNoContent();

        $this->assertSame(1, DB::table('webhook_events')->where('id', 'evt_join_1')->count());
        $row = Attendance::sole();
        $this->assertSame(['user-42', 'Aiko', 'standup'], [$row->identity, $row->name, $row->room_name]);
        $this->assertSame(1, count(array_keys($logged, 'handled evt_join_1 participant.joined', true)));
        $this->assertSame(1, count(array_keys($logged, 'duplicate evt_join_1, skipped', true)));
    }

    public function test_with_the_database_queue_the_id_and_the_job_are_written_together(): void
    {
        config(['queue.default' => 'database']);
        $event = self::event('evt_queued', 'participant.joined', ['room' => self::ROOM, 'participant' => self::PARTICIPANT]);

        $this->deliver($event)->assertNoContent();
        $this->deliver($event)->assertNoContent();

        $this->assertSame(1, DB::table('webhook_events')->count());
        $this->assertSame(1, DB::table('jobs')->count());
        // Not handled yet: the worker (php artisan queue:work) does that.
        $this->assertSame(0, Attendance::count());
        $this->artisan('queue:work', ['--once' => true])->assertSuccessful();
        $this->assertSame(1, Attendance::count());
    }

    public function test_left_before_joined_ends_in_the_same_row(): void
    {
        $this->deliver(self::event('evt_left', 'participant.left', ['room' => self::ROOM, 'participant' => self::PARTICIPANT, 'reason' => 'left', 'durationSeconds' => 61], 1794787261))->assertNoContent();
        $this->deliver(self::event('evt_joined', 'participant.joined', ['room' => self::ROOM, 'participant' => self::PARTICIPANT], 1794787200))->assertNoContent();

        $row = Attendance::sole();
        $this->assertNotNull($row->joined_at);
        $this->assertNotNull($row->left_at);
        $this->assertSame(['left', 61], [$row->leave_reason, $row->duration_seconds]);
    }

    public function test_room_started_and_finished_make_a_session(): void
    {
        $this->deliver(self::event('evt_rs', 'room.started', ['room' => self::ROOM]))->assertNoContent();
        $this->deliver(self::event('evt_rf', 'room.finished', ['room' => self::ROOM, 'usage' => ['durationSeconds' => 600, 'participantMinutes' => 19, 'moderationMinutes' => 0, 'peakParticipants' => 2]]))->assertNoContent();

        $session = RoomSession::sole();
        $this->assertNotNull($session->started_at);
        $this->assertNotNull($session->finished_at);
        $this->assertSame(19, $session->participant_minutes);
    }

    public function test_flags_unknown_types_and_project_wide_events_are_accepted(): void
    {
        $flag = ['incidentId' => 'inc_1', 'room' => self::ROOM, 'participant' => self::PARTICIPANT, 'track' => ['sid' => 'tr_1', 'source' => 'camera'], 'category' => 'violence', 'score' => 0.91, 'action' => 'blur', 'processedIn' => 'global'];
        $this->deliver(self::event('evt_flag', 'moderation.flagged', $flag))->assertNoContent();
        $this->deliver(self::event('evt_new', 'something.new', ['x' => 1]))->assertNoContent();
        $this->deliver(['region' => null] + self::event('evt_test', 'webhook.test', ['message' => 'hello']))->assertNoContent();

        $this->assertSame(3, DB::table('webhook_events')->count());
    }

    public static function forgeries(): array
    {
        return [
            'another secret' => ['whsec_someone_else', 0, null],
            '10 minutes old' => [self::WEBHOOK_SECRET, -600, null],
            'no signature' => [null, 0, ''],
            'malformed' => [null, 0, 't=1,v1=nothex'],
        ];
    }

    #[DataProvider('forgeries')]
    public function test_a_delivery_that_does_not_verify_is_refused_and_not_recorded(?string $secret, int $offset, ?string $header): void
    {
        $event = self::event('evt_forged', 'participant.joined', ['room' => self::ROOM, 'participant' => self::PARTICIPANT]);
        $response = $header !== null ? $this->deliverRaw(json_encode($event), $header) : $this->deliver($event, $secret, time() + $offset);

        $response->assertStatus(400);
        $this->assertSame(0, DB::table('webhook_events')->count());
        $this->assertSame(0, Attendance::count());
    }

    public function test_a_body_changed_after_signing_is_refused(): void
    {
        $event = self::event('evt_changed', 'participant.joined', ['room' => self::ROOM, 'participant' => self::PARTICIPANT]);
        $signature = \Purpleume\Webhook::sign(json_encode($event), self::WEBHOOK_SECRET, time());

        $this->deliverRaw(json_encode($event, JSON_PRETTY_PRINT), $signature)->assertStatus(400);
    }

    public function test_without_the_signing_secret_deliveries_get_500(): void
    {
        config(['services.purpleume.webhook_secret' => '']);
        $this->deliver(self::event('evt_x', 'webhook.test', ['message' => 'hi']))->assertStatus(500);
        $this->assertSame(0, DB::table('webhook_events')->count());
    }
}
