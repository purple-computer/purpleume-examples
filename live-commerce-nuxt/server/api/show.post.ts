import { showNow } from '../lib/show';

// POST /api/show {"productId"}: the host's Show now (server/lib/show.ts).
export default defineShopHandler(async (event) => answer(event, await showNow(useShow(), sessionOf(event), await productIdOf(event))));
