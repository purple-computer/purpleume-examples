import { buy } from '../lib/show';

// POST /api/buy {"productId"}: Place order on the checkout sheet
// (server/lib/show.ts). In your app, create the checkout here instead.
export default defineShopHandler(async (event) => answer(event, await buy(useShow(), sessionOf(event), await productIdOf(event))));
