<?php

use Illuminate\Support\Facades\Route;

// The pages. Everything they show comes from /api; the server checks the
// client's or the reader's cookie on every request they make.
Route::view('/', 'home');
Route::view('/reader', 'reader');
Route::get('/reading/{id}', fn (string $id) => view('reading', ['id' => $id, 'role' => 'client']))->whereUuid('id');
Route::get('/reader/reading/{id}', fn (string $id) => view('reading', ['id' => $id, 'role' => 'reader']))->whereUuid('id');
