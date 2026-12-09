<?php

namespace Tests\Unit;

use App\Services\Shop;
use Illuminate\Cache\ArrayStore;
use Illuminate\Cache\Repository;
use PHPUnit\Framework\TestCase;

class ShopTest extends TestCase
{
    private function shop(): Shop
    {
        return new Shop(new Repository(new ArrayStore()), 'shop-test', 'jpy');
    }

    public function test_cards_come_from_the_catalog_with_the_stock_left(): void
    {
        $shop = $this->shop();
        $this->assertSame(['id' => 'tray', 'name' => 'Walnut serving tray', 'price' => 4500, 'currency' => 'jpy', 'stock' => 8, 'sold' => 0], $shop->card('tray'));
        $this->assertNull($shop->card('nope'));
        $this->assertNull($shop->card(['tray']));
        $this->assertNull($shop->currentCard());
        $shop->setCurrent('tray');
        $this->assertSame('tray', $shop->currentCard()['id']);
    }

    public function test_orders_take_from_the_stock_until_it_is_sold_out(): void
    {
        $shop = $this->shop();
        for ($i = 1; $i <= 8; $i++) {
            $result = $shop->order('tray', "viewer-{$i}");
            $this->assertSame([8 - $i, $i], [$result['card']['stock'], $result['card']['sold']]);
            $this->assertSame("viewer-{$i}", $result['order']['buyer']);
        }
        $this->assertSame('sold_out', $shop->order('tray', 'viewer-9'));
        $this->assertSame('not_found', $shop->order('nope', 'viewer-9'));
        $this->assertSame(['stock' => 0, 'sold' => 8], array_intersect_key($shop->card('tray'), ['stock' => 0, 'sold' => 0]));
    }
}
