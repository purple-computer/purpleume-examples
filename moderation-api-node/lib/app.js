// The routes. buildApp takes the purpleUMe client and the passcode as
// arguments, so that the tests can pass their own.

import Fastify from 'fastify';
import { ApiError, ConnectionError } from '@purpleume/server';

import { authorized, incidentQuery, isValidIdentity, isValidRoom, regionParam, settingsPatch } from './rules.js';

/** A missing setting. Answered with a 500 that says what to do. */
export class ConfigError extends Error {}

/**
 * @param {object} options
 * @param {() => import('@purpleume/server').PurpleumeClient} options.client
 *   returns the REST client, or throws ConfigError when PURPLEUME_API_SECRET is missing
 * @param {string | undefined} options.passcode ADMIN_PASSCODE
 * @param {boolean | object} [options.logger] Fastify's logger
 */
export function buildApp({ client, passcode, logger = false }) {
  const app = Fastify({ logger, bodyLimit: 16 * 1024 });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ConfigError) {
      request.log.error(err.message);
      return reply.code(500).send({ error: err.message });
    }
    if (err instanceof ApiError) {
      // purpleUMe refused: pass on its code (not_found, forbidden,
      // payment_method_required, ...). Its 5xx becomes 502.
      return reply.code(err.status >= 500 ? 502 : err.status).send({ error: err.code, message: err.message, requestId: err.requestId });
    }
    if (err instanceof ConnectionError) return reply.code(502).send({ error: err.code, message: 'purpleUMe could not be reached.' });
    // Fastify's own errors: a body that is not JSON, too large, and so on.
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.message });
    request.log.error(err);
    return reply.code(500).send({ error: 'internal' });
  });

  // For the platform's health check. Answers without the passcode and
  // without calling purpleUMe.
  app.get('/healthz', async () => ({ ok: true }));

  // Everything else is for staff with the passcode.
  app.register(async (admin) => {
    admin.addHook('onRequest', async (request, reply) => {
      if (!passcode || passcode.length < 12) throw new ConfigError('Set ADMIN_PASSCODE to at least 12 characters (see .env.example).');
      if (!authorized(request.headers.authorization, passcode)) {
        return reply.header('www-authenticate', 'Bearer').code(401).send({ error: 'unauthorized' });
      }
    });

    // purpleume:excerpt start
    // The project's moderation settings, as GET /v1/moderation/settings returns them.
    admin.get('/moderation/settings', async () => client().moderation.getSettings());

    // Changes the fields that are sent and answers with the settings as they
    // are now. They apply to rooms in progress too.
    admin.patch('/moderation/settings', async (request, reply) => {
      const patch = settingsPatch(request.body);
      if (typeof patch === 'string') return reply.code(400).send({ error: patch });
      const settings = await client().moderation.updateSettings(patch);
      audit(request, 'update_settings', { patch });
      return settings;
    });

    // One page of incidents, newest first: { data, nextCursor }. Pass
    // nextCursor back as ?cursor= for the next page.
    admin.get('/moderation/incidents', async (request, reply) => {
      const q = incidentQuery(request.query);
      if (typeof q === 'string') return reply.code(400).send({ error: q });
      return client().moderation.listIncidents(q);
    });

    // Takes a participant out of the room. With ?ban=true the identity also
    // cannot join this room again until the tokens it holds expire.
    admin.delete('/rooms/:room/participants/:identity', async (request, reply) => {
      const { room, identity } = request.params;
      const region = regionParam(request.query.region);
      if (!isValidRoom(room) || !isValidIdentity(identity)) return reply.code(404).send({ error: 'not_found' });
      if (region === null) return reply.code(400).send({ error: 'region: that is not a region.' });
      const ban = request.query.ban === 'true' || request.query.ban === '1';
      await client().participants.remove(room, identity, { ban, region });
      audit(request, ban ? 'ban' : 'remove', { room, identity, region: region ?? null });
      return reply.code(204).send();
    });
    // purpleume:excerpt end
  });

  return app;
}

/**
 * Writes what a caller changed to the log, as one JSON line. Keep this in a
 * database in your service, with who did it and why (see the README).
 */
function audit(request, action, details) {
  console.log(JSON.stringify({ event: 'admin_action', action, ...details, ip: request.ip, at: new Date().toISOString() }));
}
