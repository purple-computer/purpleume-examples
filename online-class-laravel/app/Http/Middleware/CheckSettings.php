<?php

namespace App\Http\Middleware;

use App\Exceptions\MissingSetting;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Every /api route: answers 500 with what to set while a setting is missing,
 * and keeps answers out of caches.
 */
class CheckSettings
{
    public function handle(Request $request, Closure $next): Response
    {
        if ((string) config('services.purpleume.api_secret') === '') {
            throw new MissingSetting('Set PURPLEUME_API_SECRET in .env (see .env.example).');
        }
        if (strlen((string) config('services.teacher.passcode')) < 8) {
            throw new MissingSetting('Set TEACHER_PASSCODE to at least 8 characters in .env (see .env.example).');
        }

        $response = $next($request);
        $response->headers->set('Cache-Control', 'no-store');

        return $response;
    }
}
