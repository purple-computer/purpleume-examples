<?php

use App\Services\HostSession;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

// The fan's page: ticket, queue, the call with the countdown, thank you.
Route::view('/', 'fan');

// The talent's page: the sign-in form, or the room and the staff controls.
Route::get('/talent', fn (Request $request, HostSession $host) => view('talent', ['signedIn' => $host->check($request)]));
