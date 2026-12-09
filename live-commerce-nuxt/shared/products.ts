// Today's products, read by the server routes and by the host's page. In your
// app they come from your catalog; the price and the stock that count are read
// on the server, never taken from the host's browser.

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

/** What viewers see on the card over the video (topic "product"). */
export interface Card {
  id: string;
  name: string;
  price: number;
  currency: string;
  stock: number;
  sold: number;
}

/** Prices are in the currency's smallest unit: cents for USD, yen for JPY. */
export function formatPrice(c: Pick<Card, 'price' | 'currency'>, locale?: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: c.currency.toUpperCase() });
  return format.format(c.price / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
