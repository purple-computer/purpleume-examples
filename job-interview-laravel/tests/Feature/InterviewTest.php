<?php

namespace Tests\Feature;

use App\Services\Interviews;
use App\Services\Keys;
use Purpleume\Http\Response;
use Tests\TestCase;

use function Purpleume\decodeToken;

class InterviewTest extends TestCase
{
    public function test_healthz_and_the_pages(): void
    {
        $this->withoutVite();
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('Interviewer passcode');
        $this->get('/i/0123456789')->assertOk()->assertSee('I agree to this interview being recorded');
        // The interviewers' pages need the session.
        $this->as(null)->get('/interview/0123456789')->assertRedirect('/');
        $this->as($this->signIn())->get('/interview/0123456789')->assertOk()->assertSee('Panel chat');
    }

    public function test_sign_in_needs_the_passcode_and_a_name(): void
    {
        $this->as(null)->postJson('/api/session', ['name' => 'Ada', 'passcode' => 'wrong'])->assertForbidden();
        $this->as(null)->postJson('/api/session', ['name' => '', 'passcode' => self::PASSCODE])->assertStatus(400);
        $cookie = $this->as(null)->postJson('/api/session', ['name' => 'Ada', 'passcode' => self::PASSCODE])->assertOk()->headers->getCookies()[0];
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());
        $this->as($cookie->getValue())->getJson('/api/session')->assertOk()->assertJson(['name' => 'Ada']);
        $this->as(null)->getJson('/api/session')->assertUnauthorized();
        $this->as($cookie->getValue().'x')->getJson('/api/session')->assertUnauthorized();
    }

    public function test_the_passcode_cannot_be_guessed_quickly(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->as(null)->postJson('/api/session', ['name' => 'Ada', 'passcode' => "guess {$i}"])->assertForbidden();
        }
        $this->as(null)->postJson('/api/session', ['name' => 'Ada', 'passcode' => self::PASSCODE])->assertTooManyRequests();
    }

    public function test_without_a_long_enough_passcode_nobody_signs_in(): void
    {
        config(['services.interviewer.passcode' => 'short']);
        $this->as(null)->postJson('/api/session', ['name' => 'Ada', 'passcode' => 'short'])->assertServerError()
            ->assertJson(['error' => 'Set INTERVIEWER_PASSCODE (12 or more characters) in .env (see .env.example).']);
    }

    public function test_scheduling_and_the_list_are_for_interviewers(): void
    {
        $this->as(null)->postJson('/api/interviews', ['candidateName' => 'Grace', 'position' => 'Engineer'])->assertUnauthorized();
        $ada = $this->signIn();
        $this->as($ada)->postJson('/api/interviews', ['candidateName' => '', 'position' => 'Engineer'])->assertStatus(400);
        [$id] = $this->schedule($ada);
        $this->as($ada)->getJson('/api/interviews')->assertOk()->assertJsonPath('0.id', $id)->assertJsonPath('0.candidateName', 'Grace');
        $this->as($ada)->getJson("/api/interviews/{$id}")->assertOk()->assertJsonPath('recorderReady', true)->assertJsonPath('criteria', Interviews::CRITERIA);
    }

    public function test_two_kinds_of_tokens_with_their_own_grants(): void
    {
        $ada = $this->signIn('Ada');
        [$id, $key] = $this->schedule($ada);

        $res = $this->tokenFor($ada, $id)->assertOk()->assertJson(['role' => 'interviewer']);
        $claims = decodeToken($res->json('token'))->claims;
        $this->assertSame("interview-{$id}", $claims['room']);
        $this->assertMatchesRegularExpression('/^interviewer-[0-9a-f-]{36}$/', $claims['sub']);
        $this->assertSame('Ada', $claims['name']);
        $this->assertSame(600, $claims['exp'] - $claims['iat']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => true], $claims['grants']);

        $res = $this->tokenFor(null, $id, ['key' => $key])->assertOk()->assertJson(['role' => 'candidate']);
        $claims = decodeToken($res->json('token'))->claims;
        $this->assertSame("candidate-{$id}", $claims['sub']);
        $this->assertSame('Grace', $claims['name']);
        $this->assertSame('{"role":"candidate"}', $claims['metadata']);
        $this->assertEquals(['publish' => true, 'subscribe' => true, 'sources' => ['camera', 'microphone'], 'message' => false], $claims['grants']);
    }

    public function test_no_token_without_the_session_or_the_right_key(): void
    {
        $ada = $this->signIn();
        [$id, $key] = $this->schedule($ada);
        [$other, $otherKey] = $this->schedule($ada);
        $this->tokenFor(null, $id)->assertForbidden();
        $this->tokenFor(null, $id, ['key' => $otherKey])->assertForbidden();
        $this->tokenFor(null, $id, ['key' => 'made-up'])->assertForbidden();
        $this->tokenFor(null, 'ffffffffff', ['key' => $key])->assertNotFound();
        // A key made with another API key opens nothing.
        $this->tokenFor(null, $id, ['key' => (new Keys(self::API_SECRET.'x'))->candidateKey($id)])->assertForbidden();
    }

    public function test_consent_is_stored_once_with_the_candidates_key_only(): void
    {
        $ada = $this->signIn();
        [$id, $key] = $this->schedule($ada);
        $this->as(null)->postJson("/api/interviews/{$id}/consent", ['key' => 'made-up', 'consent' => true])->assertNotFound();
        $this->as(null)->postJson("/api/interviews/{$id}/consent", ['key' => $key, 'consent' => 'yes'])->assertStatus(400);
        $this->as(null)->postJson("/api/interviews/{$id}/consent", ['key' => $key, 'consent' => true])->assertOk();
        $first = $this->app->make(Interviews::class)->get($id)['consentAt'];
        $this->assertIsInt($first);
        $this->as(null)->postJson("/api/interviews/{$id}/consent", ['key' => $key, 'consent' => true])->assertOk();
        $this->assertSame($first, $this->app->make(Interviews::class)->get($id)['consentAt']);
    }

    public function test_each_interviewer_has_a_scorecard_and_the_summary_averages_them(): void
    {
        $ada = $this->signIn('Ada');
        $bob = $this->signIn('Bob');
        [$id, $key] = $this->schedule($ada);

        $this->as($ada)->putJson("/api/interviews/{$id}/scorecard", ['scores' => ['Communication' => 5, 'Collaboration' => 4], 'notes' => ''])->assertOk();
        $this->as($bob)->putJson("/api/interviews/{$id}/scorecard", ['scores' => ['Communication' => 4], 'notes' => '  Clear answers.  '])->assertOk();
        foreach ([['Communication' => 6], ['Communication' => 2.5], ['Charm' => 5], [3]] as $bad) {
            $this->as($ada)->putJson("/api/interviews/{$id}/scorecard", ['scores' => $bad, 'notes' => ''])->assertStatus(400);
        }
        $this->as($ada)->putJson("/api/interviews/{$id}/scorecard", ['scores' => [], 'notes' => str_repeat('x', 5001)])->assertStatus(400);
        $this->as(null)->putJson("/api/interviews/{$id}/scorecard", ['scores' => [], 'notes' => ''])->assertUnauthorized();

        $this->as($ada)->getJson("/api/interviews/{$id}")->assertJsonPath('card.scores.Communication', 5);
        $summary = $this->as($bob)->getJson("/api/interviews/{$id}/summary")->assertOk();
        $summary->assertJsonPath('totals.Communication', ['average' => 4.5, 'count' => 2]);
        $summary->assertJsonPath('totals.Collaboration', ['average' => 4, 'count' => 1]);
        $summary->assertJsonPath('totals.Role knowledge', ['average' => null, 'count' => 0]);
        // Notes are kept as typed.
        $this->assertContains('  Clear answers.  ', array_column($summary->json('cards'), 'notes'));
        // The candidate's key reads no scores.
        $this->as(null)->getJson("/api/interviews/{$id}/summary?key={$key}")->assertUnauthorized();
    }
}
