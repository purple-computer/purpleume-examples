<?php

namespace App\Http\Middleware;

use App\Services\ClinicianSession;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The clinic's routes: only with the clinician's cookie. */
class RequireClinician
{
    public function __construct(private ClinicianSession $clinician)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        if (! $this->clinician->check($request)) {
            return response()->json(['error' => 'sign in first'], 401);
        }

        return $next($request);
    }
}
