// Vercel serves public/ as static files and does not serve node_modules, so
// the build copies the browser SDK (one ES module) to public/rtc.js.
// server.mjs serves it from node_modules and does not need this.
import { copyFileSync } from 'node:fs';

copyFileSync(new URL('../node_modules/@purpleume/rtc/dist/index.js', import.meta.url), new URL('../public/rtc.js', import.meta.url));
console.log('copied @purpleume/rtc to public/rtc.js');
