// A worker of the start page: the small calculation a browser does before a
// demo starts. One person does not notice it; thousands of automatic starts
// cost whoever sends them. Work.check() in lib.mjs checks the answer.
//
// For every part i, find n so that SHA-256(seed, i, n) begins with "bits" zero
// bits. The message is one block: 32 bytes of seed and two 32-bit numbers.
const K = new Uint32Array(64);
const H = new Uint32Array(8);
for (let n = 2, c = 0; c < 64; n++) {
  let prime = true;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) { prime = false; break; }
  if (!prime) continue;
  const frac = (x) => ((x - Math.floor(x)) * 4294967296) >>> 0;
  if (c < 8) H[c] = frac(Math.sqrt(n));
  K[c++] = frac(Math.cbrt(n));
}

const w = new Int32Array(64);
/** The first 32 bits of SHA-256 over the ten words in w[0..9]. */
function first() {
  w[10] = 0x80000000;
  w[11] = w[12] = w[13] = w[14] = 0;
  w[15] = 320;
  for (let t = 16; t < 64; t++) {
    const x = w[t - 15];
    const y = w[t - 2];
    w[t] = (w[t - 16] + w[t - 7] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
  }
  let a = H[0] | 0, b = H[1] | 0, c = H[2] | 0, d = H[3] | 0, e = H[4] | 0, f = H[5] | 0, g = H[6] | 0, h = H[7] | 0;
  for (let t = 0; t < 64; t++) {
    const p = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[t] + w[t]) | 0;
    const q = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    h = g; g = f; f = e; e = (d + p) | 0; d = c; c = b; b = a; a = (p + q) | 0;
  }
  return (a + H[0]) >>> 0;
}

/** seed: 64 hex digits. Returns one number per part. */
function solve(seed, parts, bits) {
  const s = Array.from({ length: 8 }, (_, i) => parseInt(seed.slice(i * 8, i * 8 + 8), 16));
  const limit = 2 ** (32 - bits);
  return Array.from({ length: parts }, (_, i) => {
    for (let n = 0; ; n++) {
      for (let k = 0; k < 8; k++) w[k] = s[k];
      w[8] = i;
      w[9] = n;
      if (first() < limit) return n;
    }
  });
}

if (typeof importScripts === 'function') onmessage = (e) => postMessage(solve(e.data.seed, e.data.parts, e.data.bits));
