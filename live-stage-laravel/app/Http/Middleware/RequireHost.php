<?php

namespace App\Http\Middleware;

use App\Services\HostSession;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The host's routes: only with the host cookie. */
class RequireHost
{
    public function __construct(private HostSession $host)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        // A missing HOST_PASSCODE answers 500 with what to set, before anything else.
        $this->host->passcode();
        if (! $this->host->check($request)) {
            return response()->json(['error' => 'sign in as the host'], 401);
        }

        return $next($request);
    }
}
