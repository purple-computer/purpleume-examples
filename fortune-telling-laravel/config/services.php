<?php

return [

    /*
    |--------------------------------------------------------------------------
    | purpleUMe
    |--------------------------------------------------------------------------
    |
    | The API key secret (pum_sk_...) signs connection tokens and closes rooms
    | through the REST API. The webhook signing secret (whsec_...) is needed:
    | the minutes of a reading are counted from participant.joined and
    | participant.left. Both stay on the server: never put them in the page or
    | in Vite variables (VITE_...), which end up in the browser's code.
    |
    */

    'purpleume' => [
        'api_secret' => env('PURPLEUME_API_SECRET'),
        'webhook_secret' => env('PURPLEUME_WEBHOOK_SECRET'),
    ],

    /*
    |--------------------------------------------------------------------------
    | Stripe
    |--------------------------------------------------------------------------
    |
    | The secret key puts a hold on the client's card and captures the minutes
    | used. The webhook signing secret verifies Stripe's deliveries.
    | STRIPE_API_BASE is for tests against a stand-in for Stripe only.
    |
    */

    'stripe' => [
        'secret' => env('STRIPE_SECRET_KEY'),
        'webhook_secret' => env('STRIPE_WEBHOOK_SECRET'),
        'api_base' => env('STRIPE_API_BASE'),
        'currency' => strtolower((string) env('CURRENCY', 'usd')) ?: 'usd',
    ],

    /*
    |--------------------------------------------------------------------------
    | The reading
    |--------------------------------------------------------------------------
    |
    | PRICE_PER_MINUTE: a whole number in the smallest unit of CURRENCY (cents
    | for usd). CONSULTANT_PASSCODE: the reader's mock sign-in. CRON_SECRET:
    | optional, protects GET /api/cron/sweep.
    |
    */

    'reading' => [
        'price_per_minute' => env('PRICE_PER_MINUTE'),
        'passcode' => env('CONSULTANT_PASSCODE'),
        'cron_secret' => env('CRON_SECRET'),
    ],

];
