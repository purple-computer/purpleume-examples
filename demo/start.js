// The start page of a demo: does the calculation (solve.js) and goes on to the
// sample. Inside the Example page it begins by itself, because the visitor has
// just pressed the button there.
(() => {
  'use strict';
  const me = document.currentScript.dataset;
  const button = document.getElementById('go');
  const status = document.getElementById('status');
  const go = () => {
    button.hidden = true;
    status.hidden = false;
    const w = new Worker('/__demo/solve.js');
    w.onmessage = (e) => location.replace(`/__demo/start?app=${encodeURIComponent(me.app)}&lang=${document.documentElement.lang}&q=${me.question}&n=${e.data.join('.')}`);
    w.onerror = () => { status.hidden = true; button.hidden = false; };
    w.postMessage({ seed: me.seed, parts: Number(me.parts), bits: Number(me.bits) });
  };
  button.addEventListener('click', go);
  if (parent !== window && me.auto === '1') go();
})();
