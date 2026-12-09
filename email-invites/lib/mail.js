// The invitation email: plain text, HTML and an .ics attachment, sent through
// your mail provider's SMTP server.
import nodemailer from 'nodemailer';

import { mailFrom, smtpUrl } from './config.js';
import { icsFor } from './ics.js';

let transport;
function smtp() {
  return (transport ??= nodemailer.createTransport(smtpUrl()));
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** The time in the organizer's time zone, with the zone's name: "Tue, Dec 15, 2026, 10:00 AM GMT+9". */
export function formatTime(iso, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short' }).format(new Date(iso));
  } catch {
    return new Date(iso).toUTCString();
  }
}

export function renderInvite({ invite, link, message, timeZone }) {
  const when = formatTime(invite.startsAt, timeZone);
  const hello = invite.name ? `Hello ${invite.name},` : 'Hello,';
  const text = [
    hello,
    '',
    `You are invited to "${invite.title}" on ${when}.`,
    ...(message ? ['', message] : []),
    '',
    `Join with your own link (do not forward it, it is for you only):`,
    link,
    '',
    'The calendar file attached has the same link.',
  ].join('\n');
  const html = `<p>${esc(hello)}</p>
<p>You are invited to <strong>${esc(invite.title)}</strong> on ${esc(when)}.</p>
${message ? `<p>${esc(message).replace(/\n/g, '<br>')}</p>` : ''}
<p><a href="${esc(link)}" style="display:inline-block;padding:10px 18px;background:#3f3a8f;color:#fff;border-radius:6px;text-decoration:none">Join the call</a></p>
<p style="color:#666;font-size:13px">This link is for you only. The calendar file attached has the same link.</p>`;
  return { subject: `Invitation: ${invite.title}`, text, html };
}

export async function sendInvite({ invite, link, message, timeZone }) {
  const { subject, text, html } = renderInvite({ invite, link, message, timeZone });
  const ics = icsFor({ uid: `${invite.id}@email-invites`, title: invite.title, startsAt: invite.startsAt, minutes: invite.minutes, url: link, description: message || invite.title });
  await smtp().sendMail({
    from: mailFrom(),
    to: invite.name ? { name: invite.name, address: invite.email } : invite.email,
    subject,
    text,
    html,
    icalEvent: { method: 'PUBLISH', filename: 'invite.ics', content: ics },
  });
}
