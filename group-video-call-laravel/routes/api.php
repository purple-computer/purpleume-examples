<?php

use App\Http\Controllers\MeetingController;
use Illuminate\Support\Facades\Route;

// Under /api, without sessions or CSRF tokens: the attendee is a signed
// cookie (SameSite=Lax, so other sites cannot post with it), and the meeting
// id in the path is signed too.
Route::post('/meetings', [MeetingController::class, 'create'])->middleware('throttle:passcode');
Route::post('/meetings/{id}/join', [MeetingController::class, 'join']);
Route::post('/meetings/{id}/token', [MeetingController::class, 'token']);
