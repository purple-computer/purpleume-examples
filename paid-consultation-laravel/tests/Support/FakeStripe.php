<?php

namespace Tests\Support;

use Stripe\HttpClient\ClientInterface;

/**
 * Stands in for Stripe's API: records each request stripe-php sends and
 * answers like Stripe would, without a network or a Stripe account.
 */
class FakeStripe implements ClientInterface
{
    /** @var list<array{method: string, path: string, params: array, headers: list<string>}> */
    public array $requests = [];

    public bool $fail = false;

    private int $next = 0;

    public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null)
    {
        $path = (string) parse_url($absUrl, PHP_URL_PATH);
        $this->requests[] = ['method' => strtoupper($method), 'path' => $path, 'params' => $params, 'headers' => $headers];
        if ($this->fail) {
            return [json_encode(['error' => ['type' => 'api_error', 'message' => 'Stripe is down']]), 500, []];
        }
        if ($path === '/v1/checkout/sessions') {
            $id = 'cs_test_'.(++$this->next);

            return [json_encode(['id' => $id, 'object' => 'checkout.session', 'url' => "https://checkout.stripe.com/c/pay/{$id}"]), 200, []];
        }

        return [json_encode(['error' => ['type' => 'invalid_request_error', 'message' => "no fake for {$path}"]]), 404, []];
    }
}
