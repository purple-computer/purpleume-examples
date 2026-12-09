<?php

namespace App\Exceptions;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/** A setting in .env is missing: answered as a 500 that says what to do. */
class MissingSetting extends RuntimeException
{
    public function report(): void
    {
        Log::error($this->getMessage());
    }

    public function render(): JsonResponse
    {
        return response()->json(['error' => $this->getMessage()], 500);
    }
}
