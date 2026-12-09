<?php

namespace Tests\Support;

use Purpleume\Http\Request;
use Purpleume\Http\Response;
use Purpleume\Http\Transport;

/** Stands in for purpleUMe's REST API: records each request and answers with the next response. */
class FakeTransport implements Transport
{
    /** @var list<Request> */
    public array $requests = [];

    /** @param list<Response> $responses */
    public function __construct(private array $responses = [])
    {
    }

    public function send(Request $request): Response
    {
        $this->requests[] = $request;

        return array_shift($this->responses) ?? new Response(204);
    }
}
