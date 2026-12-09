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
    | The room is the one room of the event: the talent stays in it, and the
    | fans come in one at a time. Set MEET_ROOM to run several events from one
    | project.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
        'room' => env('MEET_ROOM') ?: 'fan-meeting',
    ],

    /*
    | The passcode of the talent and the staff at /talent (12 characters or
    | more). Anyone who knows it can issue tickets and end turns.
    */

    'host' => [
        'passcode' => env('HOST_PASSCODE'),
    ],

];
