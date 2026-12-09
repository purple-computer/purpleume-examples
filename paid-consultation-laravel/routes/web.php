<?php

use Illuminate\Support\Facades\Route;

// The client's page: free slots, and booking one.
Route::view('/', 'home');
// The consultant's page: sign-in, publishing slots, the bookings.
Route::view('/consultant', 'consultant');
// The consultation page for either side: the status, the countdown and the call.
Route::view('/booking/{id}', 'booking', ['role' => 'client'])->whereUuid('id');
Route::view('/consultant/booking/{id}', 'booking', ['role' => 'consultant'])->whereUuid('id');
