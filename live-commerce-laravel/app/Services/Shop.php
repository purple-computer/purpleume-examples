<?php

namespace App\Services;

use Illuminate\Contracts\Cache\Repository;
use Illuminate\Support\Str;

/**
 * The show's state in Laravel's cache: the card on screen, the sold counts and
 * the orders. Redis shares it between every server process.
 */
class Shop
{
    public function __construct(
        private Repository $cache,
        public readonly string $room,
        private string $currency,
    ) {
    }

    /**
     * The card viewers see under the video (topic "product"), with the stock
     * left and the sold count from the cache. Null for an unknown product.
     *
     * @return array{id: string, name: string, price: int, currency: string, stock: int, sold: int}|null
     */
    public function card(mixed $id): ?array
    {
        $product = Products::find($id);
        if ($product === null) {
            return null;
        }
        $sold = (int) $this->cache->get("lc:sold:{$product['id']}", 0);

        return [
            'id' => $product['id'],
            'name' => $product['name'],
            'price' => $product['price'],
            'currency' => $this->currency,
            'stock' => max(0, $product['stock'] - $sold),
            'sold' => $sold,
        ];
    }

    public function currentCard(): ?array
    {
        $id = $this->cache->get("lc:current:{$this->room}");

        return $id === null ? null : $this->card($id);
    }

    public function setCurrent(string $id): void
    {
        $this->cache->forever("lc:current:{$this->room}", $id);
    }

    /**
     * Takes one of the product's stock for the buyer: the order and the new
     * card, or 'sold_out' / 'not_found'. The lock keeps two buyers of the last
     * item from both getting it.
     *
     * @return array{order: array<string, mixed>, card: array<string, mixed>}|string
     */
    public function order(string $productId, string $buyer): array|string
    {
        return $this->cache->lock("lc:stock:{$productId}", 5)->block(5, function () use ($productId, $buyer) {
            $card = $this->card($productId);
            if ($card === null) {
                return 'not_found';
            }
            if ($card['stock'] <= 0) {
                return 'sold_out';
            }
            $this->cache->forever("lc:sold:{$productId}", $card['sold'] + 1);
            $order = [
                'id' => 'ord_'.Str::uuid(),
                'productId' => $productId,
                'buyer' => $buyer,
                'amount' => $card['price'],
                'currency' => $card['currency'],
                'at' => now()->getTimestampMs(),
            ];
            // The last 1000 orders. A real shop keeps them in its database.
            $orders = $this->cache->get('lc:orders', []);
            $this->cache->forever('lc:orders', [...array_slice($orders, -999), $order]);

            return ['order' => $order, 'card' => [...$card, 'stock' => $card['stock'] - 1, 'sold' => $card['sold'] + 1]];
        });
    }
}
