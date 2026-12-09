<?php

namespace App\Http\Controllers;

use App\Services\Bookings;
use App\Services\ConsultantSession;
use App\Services\Payments;
use App\Services\Rules;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

/** The consultant's routes. All but the session routes are behind the "consultant" middleware. */
class ConsultantController extends Controller
{
    public function __construct(private Bookings $bookings)
    {
    }

    /** GET /api/consultant/session: whether this browser is signed in. */
    public function session(Request $request, ConsultantSession $consultant): JsonResponse
    {
        $consultant->passcode(); // says what to do when CONSULTANT_PASSCODE is missing

        return response()->json(['signedIn' => $consultant->check($request)]);
    }

    /** POST /api/consultant/session {"passcode"}: the mock sign-in. */
    public function signIn(Request $request, ConsultantSession $consultant): JsonResponse
    {
        $cookie = $consultant->signIn($request->input('passcode'), $request);
        if ($cookie === null) {
            return response()->json(['error' => 'wrong passcode'], 401);
        }

        return response()->json(['signedIn' => true])->withCookie($cookie);
    }

    /** DELETE /api/consultant/session */
    public function signOut(ConsultantSession $consultant): JsonResponse
    {
        return response()->json(['signedIn' => false])->withCookie($consultant->signOut());
    }

    /** GET /api/consultant/slots: every slot that has not ended, with its booking. */
    public function slots(): JsonResponse
    {
        $now = Rules::now();

        return response()->json(['slots' => array_map(fn ($s) => [
            'id' => $s['slot']['id'],
            'start' => $s['slot']['start'],
            'end' => $s['slot']['end'],
            'price' => $s['slot']['price'],
            'currency' => Payments::currency(),
            'booking' => Rules::holdsSlot($s['booking'], $now)
                ? ['id' => $s['booking']['id'], 'status' => $s['booking']['status'], 'clientName' => $s['booking']['clientName']]
                : null,
        ], $this->bookings->slots($now))]);
    }

    /** POST /api/consultant/slots {"start": "<ISO 8601>", "minutes": 30, "price": 3000}. Cents. */
    public function addSlot(Request $request): JsonResponse
    {
        $valid = $request->validate([
            'start' => ['required', 'date'],
            'minutes' => ['required', 'integer'],
            'price' => ['required', 'integer'],
        ]);
        $start = (int) (strtotime($valid['start']) * 1000);
        $error = Rules::slotError($start, (int) $valid['minutes'], (int) $valid['price'], Rules::now());
        if ($error !== null) {
            return response()->json(['error' => $error], 400);
        }
        $slot = $this->bookings->addSlot($start, (int) $valid['minutes'], (int) $valid['price']);
        if ($slot === null) {
            return response()->json(['error' => 'This slot overlaps another one.'], 409);
        }

        return response()->json(['id' => $slot['id']], 201);
    }

    /** DELETE /api/consultant/slots/{id} */
    public function deleteSlot(string $id): Response|JsonResponse
    {
        return match ($this->bookings->deleteSlot($id, Rules::now())) {
            'missing' => response()->json(['error' => 'no such slot'], 404),
            'booked' => response()->json(['error' => 'This slot is booked.'], 409),
            default => response()->noContent(),
        };
    }
}
