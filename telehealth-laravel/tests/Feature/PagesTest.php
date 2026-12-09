<?php

namespace Tests\Feature;

use Tests\TestCase;

class PagesTest extends TestCase
{
    public function test_the_pages_and_the_health_check_answer(): void
    {
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('/clinic');
        $this->get('/clinic')->assertOk()->assertSee('Create a visit');
        $this->get('/visit')->assertOk()->assertSee('waiting room');
    }

    public function test_the_secret_is_not_in_the_pages(): void
    {
        foreach (['/', '/clinic', '/visit'] as $page) {
            $this->get($page)->assertDontSee(self::API_SECRET)->assertDontSee(self::PASSCODE);
        }
    }
}
