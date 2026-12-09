import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';

import { meetingClient } from '../lib/meeting-client.mjs';
import { meetingFromArgs, meetingFromLink } from '../lib/links.mjs';
import { fileFor, permissionAllowed, webPreferences } from '../lib/security.mjs';

const ID = 'k7mq2dxp4a-3f9c0a1b2c3d';

test('meeting links: the id from groupcall://, from what people paste, and from a command line', () => {
  assert.equal(meetingFromLink(`groupcall://m/${ID}`), ID);
  assert.equal(meetingFromLink(`groupcall://m/${ID}/`), ID);
  assert.equal(meetingFromLink(`  ${ID} `), ID);
  assert.equal(meetingFromLink(`https://example.com/m/${ID}?x=1`), ID);
  for (const bad of ['', 'groupcall://m/', 'groupcall://m/../../etc', `groupcall://m/${ID}x`, 'k7mq2dxp4a', null]) assert.equal(meetingFromLink(bad), null, String(bad));
  assert.equal(meetingFromArgs(['electron.exe', 'C:\app', `groupcall://m/${ID}`]), ID);
  assert.equal(meetingFromArgs(['app.exe', '--flag']), null);
});

test('the page may use the camera, the microphone, screen capture and the clipboard, nothing else', () => {
  for (const p of ['media', 'display-capture', 'clipboard-sanitized-write']) assert.equal(permissionAllowed(p, 'app://bundle/renderer/index.html'), true, p);
  for (const p of ['geolocation', 'notifications', 'clipboard-read']) assert.equal(permissionAllowed(p, 'app://bundle/renderer/index.html'), false, p);
  assert.equal(permissionAllowed('media', 'https://example.com/'), false);
  assert.equal(permissionAllowed('media', 'file:///C:/app/renderer/index.html'), false);
});

test('the app:// protocol serves the pages and the browser SDK, nothing else; the renderer is sandboxed', () => {
  const dir = join('/', 'opt', 'app');
  assert.equal(fileFor(dir, 'app://bundle/renderer/app.js'), join(dir, 'renderer', 'app.js'));
  assert.notEqual(fileFor(dir, 'app://bundle/node_modules/@purpleume/rtc/dist/index.js'), null);
  for (const url of ['app://bundle/main.mjs', 'app://bundle/server/.env', 'app://bundle/renderer/../main.mjs', 'app://bundle/node_modules/electron/index.js']) assert.equal(fileFor(dir, url), null, url);
  const prefs = webPreferences('/opt/app/preload.cjs');
  assert.deepEqual([prefs.contextIsolation, prefs.nodeIntegration, prefs.sandbox], [true, false, true]);
});

test('the main process keeps the ticket of a meeting and sends it for tokens', async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ path: new URL(url).pathname, init });
    if (String(url).endsWith('/join')) return Response.json({ ticket: 'ticket-of-ana' });
    if (String(url).endsWith('/token')) return Response.json({ token: 'tok' });
    return Response.json({ id: ID, link: `groupcall://m/${ID}` });
  };
  const client = meetingClient('http://127.0.0.1:3001', fake);
  assert.deepEqual(await client.create('host passcode'), { id: ID, link: `groupcall://m/${ID}` });
  assert.deepEqual(JSON.parse(calls[0].init.body), { passcode: 'host passcode' });
  await assert.rejects(client.token(ID), /enter your name first/);
  await client.join(ID, 'Ana');
  assert.equal(calls[1].path, `/api/meetings/${ID}/join`);
  assert.deepEqual(JSON.parse(calls[1].init.body), { name: 'Ana' });
  assert.equal(await client.token(ID), 'tok');
  assert.equal(calls[2].path, `/api/meetings/${ID}/token`);
  assert.equal(calls[2].init.headers.authorization, 'Bearer ticket-of-ana');
});

test('a refusal from the meeting server becomes an error with its message', async () => {
  const client = meetingClient('http://127.0.0.1:3001', async () => Response.json({ error: 'wrong passcode' }, { status: 403 }));
  await assert.rejects(client.create('nope'), /wrong passcode/);
});
