<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens and calls the
    | REST API. It stays on the server: never put it in the page or in Vite
    | variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
    ],

    /*
    | The passcode the host signs in with at /host, at least 12 characters.
    | It stands in for your sign-in.
    */

    'host' => [
        'passcode' => env('HOST_PASSCODE'),
    ],

    /*
    | The room everyone joins (live-stage when unset).
    */

    'stage' => [
        'room' => env('ROOM_NAME'),
    ],

];
