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
    | Stripe: the secret key (sk_test_... while you try this out), the signing
    | secret of the webhook endpoint (whsec_...), and the currency of the prices.
    */

    'stripe' => [
        'secret' => env('STRIPE_SECRET_KEY'),
        'api_base' => env('STRIPE_API_BASE'),
        'webhook_secret' => env('STRIPE_WEBHOOK_SECRET'),
        'currency' => env('CURRENCY', 'usd'),
    ],

    /*
    | The consultant's passcode for the mock sign-in, at least 12 characters.
    */

    'consultant' => [
        'passcode' => env('CONSULTANT_PASSCODE'),
    ],

];
