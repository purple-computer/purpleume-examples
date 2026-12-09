<?php

namespace App\Http\Controllers;

use App\Services\Sweeper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * GET /api/cron/sweep: ends readings whose minutes are used up or whose room
 * stayed empty, and charges ended ones. For a platform's cron job, when the
 * scheduler does not run (see the README).
 *
 * With CRON_SECRET set, only "Authorization: Bearer <CRON_SECRET>" is
 * accepted. Without it anyone may call it, within the rate limit: it only
 * does what the rules would do on the next page request anyway.
 */
class SweepController extends Controller
{
    public function __invoke(Request $request, Sweeper $sweeper): JsonResponse
    {
        $secret = (string) config('services.reading.cron_secret');
        if ($secret !== '' && ! hash_equals("Bearer {$secret}", (string) $request->header('Authorization'))) {
            return response()->json(['error' => 'unauthorized'], 401);
        }

        return response()->json(['done' => $sweeper->sweep(now()->getTimestampMs())]);
    }
}
