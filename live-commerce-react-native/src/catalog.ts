// The products the host can put on screen: the ids and names of the server's
// catalog (../live-commerce/lib/products.ts). Keep them in step with it. The
// price and the stock are never taken from here: the server builds each card
// from its own catalog, so the host's phone never sends a price.
export const PRODUCTS: readonly { id: string; name: string }[] = [
  { id: 'mug', name: 'Stoneware mug, indigo glaze' },
  { id: 'teapot', name: 'Cast-iron teapot, 0.8 l' },
  { id: 'tray', name: 'Walnut serving tray' },
];
