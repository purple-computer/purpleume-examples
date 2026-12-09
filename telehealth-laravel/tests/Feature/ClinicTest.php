<?php

namespace Tests\Feature;

use Tests\TestCase;

class ClinicTest extends TestCase
{
    public function test_the_passcode_signs_the_clinician_in(): void
    {
        $this->postJson('/api/clinic/session', ['passcode' => 'not the passcode'])->assertUnauthorized();
        $this->postJson('/api/clinic/session', ['passcode' => self::PASSCODE])
            ->assertOk()
            ->assertCookie('telehealth-clinician', null, false);
    }

    public function test_the_clinic_routes_need_the_sign_in(): void
    {
        $this->getJson('/api/clinic/visits')->assertUnauthorized();
        $this->postJson('/api/clinic/visits', ['patientName' => 'Ana'])->assertUnauthorized();
        $this->postJson('/api/clinic/visits/00000000-0000-0000-0000-000000000000/admit')->assertUnauthorized();
        $this->postJson('/api/clinic/visits/00000000-0000-0000-0000-000000000000/end')->assertUnauthorized();
        // A cookie signed with another passcode does not count.
        $this->withCredentials()->withUnencryptedCookie('telehealth-clinician', (time() + 60).'.forged')
            ->getJson('/api/clinic/visits')->assertUnauthorized();
    }

    public function test_a_short_passcode_is_refused_with_what_to_do(): void
    {
        config(['services.clinic.passcode' => 'short']);
        $this->getJson('/api/clinic/session')->assertStatus(500)->assertJson(['error' => 'Set CLINICIAN_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_sign_in_attempts_are_limited(): void
    {
        for ($i = 0; $i < 10; $i++) {
            $this->postJson('/api/clinic/session', ['passcode' => 'wrong'])->assertUnauthorized();
        }
        $this->postJson('/api/clinic/session', ['passcode' => self::PASSCODE])->assertStatus(429);
    }

    public function test_a_visit_needs_a_patient_name(): void
    {
        $this->asClinician()->postJson('/api/clinic/visits', ['patientName' => ''])->assertUnprocessable();
    }
}
