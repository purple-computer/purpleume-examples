<?php

use App\Http\Controllers\InterviewController;
use App\Http\Controllers\PurpleumeWebhookController;
use App\Http\Controllers\RecorderReportController;
use App\Http\Controllers\SessionController;
use App\Http\Controllers\TokenController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: an interviewer is a signed
// cookie (SameSite=Lax, so other sites cannot post with it), the candidate
// the key of their link, the recorder its Bearer secret, and purpleUMe the
// signature of its webhook.

Route::post('/session', [SessionController::class, 'store'])->middleware('throttle:sign-in');
Route::get('/session', [SessionController::class, 'show']);
Route::delete('/session', [SessionController::class, 'destroy']);

// Interviewers and the candidate: the controller tells them apart.
Route::post('/interviews/{id}/token', TokenController::class);
// The candidate, with the key of their link.
Route::post('/interviews/{id}/consent', [InterviewController::class, 'consent']);

Route::middleware('signed-in')->group(function () {
    Route::get('/interviews', [InterviewController::class, 'index']);
    Route::post('/interviews', [InterviewController::class, 'store']);
    Route::get('/interviews/{id}', [InterviewController::class, 'show']);
    Route::get('/interviews/{id}/summary', [InterviewController::class, 'summary']);
    Route::put('/interviews/{id}/scorecard', [InterviewController::class, 'scorecard']);
    Route::post('/interviews/{id}/record', [InterviewController::class, 'record']);
    Route::post('/interviews/{id}/remove', [InterviewController::class, 'remove']);
});

Route::post('/recordings', RecorderReportController::class);
Route::post('/webhooks/purpleume', PurpleumeWebhookController::class);
