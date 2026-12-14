// Added to every page of a demo session by the gate. It tells the Example page
// around the frame which links the sample has made (so the second frame can
// open them), when the call is connected, and what keeps a camera or microphone
// from starting. It also fills the demo passcode in.
(() => {
  'use strict';
  const me = document.currentScript;
  let sites = [];
  const early = [];
  const say = (m) => {
    if (parent === window) return;
    if (!sites.length) return void early.push(m);
    for (const s of sites) parent.postMessage({ demo: 1, ...m }, s);
  };

  // The minutes of the demo count from the first connection of a call.
  let live = false;
  const connected = () => {
    if (live) return;
    live = true;
    fetch('/__demo/live', { method: 'POST' }).then((r) => r.json()).then((j) => say({ type: 'live', endsAt: j.endsAt, left: j.left })).catch(() => { live = false; });
  };
  const Peer = window.RTCPeerConnection;
  if (Peer) window.RTCPeerConnection = class RTCPeerConnection extends Peer {
    constructor(...a) {
      super(...a);
      this.addEventListener('connectionstatechange', () => { if (this.connectionState === 'connected') connected(); });
    }
  };

  // Only the kind of failure is told, never anything of the picture or sound.
  const media = navigator.mediaDevices;
  const ask = media?.getUserMedia?.bind(media);
  if (ask) media.getUserMedia = async (c) => {
    const wait = setTimeout(() => say({ type: 'media', state: 'waiting' }), 3000);
    try {
      const s = await ask(c);
      say({ type: 'media', state: 'ok' });
      return s;
    } catch (e) {
      const state = { NotAllowedError: 'denied', NotFoundError: 'missing', OverconstrainedError: 'missing', NotReadableError: 'busy' }[e?.name];
      if (state) say({ type: 'media', state });
      throw e;
    } finally {
      clearTimeout(wait);
    }
  };

  // The frame is lower than the window the samples are made for. A rule of the
  // sample itself wins over this one.
  const css = document.createElement('style');
  if (parent !== window) {
    css.textContent = ':where(video:not(:fullscreen)){max-height:40vh}';
    (document.head || document.documentElement).append(css);
  }

  const sent = new Set();
  const own = location.hostname.replace(/-b(?=\.)/, '');
  const link = (v) => {
    let u;
    try { u = new URL(v, location.href); } catch { return; }
    if (u.hostname.replace(/-b(?=\.)/, '') !== own || !/^https?:$/.test(u.protocol)) return;
    const p = u.pathname + u.search + u.hash;
    if (sent.has(p) || sent.size > 200) return;
    sent.add(p);
    say({ type: 'link', path: p });
  };
  let fill = null;
  const filled = new WeakSet();
  function scan() {
    link(location.href);
    for (const a of document.querySelectorAll('a[href]')) link(a.href);
    for (const i of document.querySelectorAll('input[readonly],input[type=url],textarea[readonly]')) if (/^https?:/.test(i.value)) link(i.value);
    const t = document.body ? document.body.innerText.match(/https?:\/\/[^\s"'<>]+/g) : null;
    for (const v of t || []) link(v);
    if (fill) for (const [sel, v] of Object.entries(fill)) for (const i of document.querySelectorAll(sel)) {
      if (filled.has(i) || i.value) continue;
      filled.add(i);
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, v);
      i.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  let timer = 0;
  const soon = () => { if (!timer) timer = setTimeout(() => { timer = 0; scan(); }, 300); };
  // The Example page says when the visitor ends the demo: the seat is free again.
  addEventListener('message', (e) => {
    if (e.source === parent && sites.includes(e.origin) && e.data?.demo === 1 && e.data.type === 'end') fetch('/__demo/end', { method: 'POST', keepalive: true }).catch(() => {});
  });
  fetch('/__demo/config.json').then((r) => r.json()).then((c) => {
    sites = c.sites || [];
    css.textContent += c.css || '';
    if (c.fill) fill = Object.fromEntries(Object.entries(c.fill).map(([k, v]) => [k, v.replace('{origin}', location.origin)]));
    say({ type: 'ready', state: me?.dataset.state || 'running', sid: c.sid, endsAt: c.endsAt, left: c.left, live: !!c.live, calls: true });
    for (const m of early.splice(0)) say(m);
    const go = () => { new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'value'] }); setTimeout(scan, 400); };
    document.readyState === 'complete' ? go() : addEventListener('load', go);
  }).catch(() => {});
})();
