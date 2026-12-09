import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';

import { formatStats } from '../renderer/stats.js';
import { fileFor, isAppUrl, permissionAllowed, sourcesForPicker, webPreferences } from '../lib/security.mjs';
import { fetchToken } from '../lib/token-client.mjs';

const appDir = join('/', 'opt', 'app');

test('media and screen capture only, and only for the app\'s own pages', () => {
  assert.equal(permissionAllowed('media', 'app://bundle/renderer/index.html'), true);
  assert.equal(permissionAllowed('display-capture', 'app://bundle'), true);
  assert.equal(permissionAllowed('geolocation', 'app://bundle/renderer/index.html'), false);
  assert.equal(permissionAllowed('notifications', 'app://bundle/'), false);
  assert.equal(permissionAllowed('media', 'https://example.com/'), false);
  assert.equal(permissionAllowed('media', 'app://other/renderer/index.html'), false);
  assert.equal(permissionAllowed('media', 'file:///C:/app/renderer/index.html'), false);
  assert.equal(permissionAllowed('media', 'not a url'), false);
  assert.equal(isAppUrl('app://bundle/renderer/index.html'), true);
});

test('the app:// protocol serves the pages and the browser SDK, nothing else', () => {
  assert.equal(fileFor(appDir, 'app://bundle/renderer/index.html'), join(appDir, 'renderer', 'index.html'));
  assert.equal(fileFor(appDir, 'app://bundle/node_modules/@purpleume/rtc/dist/index.js'), join(appDir, 'node_modules', '@purpleume', 'rtc', 'dist', 'index.js'));
  for (const url of [
    'app://bundle/main.mjs',
    'app://bundle/server/.env',
    'app://bundle/renderer/../main.mjs',
    'app://bundle/renderer/%2e%2e/main.mjs',
    'app://bundle/node_modules/electron/index.js',
    'app://bundle/',
    'app://other/renderer/index.html',
    'https://bundle/renderer/index.html',
  ]) {
    assert.equal(fileFor(appDir, url), null, url);
  }
});

test('the renderer is isolated, sandboxed and without Node.js', () => {
  const prefs = webPreferences('/opt/app/preload.cjs');
  assert.equal(prefs.contextIsolation, true);
  assert.equal(prefs.nodeIntegration, false);
  assert.equal(prefs.sandbox, true);
  assert.equal(prefs.preload, '/opt/app/preload.cjs');
});

test('the picker gets an id, a name, a kind and a thumbnail for each source', () => {
  const thumb = { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AAAA' };
  const empty = { isEmpty: () => true, toDataURL: () => 'data:image/png;base64,' };
  assert.deepEqual(sourcesForPicker([{ id: 'screen:0:0', name: 'Screen 1', thumbnail: thumb }, { id: 'window:42:0', name: 'Notes', thumbnail: empty }]), [
    { id: 'screen:0:0', name: 'Screen 1', kind: 'screen', thumbnail: 'data:image/png;base64,AAAA' },
    { id: 'window:42:0', name: 'Notes', kind: 'window', thumbnail: '' },
  ]);
});

test('the main process asks the token server with the passcode and keeps the identity', async () => {
  const calls = [];
  const fake = async (url, init) => {
    calls.push({ url: String(url), init });
    return Response.json({ token: 'tok', identity: 'desk-0123456789abcdef' });
  };
  const answer = await fetchToken('http://127.0.0.1:3001', 'passcode-of-the-team', { room: 'team', name: 'Ada' }, undefined, fake);
  assert.deepEqual(answer, { token: 'tok', identity: 'desk-0123456789abcdef' });
  assert.equal(calls[0].url, 'http://127.0.0.1:3001/api/token');
  assert.equal(calls[0].init.headers.authorization, 'Bearer passcode-of-the-team');
  assert.deepEqual(JSON.parse(calls[0].init.body), { room: 'team', name: 'Ada' });
  await fetchToken('http://127.0.0.1:3001', 'passcode-of-the-team', { room: 'team', name: 'Ada' }, 'desk-0123456789abcdef', fake);
  assert.equal(JSON.parse(calls[1].init.body).identity, 'desk-0123456789abcdef');
});

test('a refusal from the token server becomes an error with its message', async () => {
  const refuse = async () => Response.json({ error: 'wrong passcode' }, { status: 401 });
  await assert.rejects(fetchToken('http://127.0.0.1:3001', 'nope', { room: 'team', name: 'Ada' }, undefined, refuse), /wrong passcode/);
  const empty = async () => Response.json({});
  await assert.rejects(fetchToken('http://127.0.0.1:3001', 'x', { room: 'team', name: 'Ada' }, undefined, empty), /no token/);
});

test('the diagnostics panel', () => {
  const text = formatStats({ rttMs: 23.4, packetLoss: 0.012, bitrateUp: 812_000, bitrateDown: 1_530_000, connectionType: 'udp', timestamp: 0 }, { region: 'global', via: 'edge' });
  assert.match(text, /Region: global \(via edge\)/);
  assert.match(text, /Round trip: 23 ms/);
  assert.match(text, /Packet loss: 1\.2 %/);
  assert.match(text, /Sending: 812 kbit\/s/);
  assert.match(text, /Receiving: 1530 kbit\/s/);
  assert.match(formatStats({ rttMs: null, packetLoss: null, bitrateUp: 0, bitrateDown: 0, connectionType: null, timestamp: 0 }), /Round trip: n\/a/);
});
