// A small SMTP server that takes every message and keeps it, for the tests.
// No TLS, no AUTH: nodemailer sends in the clear to it when neither is offered.
import { createServer } from 'node:net';

export async function fakeSmtp({ refuse = [] } = {}) {
  const messages = [];
  const server = createServer((socket) => {
    let buffer = '';
    let mail = null;
    let data = false;
    const say = (line) => socket.write(`${line}\r\n`);
    say('220 fake ESMTP');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let i;
      while ((i = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (data) {
          if (line === '.') {
            data = false;
            messages.push(mail);
            say('250 queued');
          } else mail.data += (line.startsWith('..') ? line.slice(1) : line) + '\r\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') say('250 fake');
        else if (cmd === 'MAIL') { mail = { from: /<(.*)>/.exec(line)?.[1], to: [], data: '' }; say('250 ok'); }
        else if (cmd === 'RCPT') {
          const to = /<(.*)>/.exec(line)?.[1];
          if (refuse.includes(to)) say('550 no such user');
          else { mail.to.push(to); say('250 ok'); }
        } else if (cmd === 'DATA') { data = true; say('354 go on'); }
        else if (cmd === 'RSET') { mail = null; say('250 ok'); }
        else if (cmd === 'QUIT') { say('221 bye'); socket.end(); }
        else say('250 ok');
      }
    });
    socket.on('error', () => {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `smtp://127.0.0.1:${server.address().port}`, messages, close: () => server.close() };
}

/** The decoded text part of a raw message (quoted-printable or plain). */
export function textOf(raw) {
  const unfolded = raw.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  return Buffer.from(unfolded, 'latin1').toString('utf8');
}
