<?php

namespace Tests\Feature;

use Tests\TestCase;

class AgentTest extends TestCase
{
    public function test_the_passcode_signs_the_agent_in(): void
    {
        $this->postJson('/api/agent/session', ['passcode' => 'not it'])->assertUnauthorized();
        $this->postJson('/api/agent/session', ['passcode' => self::PASSCODE, 'name' => 'Mia'])
            ->assertOk()->assertJson(['name' => 'Mia'])->assertCookie('support-agent', null, false);
        $this->asAgent('Mia')->getJson('/api/agent/session')->assertJson(['signedIn' => true, 'name' => 'Mia']);
    }

    public function test_the_console_routes_need_the_sign_in_and_this_server(): void
    {
        $this->getJson('/api/agent/queue')->assertUnauthorized();
        $this->postJson('/api/agent/accept', ['id' => 'x'])->assertUnauthorized();
        $this->withCredentials()->withUnencryptedCookie('support-agent', (time() + 60).'.0123456789abcdef01234567.TWlh.forged')
            ->getJson('/api/agent/queue')->assertUnauthorized();
        // Signed in, but sent from another site's page.
        $this->asAgent()->withHeaders(['Origin' => 'https://evil.example'])->getJson('/api/agent/queue')->assertForbidden();
    }

    public function test_an_agent_gets_tokens_and_ends_only_their_own_call(): void
    {
        $call = $this->widget('call', ['name' => 'Ana'])->json();
        $this->asAgent('Mia')->postJson('/api/agent/accept', ['id' => $call['ticket']])->assertOk();
        $this->asAgent('Leo')->postJson('/api/agent/token', ['id' => $call['ticket']])->assertNotFound();
        $this->asAgent('Leo')->postJson('/api/agent/end', ['id' => $call['ticket']])->assertNotFound();
        $this->assertCount(0, $this->api->requests);
    }

    public function test_a_short_passcode_is_refused_with_what_to_do(): void
    {
        config(['services.widget.agent_passcode' => 'short']);
        $this->getJson('/api/agent/session')->assertStatus(500)->assertJson(['error' => 'Set AGENT_PASSCODE to at least 12 characters in .env (see .env.example).']);
    }

    public function test_the_pages_and_the_widget_file(): void
    {
        $this->get('/healthz')->assertOk();
        $this->get('/')->assertOk()->assertSee('/widget.js');
        $this->get('/agent')->assertOk()->assertSee('Support console')->assertDontSee(self::API_SECRET)->assertDontSee(self::PASSCODE);
        $widget = $this->get('/widget.js')->assertOk()->assertHeader('Access-Control-Allow-Origin', '*');
        $this->assertStringContainsString('text/javascript', $widget->headers->get('Content-Type'));
        $this->assertStringNotContainsString(self::API_SECRET, $widget->getContent());
    }
}
