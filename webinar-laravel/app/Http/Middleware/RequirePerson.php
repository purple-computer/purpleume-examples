<?php

namespace App\Http\Middleware;

use App\Services\People;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/** The webinar's routes: only for someone who joined (an attendee) or signed in (a presenter). */
class RequirePerson
{
    public function __construct(private People $people)
    {
    }

    public function handle(Request $request, Closure $next): Response
    {
        $person = $this->people->of($request);
        if ($person === null) {
            return response()->json(['error' => 'join first'], 401);
        }
        $request->attributes->set('person', $person);

        return $next($request);
    }
}
