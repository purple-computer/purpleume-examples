// Added to every page of a demo session by the gate. It tells the Example page
// around the frame which links the sample has made (so the second frame can
// open them), when the call is connected, and what keeps a camera or microphone
// from starting. It also fills the demo passcode in. For a sample with "auto"
// the Example page may ask it to press the buttons that begin the call: the
// visitor has agreed to the rules next to the button of that page.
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
  const stateOf = (e) => ({ NotAllowedError: 'denied', NotFoundError: 'missing', OverconstrainedError: 'missing', NotReadableError: 'busy' })[e?.name];
  const ask = media?.getUserMedia?.bind(media);
  if (ask) media.getUserMedia = async (c) => {
    const wait = setTimeout(() => say({ type: 'media', state: 'waiting' }), 3000);
    try {
      const s = await ask(c);
      say({ type: 'media', state: 'ok' });
      return s;
    } catch (e) {
      const state = stateOf(e);
      if (state) say({ type: 'media', state });
      throw e;
    } finally {
      clearTimeout(wait);
    }
  };

  // Asks for the camera and the microphone in one prompt, before the sample
  // does, and then presses its buttons one after the other. The wrapper above
  // tells the Example page when they are blocked, missing or in use; then
  // nothing is pressed, so the sample does not show its own error.
  let auto = null;
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const button = (text) => [...document.querySelectorAll('button')].find((b) => !b.disabled && b.offsetParent && b.textContent.trim() === text);
  async function begin() {
    if (!auto) return;
    const { media: kinds, press } = auto;
    auto = null; // once per page
    // Another frame of the page may be opening the same camera at this moment:
    // a missing or busy device is asked for again before the page is told.
    for (let i = 0; ; i++) {
      try {
        for (const t of (await ask(kinds)).getTracks()) t.stop();
        say({ type: 'media', state: 'ok' });
        break;
      } catch (e) {
        const state = stateOf(e);
        if (i < 3 && (state === 'missing' || state === 'busy')) {
          await pause(1000);
          continue;
        }
        if (state) return say({ type: 'media', state });
        break; // not one of those: the sample shows it
      }
    }
    for (const text of press) {
      // A page that is not ready yet ignores the press: again, until the button is gone.
      let presses = 0;
      for (let i = 0; i < 40 && presses < 10; i++) {
        const b = button(text);
        if (b) {
          b.click();
          presses++;
        } else if (presses) break;
        await pause(300);
      }
      if (!presses) return; // the visitor presses what is there
    }
  }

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
  // The Example page says when the call may begin by itself, and when the
  // visitor ends the demo: the seat is free again.
  addEventListener('message', (e) => {
    if (parent === window || e.source !== parent || !sites.includes(e.origin) || e.data?.demo !== 1) return;
    if (e.data.type === 'auto') begin();
    if (e.data.type === 'end') fetch('/__demo/end', { method: 'POST', keepalive: true }).catch(() => {});
  });
  fetch('/__demo/config.json').then((r) => r.json()).then((c) => {
    sites = c.sites || [];
    css.textContent += c.css || '';
    auto = (media && c.auto) || null;
    if (c.fill) fill = Object.fromEntries(Object.entries(c.fill).map(([k, v]) => [k, v.replace('{origin}', location.origin)]));
    say({ type: 'ready', state: me?.dataset.state || 'running', sid: c.sid, endsAt: c.endsAt, left: c.left, live: !!c.live, calls: true, auto: !!auto });
    for (const m of early.splice(0)) say(m);
    const go = () => { new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'value'] }); setTimeout(scan, 400); };
    document.readyState === 'complete' ? go() : addEventListener('load', go);
  }).catch(() => {});
})();
