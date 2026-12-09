// POST /api/invites: the organizer invites up to 20 addresses to one room.
// GET /api/invites?room=...: the invites of a room, and who is in it now.
// Organizer only (lib/host.js).
import { randomUUID } from 'node:crypto';

import { isValidRoom } from '@purpleume/server';

import { appUrl, purpleume } from '../lib/config.js';
import { hostOnly } from '../lib/host.js';
import { json, readJson } from '../lib/http.js';
import { identityFor, signInvite } from '../lib/links.js';
import { sendInvite } from '../lib/mail.js';
import { invitesOfRoom, saveInvite } from '../lib/store.js';

export const MAX_ADDRESSES = 20;
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;
const LINK_VALID_AFTER_START = 24 * 3600; // seconds a link still works after the start time

/** "Ana <ana@example.com>" or "ana@example.com" -> { name, email }, or null. */
export function parseAddress(line) {
  const m = /^\s*(?:"?([^"<]*?)"?\s*<([^>]+)>|([^\s<>]+))\s*$/.exec(line);
  const email = (m?.[2] ?? m?.[3] ?? '').trim().toLowerCase();
  const name = (m?.[1] ?? '').trim().slice(0, 40);
  return EMAIL_RE.test(email) && email.length <= 254 ? { name, email } : null;
}

/** The checked input, or an error message. */
export function parse(body, now = Date.now()) {
  const room = typeof body?.room === 'string' ? body.room.trim() : '';
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 1000) : '';
  const startsAt = Date.parse(body?.startsAt);
  const minutes = Number(body?.minutes ?? 30);
  const timeZone = typeof body?.timeZone === 'string' ? body.timeZone : 'UTC';
  const lines = typeof body?.addresses === 'string' ? body.addresses.split(/[\n,;]+/).filter((l) => l.trim()) : [];
  if (!isValidRoom(room)) return { error: 'room: letters, digits, _ . : -' };
  if (!title || title.length > 100) return { error: 'title: 1 to 100 characters' };
  if (!Number.isFinite(startsAt) || startsAt < now - 3600_000) return { error: 'startsAt: a time that has not passed' };
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 600) return { error: 'minutes: 5 to 600' };
  if (lines.length === 0 || lines.length > MAX_ADDRESSES) return { error: `addresses: 1 to ${MAX_ADDRESSES}` };
  const addresses = lines.map(parseAddress);
  const bad = lines.find((_, i) => !addresses[i]);
  if (bad) return { error: `not an address: ${bad.trim().slice(0, 80)}` };
  return { room, title, message, startsAt: new Date(startsAt).toISOString(), minutes, timeZone, addresses };
}

export async function POST(request) {
  return hostOnly(request, async () => {
    const input = parse(await readJson(request));
    if (input.error) return json({ error: input.error }, 400);
    const base = appUrl();
    const exp = Math.floor(Date.parse(input.startsAt) / 1000) + input.minutes * 60 + LINK_VALID_AFTER_START;

    const results = [];
    for (const { name, email } of input.addresses) {
      const invite = {
        id: randomUUID(),
        room: input.room,
        title: input.title,
        startsAt: input.startsAt,
        minutes: input.minutes,
        email,
        name,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(exp * 1000).toISOString(),
      };
      // In the fragment (#), the value stays out of server logs and Referer headers.
      const link = `${base}/join.html#i=${signInvite({ id: invite.id, room: invite.room, exp })}`;
      try {
        await sendInvite({ invite, link, message: input.message, timeZone: input.timeZone });
        invite.mail = 'sent';
      } catch (err) {
        console.error(`Mail to invite ${invite.id} failed: ${err.message}`);
        invite.mail = 'failed';
      }
      await saveInvite(invite);
      results.push({ id: invite.id, email, mail: invite.mail });
    }
    return json({ room: input.room, invites: results }, 201);
  });
}

export async function GET(request) {
  return hostOnly(request, async () => {
    const room = new URL(request.url).searchParams.get('room') ?? '';
    if (!isValidRoom(room)) return json({ error: 'room: letters, digits, _ . : -' }, 400);
    const invites = await invitesOfRoom(room);
    // Who is in the room right now. A room that is not open answers not_found.
    const present = new Set();
    try {
      for await (const p of purpleume().participants.listAll(room)) present.add(p.identity);
    } catch (err) {
      if (err?.code !== 'not_found') throw err;
    }
    return json({
      room,
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        name: i.name,
        mail: i.mail,
        revoked: Boolean(i.revokedAt),
        attendedAt: i.attendedAt ?? null,
        inRoom: present.has(identityFor(i.id)),
      })),
    });
  });
}
