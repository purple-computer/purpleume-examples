// GET /api/show: the card on screen now, for a viewer who arrives late.
// POST /api/show {"productId"}: the host's Show now (src/lib/server/show.ts).
import { show } from '#lib/server/config.ts';
import { answer, productIdOf, sessionOf } from '#lib/server/http.ts';
import { onScreen, showNow } from '#lib/server/show.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies }) => answer(await onScreen(show(), sessionOf(cookies)));

export const POST: RequestHandler = async ({ cookies, request }) => answer(await showNow(show(), sessionOf(cookies), await productIdOf(request)));
