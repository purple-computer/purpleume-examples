<?php

namespace App\Http\Controllers;

use App\Services\Matchmaker;
use App\Services\Removals;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Log;

/**
 * POST /api/report: the visitor reports the person they are talking to. The
 * server knows who that is from the match, so the browser sends nothing: it
 * cannot report someone it was not paired with.
 */
class ReportController extends Controller
{
    public function __invoke(Request $request, Matchmaker $matchmaker, Removals $removals): Response|JsonResponse
    {
        $id = $request->attributes->get('visitor');
        $call = $id === null ? null : $matchmaker->call($id);
        if ($call === null) {
            return response()->json(['error' => 'no match'], 404);
        }

        $removals->removeAndBan($call->room, $call->peer, $call->peerIp);

        // A real service keeps reports in a database and reviews them. Here
        // they go to the log.
        Log::info('report', ['room' => $call->room, 'reporter' => $id, 'reported' => $call->peer]);

        return response()->noContent();
    }
}
