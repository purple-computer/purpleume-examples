<?php

namespace App\Http\Controllers;

use App\Services\Billing;
use App\Services\Payments;
use App\Services\Readings;
use App\Services\Sweeper;
use Illuminate\Http\JsonResponse;

/**
 * GET /api/status: what the start page shows. Whether the reader is
 * available, the price of a minute and the lengths a client can buy.
 */
class StatusController extends Controller
{
    public function __invoke(Readings $readings, Sweeper $sweeper): JsonResponse
    {
        $sweeper->soon();

        return response()->json([
            'readerAvailable' => $readings->readerAvailableUntil() > now()->getTimestampMs(),
            'pricePerMinute' => ReadingController::pricePerMinute(),
            'currency' => Payments::currency(),
            'choices' => Billing::MINUTE_CHOICES,
        ]);
    }
}
