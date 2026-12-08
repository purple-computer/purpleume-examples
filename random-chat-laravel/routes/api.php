<?php

use App\Http\Controllers\MatchController;
use App\Http\Controllers\PurpleumeWebhookController;
use App\Http\Controllers\ReportController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the visitor is a cookie (see
// IdentifyVisitor), and the webhook is checked by its signature.
Route::post('/match', [MatchController::class, 'match'])->middleware(['visitor:create', 'throttle:match']);
Route::post('/token', [MatchController::class, 'token'])->middleware(['visitor', 'throttle:token']);
Route::post('/leave', [MatchController::class, 'leave'])->middleware('visitor');
Route::post('/report', ReportController::class)->middleware(['visitor', 'throttle:report']);
Route::post('/webhooks/purpleume', PurpleumeWebhookController::class);
