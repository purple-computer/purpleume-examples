// What to post for each moderation event, where, and how it looks in Slack
// and in Discord. Everything else is accepted and ignored.

const MODERATION_DOC = 'https://purpleume.com/docs/moderation/';

/** The settings, read on each event so the tests can change them. */
export function config(env = process.env) {
  return {
    url: env.ALERT_WEBHOOK_URL || '',
    // A restricted channel for sexual flags; the main channel when unset.
    sexualUrl: env.ALERT_WEBHOOK_URL_SEXUAL || env.ALERT_WEBHOOK_URL || '',
    // Your admin page for a room, with {room} where the room name goes.
    adminRoomUrl: env.ADMIN_ROOM_URL || '',
    windowSeconds: Math.max(10, Number(env.ROOM_ALERT_WINDOW_SECONDS) || 300),
    // slack, discord or text; told from the URL when unset. Mattermost and
    // other Slack-compatible tools take slack.
    format: env.ALERT_FORMAT || '',
  };
}

/** The tool behind an incoming-webhook URL: slack, discord, or plain {"text"}. */
export function toolOf(url) {
  const host = URL.canParse(url) ? new URL(url).hostname : '';
  if (host === 'hooks.slack.com') return 'slack';
  if (host === 'discord.com' || host === 'discordapp.com' || host.endsWith('.discord.com')) return 'discord';
  return 'text';
}

const ACTION_WORDS = {
  notify: 'notified only',
  blur: "blurred by viewers' apps",
  block: 'stopped by the server until the flag clears',
  disconnect: 'publisher removed from the room',
};

/** The alert for one event as a title, lines and a link, or null to ignore it. */
export function describe(event, cfg, held = 0) {
  const d = event.data ?? {};
  const when = new Date(event.created * 1000).toISOString().replace('.000Z', 'Z');
  switch (event.type) {
    case 'moderation.flagged': {
      const room = d.room?.name ?? '(unknown room)';
      const lines = [
        `Room: ${room}`,
        `Participant: ${d.participant?.identity ?? '(unknown)'}`,
        `Track: ${d.track?.source ?? 'video'}`,
        `Score: ${typeof d.score === 'number' ? d.score.toFixed(2) : '?'}`,
        `Action: ${d.action} (${ACTION_WORDS[d.action] ?? 'see the docs'})`,
        `Incident: ${d.incidentId ?? '-'} at ${when}`,
      ];
      if (held > 0) lines.push(`Also ${held} more flag(s) in this room since the last message.`);
      const link = cfg.adminRoomUrl ? cfg.adminRoomUrl.replaceAll('{room}', encodeURIComponent(room)) : '';
      return { title: `Moderation flagged ${d.category} video`, lines, link, urgent: d.action !== 'notify' };
    }
    case 'moderation.unavailable':
      return {
        title: 'Moderation is unavailable',
        lines: [
          d.failMode === 'closed'
            ? 'Fail mode closed: moderated video is held back until moderation recovers.'
            : 'Fail mode open: video keeps flowing without being checked.',
          `Rooms affected: ${d.affectedRooms ?? 'unknown'}. Region: ${event.region ?? '-'}. Since ${when}.`,
        ],
        link: MODERATION_DOC,
        urgent: true,
      };
    case 'moderation.recovered':
      return { title: 'Moderation works again', lines: [`Video is checked again since ${when}. Region: ${event.region ?? '-'}.`], link: '', urgent: false };
    case 'moderation.paused':
      return {
        title: 'Moderation is paused for the account',
        lines: [
          `Reason: ${d.reason}${d.limitMinutes ? ` (${d.usedMinutes} of ${d.limitMinutes} minutes this month)` : ''}.`,
          `Resumes: ${d.resumesAt ?? 'when the reason is resolved'}. Video follows the project's fail mode meanwhile.`,
        ],
        link: MODERATION_DOC,
        urgent: true,
      };
    case 'moderation.resumed':
      return { title: 'Moderation resumed for the account', lines: [`Video is checked again since ${when}.`], link: '', urgent: false };
    case 'webhook.test':
      return { title: 'purpleUMe webhook test', lines: ['The endpoint, its secret and this channel work.'], link: '', urgent: false };
    default:
      return null;
  }
}

// Identities and room names come from your users: keep them from turning
// into mentions or links in the channel.
const slackEscape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The request body for the tool. */
export function format(alert, tool) {
  if (tool === 'slack') {
    const text = `${alert.urgent ? ':rotating_light: ' : ''}${slackEscape(alert.title)}`;
    const body = alert.lines.map(slackEscape).join('\n') + (alert.link ? `\n<${alert.link}|Open in the admin page>` : '');
    return { text, blocks: [{ type: 'section', text: { type: 'mrkdwn', text: `*${text}*\n${body}` } }] };
  }
  if (tool === 'discord') {
    return {
      // No @everyone, roles or users, whatever an identity contains.
      allowed_mentions: { parse: [] },
      embeds: [{
        title: alert.title,
        description: alert.lines.join('\n'),
        ...(alert.link ? { url: alert.link } : {}),
        color: alert.urgent ? 0xc0392b : 0x3f3a8f,
      }],
    };
  }
  return { text: [alert.title, ...alert.lines, alert.link].filter(Boolean).join('\n') };
}

/**
 * Posts to an incoming webhook. A 429 that asks to wait at most 2 seconds is
 * waited out once; anything else that fails throws, the endpoint answers 500
 * and purpleUMe retries the delivery later.
 */
export async function post(url, body, { wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) return;
    const after = Number(res.headers.get('retry-after'));
    if (res.status === 429 && attempt === 0 && after >= 0 && after <= 2) {
      await wait(after * 1000);
      continue;
    }
    throw new Error(`${toolOf(url)} answered ${res.status}`);
  }
}

// purpleume:excerpt start
/**
 * Handles one verified event. The parts are passed in so the tests can
 * replace them; the endpoint uses the real ones.
 */
export async function handleEvent(event, { store, send = post, cfg = config() }) {
  if (!event.type.startsWith('moderation.') && event.type !== 'webhook.test') return 'ignored';
  const url = event.type === 'moderation.flagged' && event.data?.category === 'sexual' ? cfg.sexualUrl : cfg.url;
  if (!url) {
    console.warn(`${event.id}: ${event.type} not posted, ALERT_WEBHOOK_URL is not set`);
    return 'no_channel';
  }

  // One message per room per window; the flags in between are counted and
  // reported with the next message.
  let held = 0;
  const room = event.data?.room?.name;
  if (event.type === 'moderation.flagged' && room) {
    const slot = await store.roomFlag(room, cfg.windowSeconds);
    if (!slot.post) return 'held';
    held = slot.held;
  }

  const alert = describe(event, cfg, held);
  if (!alert) return 'ignored';
  try {
    await send(url, format(alert, cfg.format || toolOf(url)));
  } catch (err) {
    if (event.type === 'moderation.flagged' && room) await store.reopen(room, held);
    throw err;
  }
  console.log(`${event.id}: posted "${alert.title}"`);
  return 'posted';
}
// purpleume:excerpt end
