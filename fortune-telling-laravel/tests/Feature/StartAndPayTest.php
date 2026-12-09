<?php

namespace Tests\Feature;

use App\Services\Readings;
use Tests\Support\FakeStripe;
use Tests\TestCase;

class StartAndPayTest extends TestCase
{
    public function test_the_reader_signs_in_with_the_passcode_only(): void
    {
        $this->as(null, 'POST', '/api/reader/session', ['passcode' => 'wrong passcode here'])->assertStatus(401);
        $this->as(null, 'POST', '/api/reader/session', ['passcode' => self::PASSCODE])->assertOk()->assertCookie('fortune-telling-reader', null, false);
        $this->as(null, 'POST', '/api/reader/availability', ['available' => true])->assertStatus(401);
        $this->as('reader', 'GET', '/api/reader/session')->assertJson(['signedIn' => true]);
    }

    public function test_a_reading_starts_only_while_the_reader_is_available(): void
    {
        $this->as($this->client, 'GET', '/api/status')->assertJson(['readerAvailable' => false, 'pricePerMinute' => 150, 'currency' => 'usd']);
        $this->as($this->client, 'POST', '/api/readings', ['name' => 'Aiko', 'minutes' => 10])->assertStatus(409);

        $this->as('reader', 'POST', '/api/reader/availability', ['available' => true])->assertOk();
        $this->as($this->client, 'GET', '/api/status')->assertJson(['readerAvailable' => true]);
        // 30 seconds after the last heartbeat, the reader is away.
        $this->travel(31)->seconds();
        $this->as($this->client, 'GET', '/api/status')->assertJson(['readerAvailable' => false]);
    }

    public function test_starting_creates_a_checkout_session_that_holds_the_most_it_can_cost(): void
    {
        $this->as($this->client, 'POST', '/api/readings', ['name' => 'Aiko', 'minutes' => 15])->assertStatus(400);
        $this->as($this->client, 'POST', '/api/readings', ['name' => ' ', 'minutes' => 10])->assertStatus(400);

        $id = $this->startReading(20);
        $sessions = $this->stripe->to('#^/v1/checkout/sessions$#');
        $this->assertCount(1, $sessions);
        $params = $sessions[0]['params'];
        $this->assertSame('manual', $params['payment_intent_data']['capture_method']);
        $this->assertSame($id, $params['payment_intent_data']['metadata']['readingId']);
        $this->assertSame(20, $params['line_items'][0]['quantity']);
        $this->assertSame(150, $params['line_items'][0]['price_data']['unit_amount']);
        $this->assertSame("checkout-{$id}", FakeStripe::header($sessions[0], 'Idempotency-Key'));

        $reading = $this->app->make(Readings::class)->get($id);
        $this->assertSame('pending', $reading['status']);
        $this->assertSame("reading-{$id}", $reading['room']);
    }

    public function test_no_token_until_the_stripe_webhook_says_the_hold_is_in_place(): void
    {
        $id = $this->startReading();
        $this->as($this->client, 'POST', "/api/readings/{$id}/token?as=client")->assertStatus(403)->assertJson(['error' => 'not_authorized']);

        // A delivery that is not signed by Stripe changes nothing.
        $this->deliverStripe($this->holdPlaced($id), 'whsec_someone_else')->assertStatus(400);
        $this->as($this->client, 'POST', "/api/readings/{$id}/token?as=client")->assertStatus(403);

        $this->deliverStripe($this->holdPlaced($id))->assertNoContent();
        $this->deliverStripe($this->holdPlaced($id))->assertNoContent(); // repeated
        $this->assertSame('authorized', $this->app->make(Readings::class)->get($id)['status']);
        $this->assertSame('pi_test_1', $this->app->make(Readings::class)->get($id)['paymentIntentId']);
    }

    public function test_a_hold_for_less_or_in_another_currency_does_not_count(): void
    {
        $id = $this->startReading();
        $this->deliverStripe($this->holdPlaced($id, 1499, 'evt_a'))->assertNoContent();
        $this->deliverStripe($this->holdPlaced($id, 1500, 'evt_b', 'eur'))->assertNoContent();
        $this->assertSame('pending', $this->app->make(Readings::class)->get($id)['status']);
    }

    public function test_an_expired_checkout_marks_the_reading_expired(): void
    {
        $id = $this->startReading();
        $this->deliverStripe(['id' => 'evt_exp', 'object' => 'event', 'type' => 'checkout.session.expired', 'data' => ['object' => [
            'id' => 'cs_test_1', 'object' => 'checkout.session', 'metadata' => ['readingId' => $id],
        ]]])->assertNoContent();
        $this->assertSame('expired', $this->app->make(Readings::class)->get($id)['status']);
    }

    public function test_tokens_only_for_the_two_people_of_the_reading(): void
    {
        $id = $this->paidReading();

        $client = self::claims($this->as($this->client, 'POST', "/api/readings/{$id}/token?as=client")->assertOk()->json('token'));
        $this->assertSame("reading-{$id}", $client['room']);
        $this->assertSame('client', $client['sub']);
        $this->assertSame('Aiko', $client['name']);
        $this->assertTrue($client['moderation']);
        $this->assertSame(['camera', 'microphone'], $client['grants']['sources']);
        $this->assertSame(300, $client['exp'] - $client['iat']);

        $reader = self::claims($this->as('reader', 'POST', "/api/readings/{$id}/token?as=reader")->assertOk()->json('token'));
        $this->assertSame('reader', $reader['sub']);

        // Another browser, no cookie, a reader without the cookie, or a role that does not exist.
        $this->as('c-00000000-0000-4000-8000-000000000002', 'POST', "/api/readings/{$id}/token?as=client")->assertNotFound();
        $this->as(null, 'POST', "/api/readings/{$id}/token?as=client")->assertNotFound();
        $this->as($this->client, 'POST', "/api/readings/{$id}/token?as=reader")->assertNotFound();
        $this->as($this->client, 'POST', "/api/readings/{$id}/token?as=admin")->assertNotFound();
    }

    public function test_missing_settings_are_named(): void
    {
        config(['services.stripe.secret' => '']);
        $this->as('reader', 'POST', '/api/reader/availability', ['available' => true]);
        $this->as($this->client, 'POST', '/api/readings', ['name' => 'Aiko', 'minutes' => 10])->assertStatus(500)->assertJson(['error' => 'Set STRIPE_SECRET_KEY in .env (see .env.example).']);
        config(['services.reading.price_per_minute' => '']);
        $this->as($this->client, 'GET', '/api/status')->assertStatus(500)->assertJson(['error' => 'Set PRICE_PER_MINUTE in .env (see .env.example).']);
    }
}
