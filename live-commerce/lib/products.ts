// Today's products. In your app they come from your catalog; the price and the
// stock are read here, on the server, never from the host's browser.

export interface Product {
  id: string;
  name: string;
  /** In the smallest unit of the currency (cents). */
  price: number;
  stock: number;
}

export const PRODUCTS: Product[] = [
  { id: 'mug', name: 'Stoneware mug, indigo glaze', price: 2400, stock: 30 },
  { id: 'teapot', name: 'Cast-iron teapot, 0.8 l', price: 6800, stock: 12 },
  { id: 'tray', name: 'Walnut serving tray', price: 4500, stock: 8 },
];

export function product(id: string): Product | undefined {
  return PRODUCTS.find((p) => p.id === id);
}

/** What viewers see on the card under the video (topic "product"). */
export interface Card {
  id: string;
  name: string;
  price: number;
  currency: string;
  stock: number;
  sold: number;
}

export function currency(): string {
  return (process.env.CURRENCY || 'usd').toLowerCase();
}
