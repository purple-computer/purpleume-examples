<?php

namespace Tests\Feature;

use Tests\TestCase;

class ConsultantTest extends TestCase
{
    public function test_the_passcode_signs_the_consultant_in(): void
    {
        $this->postJson('/api/consultant/session', ['passcode' => 'not it'])->assertUnauthorized();
        $this->postJson('/api/consultant/session', ['passcode' => self::PASSCODE])->assertOk()->assertCookie('paid-consultation-consultant', null, false);
        $this->asConsultant()->getJson('/api/consultant/session')->assertJson(['signedIn' => true]);
    }

    public function test_the_slot_routes_need_the_sign_in(): void
    {
        $this->getJson('/api/consultant/slots')->assertUnauthorized();
        $this->postJson('/api/consultant/slots', ['start' => now()->addHour()->toIso8601String(), 'minutes' => 30, 'price' => 3000])->assertUnauthorized();
        $this->withCredentials()->withUnencryptedCookie('paid-consultation-consultant', (time() + 60).'.forged')
            ->getJson('/api/consultant/slots')->assertUnauthorized();
    }

    public function test_slots_are_checked_and_cannot_overlap(): void
    {
        $this->publish(60);
        $start = fn (int $m) => now()->addMinutes($m)->toIso8601String();
        $this->asConsultant()->postJson('/api/consultant/slots', ['start' => $start(75), 'minutes' => 30, 'price' => 3000])->assertStatus(409);
        $this->asConsultant()->postJson('/api/consultant/slots', ['start' => $start(-5), 'minutes' => 30, 'price' => 3000])->assertStatus(400);
        $this->asConsultant()->postJson('/api/consultant/slots', ['start' => $start(200), 'minutes' => 5, 'price' => 3000])->assertStatus(400);
        $this->asConsultant()->postJson('/api/consultant/slots', ['start' => $start(200), 'minutes' => 30, 'price' => 10])->assertStatus(400);
        $this->assertCount(1, $this->asConsultant()->getJson('/api/consultant/slots')->json('slots'));
    }

    public function test_a_booked_slot_cannot_be_removed(): void
    {
        $free = $this->publish(60);
        $taken = $this->publish(120);
        $this->book($taken);
        $this->asConsultant()->deleteJson("/api/consultant/slots/{$taken}")->assertStatus(409);
        $this->asConsultant()->deleteJson("/api/consultant/slots/{$free}")->assertNoContent();
        $this->asConsultant()->deleteJson("/api/consultant/slots/{$free}")->assertNotFound();
    }

    public function test_a_short_passcode_is_refused_with_what_to_do(): void
    {
        config(['services.consultant.passcode' => 'short']);
        $this->getJson('/api/consultant/session')->assertStatus(500)->assertJson(['error' => 'Set CONSULTANT_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }
}
