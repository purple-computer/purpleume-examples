<?php

namespace Tests\Feature;

use App\Http\Controllers\PatientController;
use App\Services\Visits;
use Purpleume\Http\Response;
use Tests\TestCase;

use function Purpleume\decodeToken;

class VisitTest extends TestCase
{
    /** Creates a visit as the clinician. @return array{0: string, 1: string} the visit id and the link */
    private function createVisit(string $name = 'Ana Silva'): array
    {
        $res = $this->asClinician()->postJson('/api/clinic/visits', ['patientName' => $name])->assertCreated();

        return [$res->json('id'), $res->json('link')];
    }

    /** Opens the link as a new patient, and returns their cookie. */
    private function openLink(string $link): string
    {
        $this->resetCookies();
        $res = $this->get(parse_url($link, PHP_URL_PATH))->assertRedirect('/visit');

        return $res->getCookie(PatientController::COOKIE, false)->getValue();
    }

    public function test_the_patient_gets_a_token_only_after_the_clinician_admits_them(): void
    {
        [$id, $link] = $this->createVisit();
        $patient = $this->openLink($link);

        $this->asPatient($patient)->getJson('/api/visit')->assertOk()->assertJson(['patientName' => 'Ana Silva', 'state' => 'scheduled']);
        // Not admitted: no token, also not while waiting.
        $this->asPatient($patient)->postJson('/api/visit/token')->assertForbidden();
        $this->asPatient($patient)->postJson('/api/visit/wait')->assertOk()->assertJson(['state' => 'waiting']);
        $this->asPatient($patient)->postJson('/api/visit/token')->assertForbidden();
        $this->asClinician()->getJson('/api/clinic/visits')->assertJsonPath('visits.0.state', 'waiting');

        $clinician = $this->asClinician()->postJson("/api/clinic/visits/{$id}/admit")->assertOk()->json('token');
        $this->asPatient($patient)->postJson('/api/visit/wait')->assertJson(['state' => 'admitted']);
        $token = $this->asPatient($patient)->postJson('/api/visit/token')->assertOk()->json('token');

        $p = decodeToken($token)->claims;
        $c = decodeToken($clinician)->claims;
        $this->assertStringStartsWith('visit-', $p['room']);
        $this->assertSame($p['room'], $c['room']);
        $this->assertSame('patient', $p['sub']);
        $this->assertSame('Ana Silva', $p['name']);
        $this->assertSame('clinician', $c['sub']);
        $this->assertSame(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => true], $p['grants']);
        $this->assertSame(600, $p['exp'] - $p['iat']);
    }

    public function test_only_a_waiting_patient_can_be_admitted(): void
    {
        [$id, $link] = $this->createVisit();
        $this->asClinician()->postJson("/api/clinic/visits/{$id}/admit")->assertStatus(409);
        $patient = $this->openLink($link);
        $this->asPatient($patient)->postJson('/api/visit/wait');
        // The page stopped asking (the tab was closed): out of the waiting room.
        $this->travel(Visits::WAITING_SECONDS + 1)->seconds();
        $this->asClinician()->postJson("/api/clinic/visits/{$id}/admit")->assertStatus(409);
        $this->asPatient($patient)->postJson('/api/visit/wait');
        $this->asPatient($patient)->postJson('/api/visit/leave')->assertNoContent();
        $this->asClinician()->postJson("/api/clinic/visits/{$id}/admit")->assertStatus(409);
        $this->asClinician()->postJson('/api/clinic/visits/00000000-0000-0000-0000-000000000000/admit')->assertNotFound();
    }

    public function test_opening_the_link_again_ends_the_earlier_session(): void
    {
        [, $link] = $this->createVisit();
        $first = $this->openLink($link);
        $second = $this->openLink($link);
        $this->asPatient($first)->getJson('/api/visit')->assertNotFound();
        $this->asPatient($second)->getJson('/api/visit')->assertOk();
        $this->asPatient(null)->getJson('/api/visit')->assertNotFound();
        $this->resetCookies();
        $this->get('/v/not-a-key')->assertNotFound();
    }

    public function test_end_visit_closes_the_room_and_the_link_stops_working(): void
    {
        [$id, $link] = $this->createVisit();
        $patient = $this->openLink($link);
        $this->asPatient($patient)->postJson('/api/visit/wait');
        $room = decodeToken($this->asClinician()->postJson("/api/clinic/visits/{$id}/admit")->json('token'))->claims['room'];

        $this->asClinician()->postJson("/api/clinic/visits/{$id}/end")->assertOk();
        $this->assertSame('DELETE', $this->api->requests[0]->method);
        $this->assertSame("https://api.purpleume.com/v1/rooms/{$room}", $this->api->requests[0]->url);

        $this->asPatient($patient)->postJson('/api/visit/token')->assertNotFound();
        $this->asClinician()->postJson("/api/clinic/visits/{$id}/token")->assertStatus(409);
        $this->resetCookies();
        $this->get(parse_url($link, PHP_URL_PATH))->assertNotFound();
        $this->asClinician()->getJson('/api/clinic/visits')->assertJsonPath('visits.0.state', 'finished');
    }

    public function test_ending_a_visit_whose_room_is_empty_still_finishes_it(): void
    {
        $this->fakeApi(new Response(404, [], '{"error":{"code":"not_found","message":"no such room"}}'));
        [$id] = $this->createVisit();
        $this->asClinician()->postJson("/api/clinic/visits/{$id}/end")->assertOk();
        $this->asClinician()->getJson('/api/clinic/visits')->assertJsonPath('visits.0.state', 'finished');
    }
}
