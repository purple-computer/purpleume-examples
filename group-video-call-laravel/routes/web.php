<?php

use App\Http\Controllers\MeetingController;
use Illuminate\Support\Facades\Route;

// The host's page: the passcode creates a meeting link.
Route::view('/', 'home');

// The meeting link: the lobby, then the call.
Route::get('/m/{id}', [MeetingController::class, 'show']);
