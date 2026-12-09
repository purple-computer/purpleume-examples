<?php

use App\Services\Products;
use Illuminate\Support\Facades\Route;

// One page: the join form, then the studio (host) or the watch page (viewers).
Route::get('/', fn () => view('show', ['products' => Products::ALL]));
