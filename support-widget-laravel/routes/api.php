<?php

use App\Http\Controllers\AgentController;
use App\Http\Controllers\VisitorController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens. The widget's routes accept only
// the sites in ALLOWED_ORIGINS (the "widget" middleware, and CORS headers from
// config/cors.php); the console's routes need the agent's SameSite=Strict
// cookie and a request from this server's own pages.

Route::middleware('throttle:api')->group(function () {
    Route::middleware('widget')->prefix('visitor')->group(function () {
        Route::post('/call', [VisitorController::class, 'call'])->middleware('throttle:call');
        Route::post('/wait', [VisitorController::class, 'wait']);
        Route::post('/end', [VisitorController::class, 'end']);
    });

    Route::get('/agent/session', [AgentController::class, 'session']);
    Route::post('/agent/session', [AgentController::class, 'signIn'])->middleware('throttle:sign-in');
    Route::delete('/agent/session', [AgentController::class, 'signOut']);
    Route::middleware('agent')->prefix('agent')->group(function () {
        Route::get('/queue', [AgentController::class, 'queue']);
        Route::post('/accept', [AgentController::class, 'accept']);
        Route::post('/token', [AgentController::class, 'token']);
        Route::post('/end', [AgentController::class, 'end']);
    });
});
