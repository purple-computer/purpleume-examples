<?php

namespace Tests;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Testing\TestResponse;
use Purpleume\Webhook;

abstract class TestCase extends BaseTestCase
{
    use RefreshDatabase;

    public const WEBHOOK_SECRET = 'whsec_test_laravel';

    protected function setUp(): void
    {
        parent::setUp();
        config(['services.purpleume.webhook_secret' => self::WEBHOOK_SECRET, 'services.purpleume.api_secret' => '']);
    }

    /** An event in the envelope purpleUMe sends. */
    protected static function event(string $id, string $type, array $data, ?int $created = null): array
    {
        return [
            'id' => $id,
            'type' => $type,
            'created' => $created ?? time(),
            'region' => 'global',
            'project' => 'prj_01JCM4T8Z2Q0V7N3K5R9XB6DYE',
            'apiVersion' => '2026-11-15',
            'data' => $data,
        ];
    }

    /** POSTs $body with the header purpleUMe would send, or with $signature. */
    protected function deliverRaw(string $body, ?string $signature = null): TestResponse
    {
        $server = ['CONTENT_TYPE' => 'application/json'];
        $signature ??= Webhook::sign($body, self::WEBHOOK_SECRET, time());
        if ($signature !== '') {
            $server['HTTP_PURPLEUME_SIGNATURE'] = $signature;
        }

        return $this->call('POST', '/api/webhooks/purpleume', server: $server, content: $body);
    }

    protected function deliver(array $event, string $secret = self::WEBHOOK_SECRET, ?int $at = null): TestResponse
    {
        $body = json_encode($event);

        return $this->deliverRaw($body, Webhook::sign($body, $secret, $at ?? time()));
    }
}
