import { onScreen } from '../lib/show';

// GET /api/show: the card on screen now, for a viewer who arrives late.
export default defineShopHandler(async (event) => answer(event, await onScreen(useShow(), sessionOf(event))));
