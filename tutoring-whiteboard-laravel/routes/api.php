<?php

use App\Http\Controllers\LessonController;
use App\Http\Controllers\TutorController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the cookies are SameSite=Lax,
// so another site's page cannot post with them.
Route::post('/tutor/session', [TutorController::class, 'signIn'])->middleware('throttle:sign-in');
Route::delete('/tutor/session', [TutorController::class, 'signOut']);
Route::post('/lessons', [TutorController::class, 'open'])->middleware('tutor');
Route::post('/lessons/{room}/token', [LessonController::class, 'token'])->middleware('throttle:token');
