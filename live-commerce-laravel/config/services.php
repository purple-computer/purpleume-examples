<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens and the visitor's
    | cookie, and calls the REST API. It stays on the server: never put it in
    | the page or in Vite variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
    ],

    /*
    | Whoever joins with this passcode hosts the show (camera, microphone, Show
    | now, Pin). At least 12 characters; without it, nobody can host.
    */

    'host' => [
        'passcode' => env('HOST_PASSCODE'),
    ],

    /*
    | The room of the show, and the currency of the prices in App\Services\Products.
    */

    'show' => [
        'room' => env('SHOW_ROOM', 'live-shop'),
        'currency' => env('CURRENCY', 'usd'),
    ],

];
