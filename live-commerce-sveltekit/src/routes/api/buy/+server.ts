// POST /api/buy {"productId"}: Place order on the checkout sheet
// (src/lib/server/show.ts). In your app, create the checkout here instead.
import { show } from '#lib/server/config.ts';
import { answer, productIdOf, sessionOf } from '#lib/server/http.ts';
import { buy } from '#lib/server/show.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ cookies, request }) => answer(await buy(show(), sessionOf(cookies), await productIdOf(request)));
