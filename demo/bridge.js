// Added to every page of a demo session by the gate. It tells the Example page
// around the frame which links the sample has made (so the second frame can
// open them) and fills the demo passcode in.
(() => {
  'use strict';
  const me = document.currentScript;
  let sites = [];
  const say = (m) => { if (parent !== window) for (const s of sites) parent.postMessage({ demo: 1, ...m }, s); };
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
    if (c.fill) fill = Object.fromEntries(Object.entries(c.fill).map(([k, v]) => [k, v.replace('{origin}', location.origin)]));
    say({ type: 'ready', state: me?.dataset.state || 'running', sid: c.sid, endsAt: c.endsAt });
    const go = () => { new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'value'] }); setTimeout(scan, 400); };
    document.readyState === 'complete' ? go() : addEventListener('load', go);
  }).catch(() => {});
})();
