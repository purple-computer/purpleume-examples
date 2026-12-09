// The request handler of the webhook endpoint, without the server around it,
// so that test/receiver.test.mjs can run it too.
import { BodyTooLargeError, readRawBody, verifyWebhookRequest, WebhookSignatureError } from '@purpleume/server';

export function createReceiver({ secret, seenEvents, handleEvent, path = '/webhook' }) {
  return async (req, res) => {
    const reply = (status, text = '') => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(text);
    };
    if (new URL(req.url, 'http://localhost').pathname !== path) return reply(404, 'not found');
    if (req.method !== 'POST') return reply(405, 'method not allowed');

    // purpleume:excerpt start
    let event;
    try {
      // The signature covers the exact bytes that were sent, so read them
      // before anything parses the body as JSON.
      const rawBody = await readRawBody(req);
      // Checks the HMAC and that the timestamp is at most 5 minutes off,
      // then parses the body.
      event = verifyWebhookRequest(rawBody, req.headers, secret);
    } catch (err) {
      if (err instanceof BodyTooLargeError) return reply(413, 'too large');
      if (err instanceof WebhookSignatureError) {
        console.warn(`Rejected a delivery: ${err.reason}`);
        return reply(400, 'invalid signature');
      }
      throw err;
    }

    try {
      const handled = await seenEvents.handleOnce(event, (e) => handleEvent(e, 'webhook'));
      if (!handled) console.log(`[webhook] ${event.id} already handled, skipped`);
      // Any 2xx ends the retries, also for a duplicate.
      reply(204);
    } catch (err) {
      // Anything but 2xx is retried later, with the same event id.
      console.error(`Could not handle ${event.id}:`, err);
      reply(500, 'try again later');
    }
    // purpleume:excerpt end
  };
}
