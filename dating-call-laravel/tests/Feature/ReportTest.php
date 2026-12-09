<?php

namespace Tests\Feature;

use App\Http\Controllers\ReportController;
use App\Services\Calls;
use Purpleume\Http\Response;
use Tests\TestCase;

class ReportTest extends TestCase
{
    public function test_a_report_removes_the_other_person_with_ban_blocks_the_two_and_ends_the_call(): void
    {
        $id = $this->callSam();

        // The browser sends only the call's id: the server knows who the other person is.
        $this->as('sam', 'POST', '/api/report', ['id' => $id])->assertNoContent();

        $this->assertCount(1, $this->api->requests);
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/{$id}/participants/alex?ban=true", $this->api->requests[0]->url);
        $this->as('alex', 'GET', '/api/call')->assertJsonPath('call.reason', 'reported')->assertJsonPath('call.state', 'ended');
        // The two cannot call each other, either way, for 30 days.
        $this->as('alex', 'POST', '/api/call', ['to' => 'sam'])->assertStatus(409)->assertExactJson(['error' => 'blocked']);
        $this->as('sam', 'POST', '/api/call', ['to' => 'alex'])->assertStatus(409);
        $this->travel(ReportController::BLOCK_SECONDS + 1)->seconds();
        $this->as('sam', 'POST', '/api/call', ['to' => 'alex'])->assertOk();
    }

    public function test_someone_who_had_already_left_is_still_blocked(): void
    {
        $this->fakeApi(new Response(404, [], '{"error":{"code":"not_found","message":"no such participant"}}'));
        $id = $this->callSam();
        $this->as('alex', 'POST', '/api/report', ['id' => $id])->assertNoContent();
        $this->as('sam', 'POST', '/api/call', ['to' => 'alex'])->assertStatus(409);
    }

    public function test_only_someone_in_the_call_can_report(): void
    {
        $other = $this->app->make(Calls::class)->start('robin', 'kai');
        $this->as('alex', 'POST', '/api/report', ['id' => $other->id])->assertNotFound();
        $this->as('alex', 'POST', '/api/report', [])->assertNotFound();
        $this->assertCount(0, $this->api->requests);
    }

    public function test_reports_are_limited(): void
    {
        $id = $this->callSam();
        for ($i = 0; $i < 5; $i++) {
            $this->as('sam', 'POST', '/api/report', ['id' => $id])->assertNoContent();
        }
        $this->as('sam', 'POST', '/api/report', ['id' => $id])->assertStatus(429);
    }
}
