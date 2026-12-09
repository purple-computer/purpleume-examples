<?php

use Illuminate\Support\Facades\Route;

// The viewer's page: watching, raising a hand, the stage.
Route::view('/', 'watch');

// The host's page: the sign-in, going live, the OBS settings, hands and stage.
Route::view('/host', 'host');
