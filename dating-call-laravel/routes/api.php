<?php

use App\Http\Controllers\CallController;
use App\Http\Controllers\PurpleumeWebhookController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\TokenController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the user is a SameSite=Lax
// cookie (see SignedIn), and the webhook is checked by its signature.
Route::middleware('signed-in')->group(function () {
    Route::get('/call', [CallController::class, 'show'])->middleware('throttle:poll');
    Route::post('/call', [CallController::class, 'store'])->middleware('throttle:call');
    Route::post('/call/accept', [CallController::class, 'accept'])->middleware('throttle:call');
    Route::post('/call/end', [CallController::class, 'end'])->middleware('throttle:call');
    Route::post('/token', TokenController::class)->middleware('throttle:token');
    Route::post('/report', ReportController::class)->middleware('throttle:report');
});
Route::post('/webhooks/purpleume', PurpleumeWebhookController::class);
