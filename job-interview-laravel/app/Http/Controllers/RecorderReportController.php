<?php

namespace App\Http\Controllers;

use App\Services\Interviews;
use App\Services\Recorder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * POST /api/recordings {room, files, error?}: the recorder reports that it
 * left the room and closed its files. Only the recorder has RECORDER_SECRET.
 */
class RecorderReportController extends Controller
{
    public function __invoke(Request $request, Recorder $recorder, Interviews $interviews): JsonResponse
    {
        if (! $recorder->isRecorder($request->header('Authorization'))) {
            return response()->json(['error' => 'unauthorized'], 401);
        }
        $report = Recorder::parseReport($request->json()->all());
        if ($report === null) {
            return response()->json(['error' => 'room and files'], 400);
        }
        $interview = $interviews->ofRoom($report['room']);
        if ($interview === null) {
            return response()->json(['error' => 'no such interview'], 404);
        }
        $state = isset($report['error']) && $report['files'] === [] ? 'failed' : 'done';
        $interviews->update($interview['id'], fn ($i) => [...$i, 'recording' => ['state' => $state, 'files' => $report['files'], ...(isset($report['error']) ? ['error' => $report['error']] : [])]]);

        return response()->json(['ok' => true]);
    }
}
