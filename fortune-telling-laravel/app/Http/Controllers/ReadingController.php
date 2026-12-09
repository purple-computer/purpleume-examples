<?php

namespace App\Http\Controllers;

use App\Exceptions\MissingSetting;
use App\Services\Billing;
use App\Services\Payments;
use App\Services\ReaderSession;
use App\Services\Readings;
use App\Services\ReadingTokens;
use App\Services\ReadingView;
use App\Services\Sweeper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** Starting a reading, its status, its tokens and its end. */
class ReadingController extends Controller
{
    public function __construct(private Readings $readings)
    {
    }

    /**
     * POST /api/readings {"minutes": 10|20|30, "name": "..."}: starts a
     * reading and answers with the address of a Stripe Checkout page, where
     * the client puts a hold on their card for those minutes. The reading
     * stays pending until Stripe's webhook says the hold is in place.
     */
    public function store(Request $request, Payments $payments): JsonResponse
    {
        $name = mb_substr(trim((string) $request->json('name', '')), 0, 60);
        $minutes = $request->json('minutes');
        if ($name === '') {
            return response()->json(['error' => 'Enter your name.'], 400);
        }
        if (! in_array($minutes, Billing::MINUTE_CHOICES, true)) {
            return response()->json(['error' => 'Choose '.implode(', ', Billing::MINUTE_CHOICES).' minutes.'], 400);
        }
        $price = self::pricePerMinute();
        $payments->stripe(); // a missing key is reported before anything is saved

        $now = now()->getTimestampMs();
        if ($this->readings->readerAvailableUntil() <= $now) {
            return response()->json(['error' => 'The reader is not available right now.'], 409);
        }

        $id = Readings::newId();
        $reading = [
            'id' => $id,
            'room' => Readings::roomOf($id),
            'clientId' => $request->attributes->get('client'),
            'clientName' => $name,
            'maxMinutes' => $minutes,
            'pricePerMinute' => $price,
            'currency' => Payments::currency(),
            'status' => 'pending',
            'createdAt' => $now,
            'checkoutSessionId' => null,
            'checkoutUrl' => null,
            'paymentIntentId' => null,
            'authorizedAt' => null,
            'endedAt' => null,
            'endReason' => null,
            'billedMinutes' => null,
            'amount' => null,
        ];
        $this->readings->create($reading);
        $session = $payments->createCheckout($reading, $request->getSchemeAndHttpHost(), $now);
        $this->readings->setCheckout($id, $session['id'], $session['url']);

        return response()->json(['readingId' => $id, 'checkoutUrl' => $session['url']], 201);
    }

    /**
     * GET /api/readings/{id}?as=client|reader: the status and the minutes so
     * far. The pages ask every few seconds; each request also lets the server
     * move readings on (end them, charge them).
     */
    public function show(Request $request, string $id, Sweeper $sweeper): JsonResponse
    {
        $sweeper->soon();
        $found = $this->found($request, $id);
        if ($found === null) {
            return response()->json(['error' => 'no such reading'], 404);
        }
        [$reading, $role] = $found;

        return response()->json(ReadingView::page($reading, $this->readings->presences($id), $role, now()->getTimestampMs()));
    }

    /**
     * POST /api/readings/{id}/token?as=client|reader: a token for the
     * reading's room. Only once Stripe holds the payment, and never after the
     * reading ended. The page asks again (getToken) when it reconnects.
     */
    public function token(Request $request, string $id, ReadingTokens $tokens): JsonResponse
    {
        $found = $this->found($request, $id);
        if ($found === null) {
            return response()->json(['error' => 'no such reading'], 404);
        }
        [$reading, $role] = $found;
        $decision = Billing::joinDecision($reading);
        if ($decision !== 'ok') {
            return response()->json(['error' => $decision], $decision === 'ended' ? 409 : 403);
        }

        return response()->json(['token' => $tokens->mint($reading, $role)]);
    }

    /**
     * POST /api/readings/{id}/end?as=client|reader: either side ends the
     * reading. The server closes the room, and charges the minutes shortly
     * after, once the last webhooks are in. Before anyone joined, this
     * cancels the reading and releases the hold on the card.
     */
    public function end(Request $request, string $id, Sweeper $sweeper): JsonResponse
    {
        $found = $this->found($request, $id);
        if ($found === null) {
            return response()->json(['error' => 'no such reading'], 404);
        }
        [$reading, $role] = $found;
        $ended = $sweeper->end($reading, $role === 'reader' ? 'ended_by_reader' : 'ended_by_client', now()->getTimestampMs());
        $sweeper->soon();

        return response()->json(['ended' => $ended]);
    }

    /**
     * The reading and the role, when the request may see it in that role:
     * the reader sees every reading, a client only their own.
     *
     * @return array{array, string}|null
     */
    private function found(Request $request, string $id): ?array
    {
        $role = $request->query('as');
        if (! Readings::isId($id)) {
            return null;
        }
        if ($role === 'reader') {
            if (! ReaderSession::isReader($request)) {
                return null;
            }
        } elseif ($role !== 'client') {
            return null;
        }
        $reading = $this->readings->get($id);
        if ($reading === null) {
            return null;
        }
        if ($role === 'client' && $reading['clientId'] !== $request->attributes->get('client')) {
            return null;
        }

        return [$reading, $role];
    }

    /** The price of a minute, in the smallest unit of the currency. */
    public static function pricePerMinute(): int
    {
        $price = Billing::parsePrice(config('services.reading.price_per_minute'));
        if (is_string($price)) {
            throw new MissingSetting($price);
        }

        return $price;
    }
}
