<?php

use App\Http\Controllers\ClassController;
use Illuminate\Support\Facades\Route;

// Under /api, without Laravel's sessions or CSRF tokens: the visitor is a
// random id in an HttpOnly, SameSite=Lax cookie (other sites cannot post with
// it), and what it stands for stays in the cache on the server.
Route::middleware(['settings', 'throttle:api'])->group(function () {
    Route::post('/teacher', [ClassController::class, 'teacher'])->middleware('throttle:passcode');
    Route::post('/join', [ClassController::class, 'join']);
    Route::get('/me', [ClassController::class, 'me']);
    Route::post('/token', [ClassController::class, 'token']);
    Route::post('/speak', [ClassController::class, 'speak']);
    Route::post('/end', [ClassController::class, 'end']);
    Route::post('/leave', [ClassController::class, 'leave']);
});
