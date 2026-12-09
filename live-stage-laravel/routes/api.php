<?php

use App\Http\Controllers\HostController;
use App\Http\Controllers\ViewerController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the viewer is a random id in a
// cookie (SameSite=Lax), the host a signed cookie (SameSite=Strict), so other
// sites cannot post to these routes as either. Each route counts requests in
// a named rate limiter (see AppServiceProvider).

// The viewers.
Route::post('/join', [ViewerController::class, 'join'])->middleware(['viewer:create', 'throttle:join']);
Route::middleware('viewer:required')->group(function () {
    Route::post('/token', [ViewerController::class, 'token'])->middleware('throttle:token');
    Route::post('/hand', [ViewerController::class, 'hand'])->middleware('throttle:hand');
    Route::post('/me', [ViewerController::class, 'me'])->middleware('throttle:me');
    Route::post('/leave-stage', [ViewerController::class, 'leaveStage'])->middleware('throttle:leave');
});

// The host.
Route::post('/host/sign-in', [HostController::class, 'signIn'])->middleware('throttle:sign-in');
Route::post('/host/sign-out', [HostController::class, 'signOut']);
Route::middleware('host')->prefix('host')->group(function () {
    Route::post('/token', [HostController::class, 'token'])->middleware('throttle:host-token');
    Route::post('/whip', [HostController::class, 'whip'])->middleware('throttle:whip');
    Route::post('/stage', [HostController::class, 'stage'])->middleware('throttle:host-stage');
    Route::post('/bring', [HostController::class, 'bring'])->middleware('throttle:host-change');
    Route::post('/send-back', [HostController::class, 'sendBack'])->middleware('throttle:host-change');
});
