<?php

namespace App\Services;

/**
 * Today's products. In your app they come from your catalog; the price and the
 * stock are read here, on the server, never from the host's browser.
 */
class Products
{
    /** Prices are in the smallest unit of the currency (cents for USD). */
    public const ALL = [
        ['id' => 'mug', 'name' => 'Stoneware mug, indigo glaze', 'price' => 2400, 'stock' => 30],
        ['id' => 'teapot', 'name' => 'Cast-iron teapot, 0.8 l', 'price' => 6800, 'stock' => 12],
        ['id' => 'tray', 'name' => 'Walnut serving tray', 'price' => 4500, 'stock' => 8],
    ];

    /** @return array{id: string, name: string, price: int, stock: int}|null */
    public static function find(mixed $id): ?array
    {
        foreach (self::ALL as $product) {
            if ($product['id'] === $id) {
                return $product;
            }
        }

        return null;
    }
}
