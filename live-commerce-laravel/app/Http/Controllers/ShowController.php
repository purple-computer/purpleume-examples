<?php

namespace App\Http\Controllers;

use App\Services\Shop;
use App\Services\Visitors;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;
use Purpleume\AccessToken;
use Purpleume\Exception\ApiException;
use Purpleume\Grants;
use Purpleume\PurpleumeClient;

class ShowController extends Controller
{
    /** Seconds a token can be used to join. The SDK asks again (getToken) when it reconnects later. */
    public const TOKEN_TTL = 600;

    public function __construct(private Visitors $visitors, private Shop $shop)
    {
    }

    /**
     * POST /api/join { name, passcode? }: signs the visitor in for the show.
     * With the host passcode they open the studio; without one they watch.
     */
    public function join(Request $request): JsonResponse
    {
        $name = $request->json('name');
        $name = is_string($name) ? mb_substr(trim((string) preg_replace('/[\p{Cc}\p{Cf}]/u', '', $name)), 0, 40) : '';
        if ($name === '') {
            return response()->json(['error' => 'enter your name'], 400);
        }
        $passcode = $request->json('passcode');
        $passcode = is_string($passcode) ? $passcode : '';
        if ($passcode !== '' && ! $this->visitors->isHostPasscode($passcode)) {
            // Wrong passcodes are counted per address: ten in ten minutes.
            $key = 'host-passcode:'.$request->ip();
            if (RateLimiter::tooManyAttempts($key, 10)) {
                return response()->json(['error' => 'too many tries, wait ten minutes'], 429);
            }
            RateLimiter::hit($key, 600);

            return response()->json(['error' => 'wrong host passcode'], 403);
        }

        $role = $passcode !== '' ? 'host' : 'viewer';
        $session = ['id' => substr((string) Str::uuid(), 0, 13), 'name' => $name, 'role' => $role];

        return response()->json(['role' => $role, 'name' => $name])->withCookie($this->visitors->cookie($session, $request));
    }

    /**
     * POST /api/token: a token for the show's room. The host goes on camera;
     * viewers watch and comment.
     */
    public function token(Request $request, AccessToken $tokens): JsonResponse
    {
        $session = $this->visitors->session($request);
        if ($session === null) {
            return response()->json(['error' => 'join first'], 401);
        }
        $host = $session['role'] === 'host';
        $identity = Visitors::identityOf($session);

        return response()->json(['token' => $tokens->mint(
            room: $this->shop->room,
            identity: $identity,
            name: $session['name'],
            ttl: self::TOKEN_TTL,
            // Written out: a token without grants allows everything. Viewers
            // may send comments (the message grant) but not appear on camera.
            grants: $host
                ? new Grants(publish: true, subscribe: true, sources: ['camera', 'microphone'], message: true)
                : new Grants(publish: false, subscribe: true, sources: [], message: true),
        ), 'role' => $session['role'], 'identity' => $identity]);
    }

    /** GET /api/show: the product on screen now, for a viewer who arrives late. */
    public function current(Request $request): JsonResponse
    {
        if ($this->visitors->session($request) === null) {
            return response()->json(['error' => 'join first'], 401);
        }

        return response()->json(['card' => $this->shop->currentCard()]);
    }

    /**
     * POST /api/show { productId }: the host's Show now. The card is made here
     * from the catalog, so the price and stock come from your data, and sent to
     * everyone in the room as a message from the server.
     */
    public function show(Request $request, PurpleumeClient $purpleume): JsonResponse
    {
        $session = $this->visitors->session($request);
        if ($session === null) {
            return response()->json(['error' => 'join first'], 401);
        }
        if ($session['role'] !== 'host') {
            return response()->json(['error' => 'only the host shows products'], 403);
        }

        // purpleume:excerpt start
        $card = $this->shop->card($request->json('productId'));
        if ($card === null) {
            return response()->json(['error' => 'no such product'], 404);
        }
        $this->shop->setCurrent($card['id']);
        try {
            // To everyone in the room (no 'to'). Messages from your server
            // arrive without `from`, which is how viewers tell them from a comment.
            $purpleume->rooms->sendMessage($this->shop->room, [
                'topic' => 'product',
                'payload' => json_encode($card),
            ]);
        } catch (ApiException $e) {
            // not_found: the room is not open yet. Viewers who join read GET /api/show.
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }

        return response()->json(['card' => $card]);
        // purpleume:excerpt end
    }

    /**
     * POST /api/buy { productId }: Buy on the card. This demo takes the order
     * at once; in your app, create the checkout here (Stripe Checkout, your
     * cart) and run the part after order() from the payment's webhook instead.
     */
    public function buy(Request $request, PurpleumeClient $purpleume): JsonResponse
    {
        $session = $this->visitors->session($request);
        if ($session === null) {
            return response()->json(['error' => 'join first'], 401);
        }
        $productId = $request->json('productId');
        // Only the product on screen can be bought from the stream.
        if (! is_string($productId) || ($this->shop->currentCard()['id'] ?? null) !== $productId) {
            return response()->json(['error' => 'this product is not on the show any more'], 409);
        }

        $result = $this->shop->order($productId, Visitors::identityOf($session));
        if ($result === 'not_found') {
            return response()->json(['error' => 'no such product'], 404);
        }
        if ($result === 'sold_out') {
            return response()->json(['error' => 'sold out'], 409);
        }

        // The new sold count and stock, on everyone's card.
        try {
            $purpleume->rooms->sendMessage($this->shop->room, ['topic' => 'product', 'payload' => json_encode($result['card'])]);
        } catch (ApiException $e) {
            if ($e->errorCode !== 'not_found') {
                throw $e;
            }
        }

        return response()->json($result);
    }
}
