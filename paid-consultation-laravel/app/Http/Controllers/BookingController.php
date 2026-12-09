<?php

namespace App\Http\Controllers;

use App\Services\BookingTokens;
use App\Services\Bookings;
use App\Services\ConsultantSession;
use App\Services\Payments;
use App\Services\Rules;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Cookie;

/**
 * The client's routes, and the booking's status and token for both sides.
 * The client is anonymous: a random id in a cookie. Their booking opens only
 * in the browser that holds it.
 */
class BookingController extends Controller
{
    public const CLIENT_COOKIE = 'paid-consultation-client';

    public function __construct(private Bookings $bookings)
    {
    }

    /** GET /api/slots: the slots a client can book. */
    public function slots(): JsonResponse
    {
        $now = Rules::now();
        $free = array_filter($this->bookings->slots($now), fn ($s) => $s['slot']['start'] > $now && ! Rules::holdsSlot($s['booking'], $now));

        return response()->json(['slots' => array_values(array_map(fn ($s) => [
            'id' => $s['slot']['id'],
            'start' => $s['slot']['start'],
            'end' => $s['slot']['end'],
            'price' => $s['slot']['price'],
            'currency' => Payments::currency(),
        ], $free))]);
    }

    /**
     * POST /api/bookings {"slotId", "name"}: holds the slot and answers with
     * the address of a Stripe Checkout page. The booking stays pending until
     * Stripe's webhook says it was paid.
     */
    public function store(Request $request, Payments $payments): JsonResponse
    {
        $valid = $request->validate([
            'slotId' => ['required', 'string'],
            'name' => ['required', 'string', 'max:60'],
        ]);
        [$clientId, $cookie] = $this->clientId($request);
        $now = Rules::now();
        $booking = $this->bookings->hold($valid['slotId'], $clientId, trim($valid['name']), $now);
        if ($booking === 'missing') {
            return response()->json(['error' => 'This slot is not available.'], 404);
        }
        if ($booking === 'taken') {
            return response()->json(['error' => 'Someone else has just booked this slot.'], 409);
        }

        try {
            $session = $payments->createCheckout($booking, $request->getSchemeAndHttpHost(), $now);
        } catch (\Throwable $e) {
            $this->bookings->release($booking['id'], null);
            throw $e;
        }
        $this->bookings->setCheckout($booking['id'], $session['id'], $session['url']);

        $response = response()->json(['bookingId' => $booking['id'], 'checkoutUrl' => $session['url']], 201);

        return $cookie ? $response->withCookie($cookie) : $response;
    }

    /** GET /api/bookings/{id}?as=client|consultant: the status, asked every few seconds. */
    public function show(Request $request, ConsultantSession $consultant, string $id): JsonResponse
    {
        [$booking, $role] = $this->bookingFor($request, $consultant, $id);
        if ($booking === null) {
            return response()->json(['error' => 'no such booking'], 404);
        }
        $now = Rules::now();

        return response()->json([
            'id' => $booking['id'],
            'status' => $booking['status'],
            'start' => $booking['start'],
            'end' => $booking['end'],
            'joinFrom' => $booking['start'] - Rules::JOIN_EARLY_MS,
            'clientName' => $booking['clientName'],
            // For a client whose payment is not finished: back to Stripe Checkout.
            'checkoutUrl' => $role === 'client' && $booking['status'] === 'pending' && $booking['holdUntil'] > $now ? $booking['checkoutUrl'] : null,
            // The server's clock, so that the page can count down correctly.
            'now' => $now,
        ]);
    }

    /** POST /api/bookings/{id}/token?as=client|consultant: a token for the booking's room (see BookingTokens). */
    public function token(Request $request, ConsultantSession $consultant, BookingTokens $tokens, string $id): JsonResponse
    {
        [$booking, $role] = $this->bookingFor($request, $consultant, $id);
        if ($booking === null) {
            return response()->json(['error' => 'no such booking'], 404);
        }
        $result = $tokens->forBooking($booking, $role, Rules::now());

        return isset($result['token']) ? response()->json($result) : response()->json(['error' => $result['error']], $result['status']);
    }

    /**
     * The booking, when this request may see it as `as`: the consultant every
     * booking, a client only their own.
     *
     * @return array{0: ?array, 1: ?string}
     */
    private function bookingFor(Request $request, ConsultantSession $consultant, string $id): array
    {
        $role = $request->query('as');
        $booking = $this->bookings->booking($id);
        if ($booking !== null && $role === 'consultant' && $consultant->check($request)) {
            return [$booking, $role];
        }
        $client = $request->cookies->get(self::CLIENT_COOKIE);
        if ($booking !== null && $role === 'client' && is_string($client) && hash_equals($booking['clientId'], $client)) {
            return [$booking, $role];
        }

        return [null, null];
    }

    /** @return array{0: string, 1: ?Cookie} the client's id, and a cookie when it is new */
    private function clientId(Request $request): array
    {
        $id = $request->cookies->get(self::CLIENT_COOKIE);
        if (is_string($id) && preg_match('/^c-[0-9a-f-]{36}$/', $id)) {
            return [$id, null];
        }
        $id = 'c-'.Str::uuid();

        return [$id, Cookie::create(self::CLIENT_COOKIE, $id, expire: now()->addDays(180), secure: $request->isSecure(), httpOnly: true, sameSite: Cookie::SAMESITE_LAX)];
    }
}
