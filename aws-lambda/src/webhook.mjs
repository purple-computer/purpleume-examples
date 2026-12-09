// POST /webhooks/purpleume: purpleUMe webhook deliveries, as a second Lambda
// function on the same HTTP API, with no authorizer (purpleUMe signs the
// body instead).
//
// The signature covers the exact bytes purpleUMe sent. API Gateway hands the
// body over as a string, or base64 when it treats it as binary; this function
// turns it back into the original bytes once, verifies them, and only then
// parses the JSON. Each event is written to DynamoDB with its id as the key,
// so a retried or resent delivery is stored once.
import { ConditionalCheckFailedException, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';
import { WebhookSignatureError, verifyWebhookRequest } from '@purpleume/server';

import { loadSecret } from './secrets.mjs';

// Events are kept 30 days in the table (its TimeToLive attribute).
export const KEEP_SECONDS = 30 * 24 * 3600;

/** The body exactly as purpleUMe sent it. */
export function rawBody(event) {
  return Buffer.from(event.body ?? '', event.isBase64Encoded ? 'base64' : 'utf8');
}

/** The DynamoDB item of an event: the id is the key, the rest is for queries and your work. */
export function itemOf(evt, raw, now = Math.floor(Date.now() / 1000)) {
  const d = evt.data ?? {};
  const item = {
    id: { S: evt.id },
    type: { S: evt.type },
    created: { N: String(evt.created ?? now) },
    body: { S: raw.toString('utf8') },
    expiresAt: { N: String(now + KEEP_SECONDS) },
  };
  if (d.room?.name) item.room = { S: d.room.name };
  if (d.participant?.identity) item.identity = { S: d.participant.identity };
  return item;
}

function dynamoPut(table) {
  const db = new DynamoDBClient({});
  /** true when stored, false when an item with this id was already there. */
  return async (item) => {
    try {
      await db.send(new PutItemCommand({ TableName: table, Item: item, ConditionExpression: 'attribute_not_exists(id)' }));
      return true;
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) return false;
      throw err;
    }
  };
}

export function makeHandler({
  webhookSecret = () => loadSecret('PURPLEUME_WEBHOOK_SECRET_ARN', 'PURPLEUME_WEBHOOK_SECRET'),
  put = dynamoPut(process.env.EVENTS_TABLE),
} = {}) {
  return async function handler(event) {
    let secret;
    try {
      secret = await webhookSecret();
    } catch (err) {
      // 5xx: purpleUMe retries for about 24 hours, so nothing is lost while you fix it.
      console.error(`purpleUMe webhook secret: ${err.message}`);
      return reply(500, { error: 'not configured' });
    }

    const raw = rawBody(event);
    let evt;
    try {
      // Lambda gives the headers in lowercase; the SDK looks them up either way.
      evt = verifyWebhookRequest(raw, event.headers ?? {}, secret);
    } catch (err) {
      if (err instanceof WebhookSignatureError) {
        console.warn(`rejected a delivery: ${err.message}`);
        return reply(400, { error: 'invalid signature' });
      }
      throw err;
    }

    // Deliveries can repeat: the conditional write keeps the first one only.
    // Both answers are 2xx, so purpleUMe stops retrying.
    const stored = await put(itemOf(evt, raw));
    console.log(`${stored ? 'stored' : 'duplicate'} ${evt.id} ${evt.type}`);
    if (!stored) return reply(200, { duplicate: true });

    switch (evt.type) {
      case 'participant.joined':
      case 'participant.left':
        // Short work only: purpleUMe waits 10 seconds for the answer. For
        // longer work, read the table's stream (DynamoDB Streams) in a third function.
        console.log(`${evt.type} ${evt.data?.room?.name} ${evt.data?.participant?.identity}`);
        break;
      default:
        // New event types can appear at any time: they are stored and accepted.
        break;
    }
    return reply(202, { ok: true });
  };
}

function reply(statusCode, body) {
  return { statusCode, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

export const handler = makeHandler();
