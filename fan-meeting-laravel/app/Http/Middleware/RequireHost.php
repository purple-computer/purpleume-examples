<?php

namespace App\Http\Middleware;

use App\Services\HostSession;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The talent's and the staff's routes: only with the host cookie. */
class RequireHost
{
    public function __construct(private HostSession $host)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        if (! $this->host->check($request)) {
            return response()->json(['error' => 'sign in first'], 401);
        }

        return $next($request);
    }
}
