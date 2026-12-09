<?php

namespace Tests\Feature;

use App\Services\Rules;
use Tests\TestCase;

class BookingTest extends TestCase
{
    public function test_booking_holds_the_slot_and_starts_a_checkout_session(): void
    {
        $slot = $this->publish(60, 30, 4500);
        $this->assertCount(1, $this->getJson('/api/slots')->json('slots'));
        [$booking] = $this->book($slot, 'Kim');

        $request = $this->stripe->requests[0];
        $this->assertSame('/v1/checkout/sessions', $request['path']);
        $this->assertSame(4500, $request['params']['line_items'][0]['price_data']['unit_amount']);
        $this->assertSame('usd', $request['params']['line_items'][0]['price_data']['currency']);
        $this->assertSame($booking, $request['params']['metadata']['bookingId']);
        $this->assertStringEndsWith("/booking/{$booking}", $request['params']['success_url']);
        $this->assertContains("Idempotency-Key: checkout-{$booking}", $request['headers']);

        // Held: nobody else sees or takes it.
        $this->assertCount(0, $this->getJson('/api/slots')->json('slots'));
        $this->asClient(null)->postJson('/api/bookings', ['slotId' => $slot, 'name' => 'Lee'])->assertStatus(409);
    }

    public function test_if_stripe_fails_the_slot_is_free_again(): void
    {
        $slot = $this->publish(60);
        $this->stripe->fail = true;
        $this->asClient(null)->postJson('/api/bookings', ['slotId' => $slot, 'name' => 'Kim'])->assertStatus(500);
        $this->assertCount(1, $this->getJson('/api/slots')->json('slots'));
    }

    public function test_only_a_verified_webhook_makes_a_booking_paid(): void
    {
        [$booking, $client, $session] = $this->book($this->publish(60));
        $this->asClient($client)->getJson("/api/bookings/{$booking}?as=client")->assertJson(['status' => 'pending']);

        // A wrong signature, or a session that is not this booking's, changes nothing.
        $this->stripeEvent('evt_x', 'checkout.session.completed', ['id' => $session, 'payment_status' => 'paid', 'metadata' => ['bookingId' => $booking]], 'whsec_other')->assertStatus(400);
        $this->stripeEvent('evt_y', 'checkout.session.completed', ['id' => 'cs_other', 'payment_status' => 'paid', 'metadata' => ['bookingId' => $booking]])->assertNoContent();
        $this->stripeEvent('evt_z', 'checkout.session.completed', ['id' => $session, 'payment_status' => 'unpaid', 'metadata' => ['bookingId' => $booking]])->assertNoContent();
        $this->asClient($client)->getJson("/api/bookings/{$booking}?as=client")->assertJson(['status' => 'pending']);

        $this->pay($booking, $session)->assertNoContent();
        $this->asClient($client)->getJson("/api/bookings/{$booking}?as=client")->assertJson(['status' => 'paid', 'checkoutUrl' => null]);
        // The same delivery again is skipped.
        $this->pay($booking, $session)->assertNoContent();
    }

    public function test_an_expired_checkout_frees_the_slot(): void
    {
        $slot = $this->publish(60);
        [$booking, $client, $session] = $this->book($slot);
        $this->stripeEvent('evt_exp', 'checkout.session.expired', ['id' => $session, 'metadata' => ['bookingId' => $booking]])->assertNoContent();
        $this->asClient($client)->getJson("/api/bookings/{$booking}?as=client")->assertJson(['status' => 'expired']);
        $this->assertCount(1, $this->getJson('/api/slots')->json('slots'));
    }

    public function test_the_booking_opens_only_for_its_client_and_the_consultant(): void
    {
        [$booking, $client] = $this->book($this->publish(60));
        $this->asClient($client)->getJson("/api/bookings/{$booking}?as=client")->assertOk();
        $this->asClient('c-00000000-0000-0000-0000-000000000000')->getJson("/api/bookings/{$booking}?as=client")->assertNotFound();
        $this->asClient($client)->getJson("/api/bookings/{$booking}?as=consultant")->assertNotFound();
        $this->asConsultant()->getJson("/api/bookings/{$booking}?as=consultant")->assertOk()->assertJson(['clientName' => 'Kim', 'checkoutUrl' => null]);
    }

    public function test_the_secret_and_the_passcode_are_not_in_the_pages(): void
    {

        $this->get('/healthz')->assertOk();
        foreach (['/', '/consultant', '/booking/00000000-0000-0000-0000-000000000000'] as $page) {
            $this->get($page)->assertOk()->assertDontSee(self::API_SECRET)->assertDontSee(self::PASSCODE);
        }
    }

    public function test_bookings_are_limited(): void
    {
        $slot = $this->publish(60);
        for ($i = 0; $i < 10; $i++) {
            $this->asClient(null)->postJson('/api/bookings', ['slotId' => $slot, 'name' => 'Kim']);
        }
        $this->asClient(null)->postJson('/api/bookings', ['slotId' => $slot, 'name' => 'Kim'])->assertStatus(429);
        $this->assertSame(Rules::HOLD_MS, (Rules::CHECKOUT_EXPIRES_SECONDS + 60) * 1000);
    }
}
