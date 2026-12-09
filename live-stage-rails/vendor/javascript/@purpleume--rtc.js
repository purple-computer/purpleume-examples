// @purpleume/rtc@0.1.0-beta.4 downloaded from https://cdn.jsdelivr.net/npm/@purpleume/rtc@0.1.0-beta.4/dist/index.js

// src/errors.ts
var RETRYABLE = /* @__PURE__ */ new Set([
  "rate_limited",
  "region_at_capacity",
  "connection_failed",
  "timeout",
  "device_in_use",
  "internal"
]);
var BRAND = /* @__PURE__ */ Symbol.for("@purpleume/rtc:error");
var PurpleumeErrorImpl = class extends Error {
  static [Symbol.hasInstance](value) {
    if (Function.prototype[Symbol.hasInstance].call(this, value)) return true;
    return typeof value === "object" && value !== null && value[BRAND] === true;
  }
  name = "PurpleumeError";
  code;
  retryable;
  constructor(code, message, details = {}) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    Object.defineProperty(this, BRAND, { value: true });
    this.code = code;
    this.retryable = details.retryable ?? RETRYABLE.has(code);
    if (details.retryAfterMs !== void 0) this.retryAfterMs = details.retryAfterMs;
    if (details.reason !== void 0) this.reason = details.reason;
    if (details.limit !== void 0) this.limit = details.limit;
    if (details.cause !== void 0) this.cause = details.cause;
  }
};
function err(code, message, details) {
  return new PurpleumeErrorImpl(code, message, details);
}
function toError(e, fallback = "unknown", message) {
  if (e instanceof PurpleumeErrorImpl) return e;
  const text = message ?? (e instanceof Error ? e.message : "unexpected error");
  return new PurpleumeErrorImpl(fallback, text, { cause: e });
}
var CODE_SHAPE = /^[a-z][a-z0-9_]{0,63}$/;
function publicCode(wire) {
  switch (wire) {
    case "invalid_request":
    case "unauthorized":
    case "forbidden":
    case "account_suspended":
    case "rate_limited":
    case "limit_exceeded":
    case "region_unknown":
    case "region_at_capacity":
    case "moderation_unavailable_in_region":
    case "payment_method_required":
    case "webhook_disabled":
    case "internal":
      return wire;
    case "token_expired":
    case "region_mismatch":
      return "unauthorized";
    case "banned":
      return "forbidden";
    // The thing addressed is gone; api.ts documents that as `not_connected`.
    case "not_found":
      return "not_connected";
    case "negotiation_failed":
      return "connection_failed";
    case void 0:
      return "unknown";
    default:
      return CODE_SHAPE.test(wire) ? wire : "unknown";
  }
}
function limitName(raw) {
  return typeof raw === "string" && raw !== "" ? raw : void 0;
}
function fromWireError(e) {
  const wire = typeof e.code === "string" ? e.code : void 0;
  const code = publicCode(wire);
  const message = typeof e.message === "string" && e.message !== "" ? e.message : `server error: ${wire ?? "unknown"}`;
  const retryAfterMs = typeof e.retryAfter === "number" && e.retryAfter > 0 ? e.retryAfter * 1e3 : void 0;
  const retryable = code === "unauthorized" ? false : void 0;
  const reason = typeof e.reason === "string" && e.reason !== "" ? e.reason : void 0;
  return new PurpleumeErrorImpl(code, message, { retryAfterMs, retryable, reason, limit: limitName(e.limit) });
}
function codeForClose(closeCode) {
  switch (closeCode) {
    case 4400:
      return "invalid_request";
    case 4401:
      return "unauthorized";
    case 4e3:
    case 4403:
      return "forbidden";
    case 4429:
      return "rate_limited";
    case 4503:
      return "region_at_capacity";
    default:
      return "connection_failed";
  }
}

// src/participant.ts
var ParticipantImpl = class {
  /** @internal */
  constructor(sid, identity, name, metadata) {
    this.identity = identity;
    this._sid = sid;
    this._name = name;
    this._metadata = metadata;
  }
  identity;
  /** @internal */
  _sid;
  /** @internal */
  _name;
  /** @internal */
  _metadata;
  /** @internal */
  _quality = "good";
  get sid() {
    return this._sid;
  }
  get name() {
    return this._name;
  }
  get metadata() {
    return this._metadata;
  }
  get connectionQuality() {
    return this._quality;
  }
};
function firstWithSource(pubs, source) {
  for (const p of pubs.values()) if (p.source === source) return p;
  return void 0;
}
var RemoteParticipantImpl = class extends ParticipantImpl {
  isLocal = false;
  /** @internal */
  _publications = /* @__PURE__ */ new Map();
  /** @internal */
  constructor(sid, identity, name, metadata) {
    super(sid, identity, name, metadata);
  }
  get publications() {
    return this._publications;
  }
  getPublication(source) {
    return firstWithSource(this._publications, source);
  }
};
var LocalParticipantImpl = class extends ParticipantImpl {
  /** @internal */
  constructor(sid, identity, name, metadata, permissions, host) {
    super(sid, identity, name, metadata);
    this.host = host;
    this._permissions = permissions;
  }
  host;
  isLocal = true;
  /** @internal */
  _publications = /* @__PURE__ */ new Map();
  /** @internal */
  _permissions;
  get publications() {
    return this._publications;
  }
  get permissions() {
    return this._permissions;
  }
  get videoModerated() {
    return this.host.videoModerated;
  }
  get unmoderatedReason() {
    return this.host.unmoderatedReason;
  }
  getPublication(source) {
    return firstWithSource(this._publications, source);
  }
  publishCamera(options) {
    return this.host.publishCamera(options);
  }
  publishMicrophone(options) {
    return this.host.publishMicrophone(options);
  }
  publishScreen(options) {
    return this.host.publishScreen(options);
  }
  publishTrack(track, options) {
    return this.host.publishTrack(track, options);
  }
  unpublish(target) {
    return this.host.unpublish(target);
  }
  setMuted(target, muted) {
    return this.host.setMuted(target, muted);
  }
};

// src/adaptive.ts
var positive = (v, fallback) => typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;
var AdaptiveStream = class {
  /**
   * @param report - Called (debounced) with the state of a key, or `undefined` once none of its elements is watched any more.
   */
  constructor(options, report) {
    this.report = report;
    this.lowMax = positive(options.lowMaxHeight, 240);
    this.mediumMax = Math.max(positive(options.mediumMaxHeight, 480), this.lowMax);
    this.ratio = Math.min(1, positive(options.visibleRatio, 0.1));
    const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
    this.pixelRatio = positive(options.pixelRatio, positive(dpr, 1));
    this.debounceMs = typeof options.debounceMs === "number" && options.debounceMs >= 0 ? options.debounceMs : 200;
    this.io = new IntersectionObserver((entries2) => this.onIntersection(entries2), { threshold: [0, this.ratio] });
    this.ro = typeof ResizeObserver === "function" ? new ResizeObserver((entries2) => this.onResize(entries2)) : void 0;
  }
  report;
  /** True when the browser can observe visibility at all. */
  static supported() {
    return typeof IntersectionObserver === "function";
  }
  lowMax;
  mediumMax;
  ratio;
  pixelRatio;
  debounceMs;
  watched = /* @__PURE__ */ new Map();
  dirty = /* @__PURE__ */ new Set();
  io;
  ro;
  timer;
  stopped = false;
  /** Start watching `element` on behalf of `key`. */
  observe(key, element) {
    if (this.stopped || this.watched.has(element)) return;
    this.watched.set(element, { key, visible: true, height: void 0 });
    this.io.observe(element);
    this.ro?.observe(element);
  }
  /** Stop watching `element`. */
  unobserve(element) {
    const w = this.watched.get(element);
    if (!w) return;
    this.watched.delete(element);
    this.io.unobserve(element);
    this.ro?.unobserve(element);
    this.touch(w.key);
  }
  /** Stop everything. Nothing is reported afterwards. */
  stop() {
    this.stopped = true;
    if (this.timer !== void 0) clearTimeout(this.timer);
    this.timer = void 0;
    this.io.disconnect();
    this.ro?.disconnect();
    this.watched.clear();
    this.dirty.clear();
  }
  onIntersection(entries2) {
    for (const entry of entries2) {
      const w = this.watched.get(entry.target);
      if (!w) continue;
      w.visible = entry.isIntersecting === true && entry.intersectionRatio >= this.ratio;
      const height = entry.boundingClientRect?.height;
      if (typeof height === "number" && height > 0) w.height = height;
      this.touch(w.key);
    }
  }
  onResize(entries2) {
    for (const entry of entries2) {
      const w = this.watched.get(entry.target);
      const height = entry.contentRect?.height;
      if (!w || typeof height !== "number") continue;
      w.height = height;
      this.touch(w.key);
    }
  }
  touch(key) {
    if (this.stopped) return;
    this.dirty.add(key);
    if (this.timer !== void 0) return;
    this.timer = setTimeout(() => {
      this.timer = void 0;
      this.flush();
    }, this.debounceMs);
  }
  flush() {
    const keys = [...this.dirty];
    this.dirty.clear();
    for (const key of keys) this.report(key, this.stateOf(key));
  }
  stateOf(key) {
    let any = false;
    let visible = false;
    let tallest = 0;
    for (const w of this.watched.values()) {
      if (w.key !== key) continue;
      any = true;
      if (!w.visible) continue;
      visible = true;
      if (w.height === void 0) tallest = void 0;
      else if (tallest !== void 0) tallest = Math.max(tallest, w.height);
    }
    if (!any) return void 0;
    if (!visible) return { visible: false, quality: "low" };
    if (tallest === void 0) return { visible: true, quality: "auto" };
    const physical = tallest * this.pixelRatio;
    return { visible: true, quality: physical <= this.lowMax ? "low" : physical <= this.mediumMax ? "medium" : "auto" };
  }
};

// src/rtt.ts
var DEFAULT_API_URL = "https://api.purpleume.com";
var LIST_TIMEOUT_MS = 1e4;
var REGION = /^([a-z]{3}[0-9]?|global)$/;
var round2 = (n) => Math.round(n * 100) / 100;
function now() {
  return typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();
}
function quantile(sorted, q) {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const a = sorted[lo] ?? 0;
  const b = sorted[hi] ?? a;
  return a + (b - a) * (pos - lo);
}
function summarizeRtt(samples) {
  if (samples.length === 0) return { rttMs: 0, minMs: 0, jitterMs: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    rttMs: round2(quantile(sorted, 0.5)),
    minMs: round2(sorted[0] ?? 0),
    jitterMs: round2(quantile(sorted, 0.75) - quantile(sorted, 0.25))
  };
}
var NOT_TIME = /* @__PURE__ */ new Set(["load"]);
function metricName(metric) {
  return (metric.split(";")[0] ?? "").trim().toLowerCase();
}
function parseServerTiming(header) {
  if (!header) return 0;
  let total = 0;
  for (const metric of header.split(",")) {
    if (NOT_TIME.has(metricName(metric))) continue;
    const m = /;\s*dur\s*=\s*"?([0-9]*\.?[0-9]+)"?/i.exec(metric);
    if (m && m[1] !== void 0) total += Number(m[1]);
  }
  return Number.isFinite(total) ? total : 0;
}
function parseServerLoad(header) {
  if (!header) return void 0;
  for (const metric of header.split(",")) {
    if (metricName(metric) !== "load") continue;
    const m = /;\s*dur\s*=\s*"?([0-9]*\.?[0-9]+)"?/i.exec(metric);
    if (m && m[1] !== void 0) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) return Math.min(100, Math.max(0, n));
    }
  }
  return void 0;
}
async function timedFetch(url, timeoutMs, outer) {
  if (typeof fetch !== "function") throw err("unsupported_browser", "fetch is not available");
  if (outer?.aborted) throw err("aborted", "the request was aborted");
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  outer?.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetch(url, { method: "GET", cache: "no-store", credentials: "omit", mode: "cors", signal: ctrl.signal });
  } catch (e) {
    if (outer?.aborted) throw err("aborted", "the request was aborted", { cause: e });
    if (timedOut) throw err("timeout", `no response within ${timeoutMs} ms`, { cause: e });
    throw err("connection_failed", "the request failed", { cause: e });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
  }
}
function toRegion(raw) {
  if (raw === null || typeof raw !== "object") return void 0;
  const r = raw;
  if (typeof r["id"] !== "string" || typeof r["pingUrl"] !== "string") return void 0;
  const mod = r["moderation"] ?? {};
  const mode = mod["mode"] === "local" || mod["mode"] === "remote" ? mod["mode"] : "none";
  const status = r["status"];
  const rtcUrl = r["rtcUrl"];
  return {
    id: r["id"],
    name: typeof r["name"] === "string" ? r["name"] : r["id"],
    // An unknown status is safest read as "cannot be used".
    status: status === "available" || status === "degraded" || status === "planned" ? status : "unavailable",
    pingUrl: r["pingUrl"],
    ...typeof rtcUrl === "string" && rtcUrl !== "" ? { rtcUrl } : {},
    edges: Array.isArray(r["edges"]) ? r["edges"].map(toEdge).filter((e) => e !== void 0) : [],
    // Older servers list no cores.
    cores: Array.isArray(r["cores"]) ? r["cores"].map(toCore).filter((c) => c !== void 0) : [],
    moderation: typeof mod["processedIn"] === "string" ? { mode, processedIn: mod["processedIn"] } : { mode }
  };
}
function toEdge(raw) {
  if (raw === null || typeof raw !== "object") return void 0;
  const e = raw;
  const { id, rtcUrl, pingUrl } = e;
  if (typeof id !== "string" || id === "" || typeof rtcUrl !== "string" || rtcUrl === "" || typeof pingUrl !== "string" || pingUrl === "") {
    return void 0;
  }
  if (e["status"] !== void 0 && e["status"] !== "available") return void 0;
  const pop = e["pop"];
  return { id, name: typeof e["name"] === "string" ? e["name"] : id, rtcUrl, pingUrl, ...typeof pop === "string" && pop !== "" ? { pop } : {} };
}
function toCore(raw) {
  if (raw === null || typeof raw !== "object") return void 0;
  const c = raw;
  const { id, rtcUrl, pingUrl, status } = c;
  if (typeof id !== "string" || id === "" || typeof rtcUrl !== "string" || rtcUrl === "" || typeof pingUrl !== "string" || pingUrl === "") {
    return void 0;
  }
  return {
    id,
    name: typeof c["name"] === "string" ? c["name"] : id,
    // As for edges, no status means available; as for regions, an unknown one means "cannot be used".
    status: status === void 0 || status === "available" ? "available" : status === "degraded" || status === "planned" ? status : "unavailable",
    rtcUrl,
    pingUrl
  };
}
async function listRegions(options = {}) {
  const base = (options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
  const res = await timedFetch(`${base}/v1/regions`, LIST_TIMEOUT_MS, options.signal);
  if (res.status === 429) {
    const after = Number(res.headers.get("Retry-After"));
    throw err("rate_limited", "too many requests", Number.isFinite(after) && after > 0 ? { retryAfterMs: after * 1e3 } : {});
  }
  if (!res.ok) throw err("connection_failed", `the region list could not be loaded (HTTP ${res.status})`);
  let body;
  try {
    body = await res.json();
  } catch (e) {
    if (options.signal?.aborted) throw err("aborted", "the request was aborted", { cause: e });
    throw err("connection_failed", "the region list is not valid JSON", { cause: e });
  }
  const data = body?.data;
  if (!Array.isArray(data)) throw err("connection_failed", "the region list has an unexpected shape");
  return data.map(toRegion).filter((r) => r !== void 0);
}
function timingEntry(url) {
  if (typeof performance === "undefined" || typeof performance.getEntriesByName !== "function") return void 0;
  try {
    const list = performance.getEntriesByName(url);
    return list[list.length - 1];
  } catch {
    return void 0;
  }
}
function withNonce(pingUrl, n) {
  const nonce = `${Date.now().toString(36)}${n}${Math.random().toString(36).slice(2, 8)}`;
  return `${pingUrl}${pingUrl.includes("?") ? "&" : "?"}_=${nonce}`;
}
async function pingOnce(pingUrl, n, timeoutMs, signal) {
  const url = withNonce(pingUrl, n);
  const t0 = now();
  const res = await timedFetch(url, timeoutMs, signal);
  const wall = now() - t0;
  if (!res.ok) throw err("connection_failed", `ping failed (HTTP ${res.status})`);
  try {
    await res.arrayBuffer();
  } catch {
  }
  let entry = timingEntry(url);
  if (!entry && typeof performance !== "undefined" && typeof performance.getEntriesByName === "function") {
    await new Promise((resolve) => setTimeout(resolve, 0));
    entry = timingEntry(url);
  }
  const header = res.headers.get("Server-Timing");
  const headerMs = parseServerTiming(header);
  const timings = entry?.serverTiming ?? [];
  let load = parseServerLoad(header);
  if (load === void 0) {
    const t = timings.find((x) => (x.name ?? "").toLowerCase() === "load");
    if (t && typeof t.duration === "number" && Number.isFinite(t.duration)) load = Math.min(100, Math.max(0, t.duration));
  }
  const req = entry?.requestStart ?? 0;
  const resp = entry?.responseStart ?? 0;
  if (entry && req > 0 && resp >= req) {
    const fromEntry = timings.reduce(
      (sum, t) => sum + (typeof t.duration === "number" && !NOT_TIME.has((t.name ?? "").toLowerCase()) ? t.duration : 0),
      0
    );
    return { ms: Math.max(0, resp - req - (fromEntry > 0 ? fromEntry : headerMs)), load };
  }
  return { ms: Math.max(0, wall - headerMs), load };
}
async function measureRtt(target, options = {}) {
  const { result } = await measure(target, options);
  return result;
}
async function measureRttWithLoad(target, options = {}) {
  const { result, load } = await measure(target, options);
  return load !== void 0 ? { ...result, loadPct: load } : result;
}
async function measure(target, options) {
  const wanted = Math.min(50, Math.max(1, Math.floor(options.samples ?? 5) || 1));
  const timeoutMs = options.timeoutMs !== void 0 && options.timeoutMs > 0 ? options.timeoutMs : 3e3;
  const signal = options.signal;
  if (signal?.aborted) throw err("aborted", "the measurement was aborted");
  let pingUrl;
  let region;
  if (typeof target === "string") {
    if (!REGION.test(target)) throw err("region_unknown", `"${target}" is not a region id`);
    const regions = await listRegions(options.apiUrl !== void 0 ? { apiUrl: options.apiUrl, ...signal ? { signal } : {} } : signal ? { signal } : {});
    const found = regions.find((r) => r.id === target);
    if (!found) throw err("region_unknown", `region "${target}" does not exist`);
    pingUrl = found.pingUrl;
    region = found.id;
  } else if (target !== null && typeof target === "object" && typeof target.pingUrl === "string" && target.pingUrl !== "") {
    pingUrl = target.pingUrl;
  } else {
    throw err("invalid_request", "measureRtt needs a region id or { pingUrl }");
  }
  let failure;
  let allTimeouts = true;
  const note = (e) => {
    const pe = e instanceof PurpleumeErrorImpl ? e : err("connection_failed", "ping failed", { cause: e });
    if (pe.code === "aborted") throw pe;
    if (pe.code !== "timeout") allTimeouts = false;
    failure = pe;
  };
  let warm = true;
  let load;
  try {
    load = (await pingOnce(pingUrl, 0, timeoutMs, signal)).load ?? load;
  } catch (e) {
    note(e);
    warm = false;
  }
  const samples = [];
  for (let i = 1; i <= wanted; i++) {
    try {
      const p = await pingOnce(pingUrl, i, timeoutMs, signal);
      if (p.load !== void 0) load = p.load;
      samples.push(round2(p.ms));
    } catch (e) {
      note(e);
      if (!warm && samples.length === 0) break;
    }
  }
  if (samples.length === 0) {
    const cause = failure;
    if (cause && allTimeouts) throw err("timeout", "no ping was answered in time", { cause });
    throw err("connection_failed", "no ping succeeded", { cause });
  }
  const summary = summarizeRtt(samples);
  return { result: region !== void 0 ? { region, ...summary, samples } : { ...summary, samples }, load };
}

// src/placement.ts
var encoder = new TextEncoder();
function placementWeight(room, edgeId) {
  let h = 2166136261;
  const add = (b) => {
    h = Math.imul(h ^ b, 16777619);
  };
  for (const b of encoder.encode(room)) add(b);
  add(10);
  for (const b of encoder.encode(edgeId)) add(b);
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return h >>> 0;
}
function rankEdges(edges, room) {
  const groups = [];
  const byPop = /* @__PURE__ */ new Map();
  for (const e of edges) {
    const pop = e.pop !== void 0 && e.pop !== "" ? e.pop : `\0${e.id}`;
    let g = byPop.get(pop);
    if (!g) {
      g = { best: e.score, members: [] };
      byPop.set(pop, g);
      groups.push(g);
    }
    g.best = Math.min(g.best, e.score);
    g.members.push(e);
  }
  groups.sort((a, b) => a.best - b.best);
  const out = [];
  for (const g of groups) {
    if (room === "") {
      g.members.sort((a, b) => a.score - b.score);
    } else {
      const w = new Map(g.members.map((m) => [m, placementWeight(room, m.id)]));
      g.members.sort((a, b) => w.get(b) - w.get(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    }
    out.push(...g.members);
  }
  return out;
}

// src/platform.ts
var SDK_NAME = "js";
function userAgent() {
  return typeof navigator !== "undefined" && typeof navigator.userAgent === "string" ? navigator.userAgent : "";
}
function webrtcAvailable() {
  return typeof WebSocket !== "undefined" && typeof RTCPeerConnection !== "undefined";
}
function newPeerConnection(config) {
  return new RTCPeerConnection(config);
}
function encodingParametersAvailable() {
  if (typeof RTCRtpSender === "undefined" || typeof RTCPeerConnection === "undefined") return false;
  const sender = RTCRtpSender.prototype;
  if (typeof sender?.getParameters !== "function" || typeof sender.setParameters !== "function") return false;
  return typeof RTCPeerConnection.prototype?.addTransceiver === "function";
}
function mediaDevices() {
  return typeof navigator !== "undefined" ? navigator.mediaDevices : void 0;
}
function pageHidden() {
  return typeof document !== "undefined" && document.hidden === true;
}
function captureStopsInBackground(_kind) {
  return false;
}
function watchPage(h) {
  const off = [];
  const listen = (target, type, listener) => {
    const t = target;
    if (!t || typeof t.addEventListener !== "function" || typeof t.removeEventListener !== "function") return;
    t.addEventListener(type, listener);
    off.push(() => t.removeEventListener?.(type, listener));
  };
  listen(typeof document !== "undefined" ? document : void 0, "visibilitychange", () => {
    if (!pageHidden()) h.shown();
  });
  const win = typeof window !== "undefined" ? window : void 0;
  listen(win, "pagehide", (ev) => h.hidden(ev?.persisted === false));
  listen(win, "pageshow", () => h.shown());
  listen(mediaDevices(), "devicechange", () => h.devicesChanged());
  return off;
}
function decodeBase64Url(segment) {
  const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - b64.length % 4) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}
function clientPlatform() {
  const ua = userAgent();
  const m = /(Edg|OPR|Firefox|Chrome)\/(\d+)/.exec(ua);
  if (m) return `${(m[1] ?? "").toLowerCase()}/${m[2] ?? ""}`;
  const safari = /Version\/(\d+).*Safari/.exec(ua);
  if (safari) return `safari/${safari[1] ?? ""}`;
  return void 0;
}

// src/token.ts
var REGION2 = /^([a-z]{3}[0-9]?|global)$/;
function decodeToken(token) {
  if (typeof token !== "string" || token === "") throw err("invalid_token", "the connection token must be a non-empty string");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[1] === void 0 || parts[1] === "") {
    throw err("invalid_token", "the connection token is not a JWT");
  }
  let payload;
  try {
    payload = JSON.parse(decodeBase64Url(parts[1]));
  } catch (e) {
    throw err("invalid_token", "the connection token payload cannot be decoded", { cause: e });
  }
  if (payload === null || typeof payload !== "object") throw err("invalid_token", "the connection token payload is not an object");
  const claims = payload;
  const region = claims["region"];
  if (typeof region !== "string" || !REGION2.test(region)) throw err("invalid_token", "the connection token carries no region");
  const exp = claims["exp"];
  const room = claims["room"];
  const sub = claims["sub"];
  return {
    region,
    room: typeof room === "string" ? room : void 0,
    subject: typeof sub === "string" ? sub : void 0,
    expiresAtMs: typeof exp === "number" && Number.isFinite(exp) ? exp * 1e3 : void 0
  };
}
function regionUrl(region) {
  return `wss://${region}.rtc.purpleume.com/rtc?v=1`;
}
function overrideUrl(rtcUrl) {
  let url;
  try {
    url = new URL(rtcUrl);
  } catch (e) {
    throw err("invalid_request", "rtcUrl is not a valid URL", { cause: e });
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  else if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") throw err("invalid_request", "rtcUrl must be a ws(s) or http(s) URL");
  if (url.pathname === "" || url.pathname === "/") url.pathname = "/rtc";
  url.searchParams.set("v", "1");
  url.hash = "";
  return url.toString();
}
function resolveUrl(claims, rtcUrl) {
  return rtcUrl !== void 0 && rtcUrl !== "" ? overrideUrl(rtcUrl) : regionUrl(claims.region);
}
function isExpired(claims, nowMs = Date.now()) {
  return claims.expiresAtMs !== void 0 && nowMs >= claims.expiresAtMs;
}

// src/edge.ts
var DEFAULT_BUDGET_MS = 1500;
var SAMPLES = 3;
var LOAD_WEIGHT_MS = 0.5;
var OVERLOADED_PCT = 90;
var REGIONS_TTL_MS = 3e4;
var DECISION_TTL_MS = 6e4;
var edgeDeps = {
  listRegions: (o) => listRegions(o),
  measure: (t, o) => measureRttWithLoad(t, o),
  now: () => Date.now()
};
var regionsCache = /* @__PURE__ */ new Map();
var decisions = /* @__PURE__ */ new Map();
function sameUrl(a, b) {
  return norm(a) === norm(b);
}
function norm(u) {
  return wsUrl(u) ?? u;
}
function wsUrl(u, secureOnly = false) {
  if (u === void 0 || u === "") return void 0;
  try {
    const url = overrideUrl(u);
    return !secureOnly || url.startsWith("wss://") ? url : void 0;
  } catch {
    return void 0;
  }
}
function listWantsSecure(apiUrl) {
  return !apiUrl.trim().toLowerCase().startsWith("http://");
}
function connectionInfoOf(e) {
  return {
    url: e.url,
    via: e.via,
    ...e.edgeId !== void 0 ? { edgeId: e.edgeId } : {},
    ...e.coreId !== void 0 ? { coreId: e.coreId } : {},
    ...e.rttMs !== void 0 ? { rttMs: e.rttMs } : {}
  };
}
async function regionsFor(apiUrl, signal) {
  const hit = regionsCache.get(apiUrl);
  if (hit && edgeDeps.now() - hit.at < REGIONS_TTL_MS) return hit.regions;
  const regions = await edgeDeps.listRegions({ apiUrl, signal });
  regionsCache.set(apiUrl, { at: edgeDeps.now(), regions });
  return regions;
}
function whenAborted(signal) {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}
function endpointsOf(d, room) {
  return [...rankEdges(d.edges, room).map((m) => m.endpoint), ...d.cores, d.home];
}
function coreUsable(status) {
  return status === "available" || status === "degraded";
}
function findRegion(regions, region) {
  return regions.find((r) => r.id === region) ?? (region === "sjc" ? regions.find((r) => r.id === "global") : void 0);
}
async function chooseEndpoint(region, options) {
  const apiUrl = (options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "");
  const exclude = options.exclude ?? [];
  const room = options.room ?? "";
  const key = `${apiUrl} ${region}`;
  const fallback = [{ url: options.homeUrl, via: "home" }];
  if (options.signal?.aborted) return fallback;
  if (exclude.length === 0) {
    const hit = decisions.get(key);
    if (hit && edgeDeps.now() - hit.at < DECISION_TTL_MS) return endpointsOf(hit.decision, room);
  }
  const budgetMs = options.budgetMs !== void 0 && options.budgetMs > 0 ? options.budgetMs : DEFAULT_BUDGET_MS;
  const ctrl = new AbortController();
  const outer = options.signal;
  const onAbort = () => ctrl.abort();
  outer?.addEventListener("abort", onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), budgetMs);
  const done = whenAborted(ctrl.signal);
  try {
    let regions;
    try {
      const got = await Promise.race([regionsFor(apiUrl, ctrl.signal), done.then(() => void 0)]);
      if (!got) return fallback;
      regions = got;
    } catch {
      return fallback;
    }
    const info = findRegion(regions, region);
    if (!info) return fallback;
    const secure = listWantsSecure(apiUrl);
    const home = { url: wsUrl(info.rtcUrl, secure) ?? options.homeUrl, via: "home" };
    const excluded = (url) => exclude.some((x) => sameUrl(x, url));
    const seen = /* @__PURE__ */ new Set([norm(home.url)]);
    const cores = [];
    for (const c of info.cores ?? []) {
      const url = wsUrl(c.rtcUrl, secure);
      if (url === void 0 || !coreUsable(c.status) || excluded(url) || seen.has(norm(url))) continue;
      seen.add(norm(url));
      cores.push({ endpoint: { url, via: "core", coreId: c.id }, pingUrl: c.pingUrl });
    }
    const edges = [];
    for (const e of info.edges) {
      const url = wsUrl(e.rtcUrl, secure);
      if (url === void 0 || excluded(url) || seen.has(norm(url))) continue;
      seen.add(norm(url));
      edges.push({ endpoint: { url, via: "edge", edgeId: e.id }, pingUrl: e.pingUrl, pop: e.pop });
    }
    if (edges.length === 0 && cores.length === 0) return [home];
    const candidates = [...edges, ...cores];
    const results = candidates.map(() => void 0);
    const runs = candidates.map(async (c, i) => {
      if (!c.pingUrl) return;
      try {
        const r = await edgeDeps.measure({ pingUrl: c.pingUrl }, { samples: SAMPLES, timeoutMs: budgetMs, signal: ctrl.signal });
        const load = typeof r.loadPct === "number" && Number.isFinite(r.loadPct) ? r.loadPct : 0;
        results[i] = {
          endpoint: { ...c.endpoint, rttMs: r.rttMs },
          score: r.rttMs + LOAD_WEIGHT_MS * load,
          load,
          id: c.endpoint.edgeId ?? c.endpoint.coreId ?? "",
          pop: c.pop
        };
      } catch {
      }
    });
    await Promise.race([Promise.all(runs), done]);
    if (outer?.aborted) return fallback;
    ctrl.abort();
    const ok = results.filter((r) => r !== void 0);
    const okEdges = ok.filter((r) => r.endpoint.via === "edge");
    const usableEdges = okEdges.some((r) => r.load < OVERLOADED_PCT) ? okEdges.filter((r) => r.load < OVERLOADED_PCT) : okEdges;
    const okCores = ok.filter((r) => r.endpoint.via === "core").sort((a, b) => (a.endpoint.rttMs ?? 0) - (b.endpoint.rttMs ?? 0));
    const decision = { edges: usableEdges, cores: okCores.map((r) => r.endpoint), home };
    if (usableEdges.length > 0) decisions.set(key, { at: edgeDeps.now(), decision });
    return endpointsOf(decision, room);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", onAbort);
    ctrl.abort();
  }
}

// src/emitter.ts
var Emitter = class {
  constructor(log) {
    this.log = log;
  }
  log;
  // Keyed by the listener the caller passed, so `off` also removes `once` wrappers.
  listeners = /* @__PURE__ */ new Map();
  on(event, listener) {
    this.add(event, listener, listener);
  }
  once(event, listener) {
    const wrapper = (payload) => {
      this.off(event, listener);
      listener(payload);
    };
    this.add(event, listener, wrapper);
  }
  off(event, listener) {
    this.listeners.get(event)?.delete(listener);
  }
  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of [...set.values()]) {
      try {
        fn(payload);
      } catch (e) {
        this.log.error(`listener for "${String(event)}" threw`, e);
      }
    }
  }
  add(event, key, fn) {
    let set = this.listeners.get(event);
    if (!set) {
      set = /* @__PURE__ */ new Map();
      this.listeners.set(event, set);
    }
    if (!set.has(key)) set.set(key, fn);
  }
};

// src/logger.ts
var ORDER = { debug: 0, info: 1, warn: 2, error: 3, silent: 4 };
var REDACTED = "[redacted]";
var SECRET_KEYS = /^(token|resumeToken|sdp|credential|password|secret|authorization)$/i;
var JWT = /eyJ[A-Za-z0-9_-]{5,}\.eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g;
var RESUME_TOKEN = /\brt_[A-Za-z0-9_-]{8,}/g;
var MAX_DEPTH = 6;
function redactString(s) {
  if (s.startsWith("v=0") || s.includes("a=ice-pwd:") || s.includes("a=fingerprint:")) return REDACTED;
  return s.replace(JWT, REDACTED).replace(RESUME_TOKEN, REDACTED);
}
function redact(value, depth = 0, seen = /* @__PURE__ */ new WeakSet()) {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return "[circular]";
  if (depth >= MAX_DEPTH) return "[object]";
  seen.add(value);
  if (value instanceof Error) {
    const out2 = { name: value.name, message: redactString(value.message) };
    const code = value.code;
    if (code !== void 0) out2["code"] = redact(code, depth + 1, seen);
    return out2;
  }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEYS.test(k) && v !== void 0 && v !== null ? REDACTED : redact(v, depth + 1, seen);
  }
  return out;
}
function createLogger(level = "warn", sink = console) {
  const min = ORDER[level] ?? ORDER.warn;
  const at = (name) => (message, ...args) => {
    if (ORDER[name] < min) return;
    try {
      sink[name](`[purpleume] ${redactString(message)}`, ...args.map((a) => redact(a)));
    } catch {
    }
  };
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}

// src/media.ts
function mapCaptureError(e, what) {
  const name = e?.name;
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
    case "PermissionDeniedError":
      return err("device_permission_denied", `permission to use the ${what} was denied`, { cause: e });
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return err("device_not_found", `no ${what} matches the request`, { cause: e });
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return err("device_in_use", `the ${what} could not be started (it may be in use)`, { cause: e });
    default:
      return err("unknown", `capturing the ${what} failed`, { cause: e });
  }
}
function devices() {
  const md = mediaDevices();
  if (!md || typeof md.getUserMedia !== "function") {
    throw err("unsupported_browser", "media capture is not available (is the page served over https?)");
  }
  return md;
}
function single(stream, kind, what) {
  const tracks = kind === "audio" ? stream.getAudioTracks() : stream.getVideoTracks();
  const [track] = tracks;
  for (const t of stream.getTracks()) if (t !== track) t.stop();
  if (!track) throw err("device_not_found", `the browser returned no ${what} track`);
  return track;
}
function cameraConstraints(o = {}) {
  const c = {
    width: { ideal: o.width ?? 1280 },
    height: { ideal: o.height ?? 720 },
    frameRate: { ideal: o.frameRate ?? 30 }
  };
  if (o.deviceId !== void 0 && o.deviceId !== "") c.deviceId = { exact: o.deviceId };
  else if (o.facingMode !== void 0) c.facingMode = o.facingMode;
  return c;
}
function microphoneConstraints(o = {}) {
  const c = {
    echoCancellation: o.echoCancellation ?? true,
    noiseSuppression: o.noiseSuppression ?? true,
    autoGainControl: o.autoGainControl ?? true
  };
  if (o.deviceId !== void 0 && o.deviceId !== "") c.deviceId = { exact: o.deviceId };
  return c;
}
async function captureCamera(options) {
  const md = devices();
  let stream;
  try {
    stream = await md.getUserMedia({ video: cameraConstraints(options), audio: false });
  } catch (e) {
    throw mapCaptureError(e, "camera");
  }
  return single(stream, "video", "camera");
}
async function captureMicrophone(options) {
  const md = devices();
  let stream;
  try {
    stream = await md.getUserMedia({ audio: microphoneConstraints(options), video: false });
  } catch (e) {
    throw mapCaptureError(e, "microphone");
  }
  return single(stream, "audio", "microphone");
}
async function recapture(recipe) {
  const md = devices();
  const video = recipe.device === "camera";
  let stream;
  try {
    stream = await md.getUserMedia(video ? { video: recipe.constraints, audio: false } : { audio: recipe.constraints, video: false });
  } catch (e) {
    throw mapCaptureError(e, recipe.device);
  }
  return single(stream, video ? "video" : "audio", recipe.device);
}
async function captureScreen(options = {}) {
  const md = mediaDevices();
  if (!md || typeof md.getDisplayMedia !== "function") {
    throw err("unsupported_browser", "screen capture is not available in this browser");
  }
  let stream;
  try {
    stream = await md.getDisplayMedia({ video: { frameRate: { ideal: options.frameRate ?? 15 } }, audio: false });
  } catch (e) {
    throw mapCaptureError(e, "screen");
  }
  const track = single(stream, "video", "screen");
  try {
    track.contentHint = options.contentHint ?? "detail";
  } catch {
  }
  return track;
}
var SCREEN_MAX_PIXELS = Object.freeze({
  "720p": 1.5 * 2560 * 1440,
  "1080p": 1.5 * 3840 * 2160,
  "2160p": 1.5 * 7680 * 4320
});
function screenShareSize(width, height, maxResolution) {
  const max = maxResolution === void 0 ? void 0 : SCREEN_MAX_PIXELS[maxResolution];
  if (max === void 0 || !(width > 0) || !(height > 0) || width * height <= max) return void 0;
  const scale = Math.sqrt(max / (width * height));
  let w = 2 * Math.floor(width * scale / 2);
  let h = 2 * Math.floor(height * scale / 2);
  while (w * h > max) {
    if (w / width >= h / height) w -= 2;
    else h -= 2;
  }
  return [Math.max(w, 2), Math.max(h, 2)];
}
function screenScaleDown(width, height, maxResolution) {
  const fit = screenShareSize(width, height, maxResolution);
  return fit ? Math.max(width / fit[0], height / fit[1]) : void 0;
}
function cameraBitrate(width, height) {
  const pixels = width * height;
  if (pixels >= 3840 * 2160) return 8e6;
  if (pixels >= 1920 * 1080) return 25e5;
  if (pixels >= 1280 * 720) return 15e5;
  if (pixels >= 640 * 360) return 8e5;
  return 4e5;
}
function screenBitrate(width, height) {
  const pixels = width * height;
  if (pixels >= 3840 * 2160) return 5e6;
  return pixels > 1920 * 1080 ? 25e5 : 15e5;
}
function trackSize(track, fallbackWidth, fallbackHeight) {
  try {
    const s = track.getSettings?.();
    if (s && typeof s.width === "number" && typeof s.height === "number" && s.width > 0 && s.height > 0) return [s.width, s.height];
  } catch {
  }
  return [fallbackWidth, fallbackHeight];
}

// src/backoff.ts
function backoffDelay(attempt, initialDelayMs, maxDelayMs, random = Math.random) {
  const exp = Math.min(Math.max(attempt, 1) - 1, 30);
  const ceiling = Math.min(maxDelayMs, initialDelayMs * 2 ** exp);
  return Math.round(random() * ceiling);
}

// src/messages.ts
var HELLO_TIMEOUT_MS = 1e4;
var ACK_TIMEOUT_MS = 1e4;
var PROBE_TIMEOUT_MS = 5e3;
var FIRST_DELAY_MS = 500;
var MAX_DELAY_MS = 3e4;
var STABLE_MS = 1e4;
var MAX_TO = 16;
var TOPIC = /^[A-Za-z0-9_.:-]{1,64}$/;
function dataUrl(rtcUrl) {
  const base = rtcUrl.replace(/[?#].*$/, "").replace(/\/+$/, "");
  if (base.endsWith("/rtc")) return `${base.slice(0, -"/rtc".length)}/data?v=1`;
  return `${base}/data?v=1`;
}
function retries(code) {
  switch (code) {
    case 4002:
    case 4404:
    case 4408:
    case 4413:
    case 4503:
      return true;
    default:
      return code < 4e3 || code > 4999;
  }
}
function byteLength(s) {
  let n = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0);
    n += c < 128 ? 1 : c < 2048 ? 2 : c < 65536 ? 3 : 4;
  }
  return n;
}
var MessageConnection = class {
  constructor(log, handlers) {
    this.log = log;
    this.handlers = handlers;
  }
  log;
  handlers;
  _state = "off";
  url = "";
  sid = "";
  offer;
  ws;
  canSend = true;
  nextId = 1;
  attempt = 0;
  openedAt = 0;
  lastReceivedAt = 0;
  /** The call is away: no new attempts until it is back. */
  paused = false;
  stopped = false;
  pending = /* @__PURE__ */ new Map();
  retryTimer;
  helloTimer;
  probeTimer;
  pingTimer;
  get state() {
    return this._state;
  }
  /** The call is (again) connected: `joined` came from `rtcUrl` for the session `sid`. */
  update(rtcUrl, sid, offer) {
    if (this.stopped) return;
    this.paused = false;
    const o = offer;
    if (!o || typeof o.ticket !== "string" || o.ticket === "") {
      this.offer = void 0;
      this.drop(1e3);
      this.setState("unavailable");
      return;
    }
    const url = dataUrl(rtcUrl);
    const same = this.ws !== void 0 && url === this.url && sid === this.sid;
    this.url = url;
    this.sid = sid;
    this.offer = { ticket: o.ticket, ...typeof o.maxPayloadBytes === "number" ? { maxPayloadBytes: o.maxPayloadBytes } : {} };
    if (same) {
      this.probe();
      return;
    }
    this.drop(1e3);
    this.attempt = 0;
    this.connect();
  }
  /** The call lost its connection. An open socket is kept: it may outlive that. */
  pause() {
    this.paused = true;
    if (this.retryTimer !== void 0) clearTimeout(this.retryTimer);
    this.retryTimer = void 0;
  }
  /** The call has ended. */
  stop() {
    this.stopped = true;
    this.drop(1e3);
    this._state = "off";
  }
  /** Find out now whether the socket is still there. */
  probe() {
    if (!this.ws || this._state !== "open" || this.probeTimer !== void 0) return;
    this.transmit({ type: "ping", id: this.nextId++ });
    this.probeTimer = setTimeout(() => this.lost(1006, "no answer", true), PROBE_TIMEOUT_MS);
  }
  send(payload, options = {}) {
    return new Promise((resolve, reject) => {
      const invalid = (message) => reject(err("invalid_request", message, { retryable: false }));
      const max = this.offer?.maxPayloadBytes ?? 4096;
      const { topic, to } = options ?? {};
      if (typeof payload !== "string" || payload === "") return invalid("the payload must be a non-empty string");
      if (byteLength(payload) > max) return invalid(`the payload is longer than ${max} bytes`);
      if (topic !== void 0 && (typeof topic !== "string" || !TOPIC.test(topic))) {
        return invalid("a topic has 1 to 64 letters, digits or _ . : -");
      }
      const list = typeof to === "string" ? [to] : to;
      if (list !== void 0 && (!Array.isArray(list) || list.length < 1 || list.length > MAX_TO || !list.every((s) => typeof s === "string"))) {
        return invalid(`"to" names 1 to ${MAX_TO} identities`);
      }
      if (!this.ws || this._state !== "open") return reject(err("not_connected", "messages are not connected"));
      if (!this.canSend) return reject(err("forbidden", "the token does not allow sending messages", { retryable: false }));
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(err("timeout", "the server did not confirm the message; it may have been delivered"));
      }, ACK_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.transmit({
        type: "message",
        id,
        payload,
        ...topic !== void 0 ? { topic } : {},
        ...list !== void 0 ? { to: list } : {}
      });
    });
  }
  connect() {
    const offer = this.offer;
    if (this.stopped || this.paused || !offer) return;
    if (this.retryTimer !== void 0) clearTimeout(this.retryTimer);
    this.retryTimer = void 0;
    this.setState("connecting");
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (e) {
      this.log.debug("messages: WebSocket constructor threw", e);
      this.retry();
      return;
    }
    this.ws = ws;
    this.nextId = 1;
    this.helloTimer = setTimeout(() => this.lost(1006, "not ready in time", true), HELLO_TIMEOUT_MS);
    ws.onopen = () => this.transmit({ type: "hello", participantSid: this.sid, ticket: offer.ticket });
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.receive(ev.data);
    };
    ws.onclose = (ev) => {
      if (this.ws === ws) this.lost(ev.code || 1006, ev.reason ?? "", false);
    };
    ws.onerror = () => void 0;
  }
  receive(data) {
    if (typeof data !== "string") return;
    let m;
    try {
      const parsed = JSON.parse(data);
      if (parsed === null || typeof parsed !== "object") return;
      m = parsed;
    } catch {
      return;
    }
    this.lastReceivedAt = Date.now();
    if (this.probeTimer !== void 0) clearTimeout(this.probeTimer);
    this.probeTimer = void 0;
    switch (m["type"]) {
      case "ready":
        this.ready(m);
        break;
      case "message":
        this.incoming(m);
        break;
      case "ack":
        this.settle(m["replyTo"])?.resolve({ recipients: typeof m["recipients"] === "number" ? m["recipients"] : 0 });
        break;
      case "error": {
        const error = m["code"] === "not_found" ? err("not_found", typeof m["message"] === "string" ? m["message"] : "nobody addressed is in the room") : fromWireError(m);
        this.settle(m["replyTo"])?.reject(error);
        break;
      }
    }
  }
  ready(m) {
    if (this._state === "open") return;
    if (this.helloTimer !== void 0) clearTimeout(this.helloTimer);
    this.helloTimer = void 0;
    this.canSend = m["canSend"] !== false;
    this.openedAt = Date.now();
    this.keepalive(typeof m["pingIntervalMs"] === "number" && m["pingIntervalMs"] > 0 ? m["pingIntervalMs"] : 25e3);
    this.setState("open");
  }
  incoming(m) {
    if (typeof m["payload"] !== "string") return;
    const from = m["from"];
    const sentAt = typeof m["sentAt"] === "string" ? Date.parse(m["sentAt"]) : NaN;
    this.handlers.message({
      payload: m["payload"],
      ...typeof m["topic"] === "string" ? { topic: m["topic"] } : {},
      ...from && typeof from.sid === "string" && typeof from.identity === "string" ? { from: { sid: from.sid, identity: from.identity } } : {},
      sentAt: Number.isNaN(sentAt) ? Date.now() : sentAt
    });
  }
  settle(replyTo) {
    if (typeof replyTo !== "number") return void 0;
    const p = this.pending.get(replyTo);
    if (!p) return void 0;
    this.pending.delete(replyTo);
    clearTimeout(p.timer);
    return p;
  }
  /** As on the signaling connection: silence counts only while this timer runs on time. */
  keepalive(intervalMs) {
    let lastTick = Date.now();
    let countFrom = lastTick;
    this.pingTimer = setInterval(() => {
      const now2 = Date.now();
      if (now2 - lastTick > intervalMs * 1.5) countFrom = now2;
      lastTick = now2;
      if (now2 - Math.max(this.lastReceivedAt, countFrom) >= (this.handlers.hidden() ? 3 : 2) * intervalMs) {
        this.lost(1006, "no response", true);
        return;
      }
      this.transmit({ type: "ping", id: this.nextId++ });
    }, intervalMs);
  }
  transmit(m) {
    try {
      if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m));
    } catch (e) {
      this.log.debug("messages: could not send", e);
    }
  }
  /** The socket is gone, or (`close`) given up by us. */
  lost(code, reason, close) {
    const stable = this._state === "open" && Date.now() - this.openedAt >= STABLE_MS;
    this.log.info(`messages: connection closed (${code})`, reason);
    this.drop(close ? 1e3 : void 0);
    if (stable) this.attempt = 0;
    if (retries(code)) {
      this.setState("connecting", code === 4413);
      this.retry();
    } else {
      this.offer = void 0;
      this.setState("unavailable");
    }
  }
  retry() {
    if (this.stopped || this.paused || this.retryTimer !== void 0) return;
    this.attempt++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = void 0;
      this.connect();
    }, backoffDelay(this.attempt, FIRST_DELAY_MS, MAX_DELAY_MS));
  }
  /** Let go of the socket and of everything that waits for it. */
  drop(closeCode) {
    for (const t of [this.retryTimer, this.helloTimer, this.probeTimer]) if (t !== void 0) clearTimeout(t);
    if (this.pingTimer !== void 0) clearInterval(this.pingTimer);
    this.retryTimer = this.helloTimer = this.probeTimer = void 0;
    this.pingTimer = void 0;
    const ws = this.ws;
    this.ws = void 0;
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      if (closeCode !== void 0) {
        try {
          ws.close(closeCode);
        } catch {
        }
      }
    }
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting) {
      clearTimeout(p.timer);
      p.reject(err("connection_failed", "the connection for messages was lost; the message may have been delivered"));
    }
  }
  setState(state, lost = false) {
    if (this._state === state || this.stopped) return;
    this._state = state;
    this.handlers.state(state, lost);
  }
};

// src/util.ts
function deferred() {
  let res;
  let rej;
  const promise = new Promise((resolve, reject) => {
    res = resolve;
    rej = reject;
  });
  promise.catch(() => void 0);
  const d = {
    promise,
    settled: false,
    resolve(value) {
      d.settled = true;
      res(value);
    },
    reject(reason) {
      d.settled = true;
      rej(reason);
    }
  };
  return d;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function withTimeout(promise, ms, what, onTimeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.();
      reject(err("timeout", `${what} timed out after ${ms} ms`));
    }, ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}
var noop = () => void 0;

// src/negotiator.ts
var Negotiator = class {
  /**
   * @param run - Performs one offer/answer exchange. It reads the desired state itself.
   * @param ready - False while there is no usable signaling connection.
   */
  constructor(run, ready) {
    this.run = run;
    this.ready = ready;
  }
  run;
  ready;
  dirty = false;
  iceRestart = false;
  running = false;
  stopped;
  waiters = [];
  // Requests the running cycle is serving, and whether it restarts ICE.
  current = [];
  currentIceRestart = false;
  // Bumped whenever the signaling connection (or the PeerConnection) under a
  // running cycle goes away; that cycle's outcome is then ignored.
  epoch = 0;
  /**
   * Ask for an offer that reflects the state as of now. Resolves when such an
   * offer has been answered; a signaling drop in between does not reject it,
   * the request is carried over to the next connection.
   */
  request(options = {}) {
    if (this.stopped) return Promise.reject(this.stopped);
    this.dirty = true;
    if (options.iceRestart) this.iceRestart = true;
    const waiter = deferred();
    this.waiters.push(waiter);
    this.kick();
    return waiter.promise;
  }
  /** Start the loop if there is work and nothing is running. */
  kick() {
    if (this.running || !this.dirty || this.stopped || !this.ready()) return;
    this.running = true;
    const epoch = this.epoch;
    void Promise.resolve().then(() => this.loop(epoch));
  }
  /**
   * The connection under the current cycle is gone. Abandon the cycle and
   * keep what was asked for; call `kick()` (or `request`) once reconnected.
   */
  reset() {
    this.epoch++;
    this.running = false;
    this.waiters.unshift(...this.current.splice(0));
    if (this.currentIceRestart) this.iceRestart = true;
    this.currentIceRestart = false;
    if (this.waiters.length > 0) this.dirty = true;
  }
  /** The room ended: reject everything, now and later. */
  stop(reason) {
    this.stopped = reason;
    this.epoch++;
    this.running = false;
    for (const w of this.current.splice(0)) w.reject(reason);
    for (const w of this.waiters.splice(0)) w.reject(reason);
  }
  async loop(epoch) {
    while (this.epoch === epoch && this.dirty && this.ready()) {
      this.dirty = false;
      const iceRestart = this.iceRestart;
      this.iceRestart = false;
      this.current = this.waiters;
      this.currentIceRestart = iceRestart;
      this.waiters = [];
      let failure;
      try {
        await this.run(iceRestart);
      } catch (e) {
        failure = toError(e, "connection_failed");
      }
      if (this.epoch !== epoch) return;
      const batch = this.current;
      this.current = [];
      this.currentIceRestart = false;
      for (const w of batch) {
        if (failure) w.reject(failure);
        else w.resolve();
      }
    }
    if (this.epoch === epoch) this.running = false;
  }
};

// src/policy.ts
function classifyClose(code) {
  switch (code) {
    case 1e3:
      return { kind: "final", reason: "unknown" };
    case 4e3:
      return { kind: "final", reason: "kicked" };
    case 4001:
      return { kind: "final", reason: "room_closed" };
    case 4002:
      return { kind: "fresh" };
    case 4003:
      return { kind: "final", reason: "replaced" };
    case 4400:
      return { kind: "final", reason: "protocol_error" };
    case 4401:
      return { kind: "token" };
    case 4403:
      return { kind: "final", reason: "forbidden" };
    case 4408:
      return { kind: "resume" };
    case 4429:
      return { kind: "rateLimited" };
    case 4503:
      return { kind: "capacity" };
    default:
      return code >= 4e3 && code <= 4999 ? { kind: "final", reason: "unknown" } : { kind: "resume" };
  }
}
function closeCodeForKicked(reason) {
  switch (reason) {
    case "room_closed":
      return 4001;
    case "replaced":
      return 4003;
    case "account_suspended":
    case "free_allowance_exhausted":
    case "spending_limit":
      return 4403;
    default:
      return 4e3;
  }
}
function reasonWithoutRetry(action, code) {
  switch (action.kind) {
    case "final":
      return action.reason;
    case "fresh":
      return "server_restart";
    case "token":
      return "unauthorized";
    case "rateLimited":
      return "rate_limited";
    case "capacity":
      return "region_at_capacity";
    case "resume":
      return code === 4408 ? "idle_timeout" : "reconnect_failed";
  }
}
var PAST_WINDOW_MS = 6e4;
function resolvePolicy(policy) {
  if (policy === false) return void 0;
  const valid = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
  const pick = (v, d) => valid(v) ? v : d;
  const initialDelayMs = pick(policy?.initialDelayMs, 300);
  return {
    maxAttempts: Math.floor(pick(policy?.maxAttempts, 10)),
    initialDelayMs,
    maxDelayMs: Math.max(pick(policy?.maxDelayMs, 5e3), initialDelayMs),
    pastWindowMs: valid(policy?.maxAttempts) ? 0 : PAST_WINDOW_MS
  };
}
function reconnectExhausted(policy, attempt, elapsedMs, resumeWindowMs) {
  if (attempt <= policy.maxAttempts) return false;
  return policy.pastWindowMs <= 0 || elapsedMs >= resumeWindowMs + policy.pastWindowMs;
}
var FRESH_JITTER_MS = 250;
function reconnectDelay(action, attempt, policy, retryAfterMs, random = Math.random) {
  switch (action.kind) {
    case "fresh":
      return Math.round(random() * FRESH_JITTER_MS);
    case "capacity":
      return Math.max(
        retryAfterMs ?? 0,
        backoffDelay(attempt, Math.max(policy.initialDelayMs, 2e3), Math.max(policy.maxDelayMs, 3e4), random)
      );
    case "rateLimited":
      return Math.max(retryAfterMs ?? 0, 1e3) + backoffDelay(attempt, policy.initialDelayMs, policy.maxDelayMs, random);
    default:
      return backoffDelay(attempt, policy.initialDelayMs, policy.maxDelayMs, random);
  }
}

// src/protocol.ts
var OPEN_TIMEOUT_MS = 1e4;
var JOIN_TIMEOUT_MS = 1e4;
var OFFER_TIMEOUT_MS = 1e4;

// src/quirks.ts
function engineOf(ua) {
  const ios = /\b(?:iPhone|iPad|iPod)\b.*? OS (\d+)[_.]/.exec(ua);
  if (ios) return { name: "webkit", major: Number(ios[1]) };
  const firefox = /\bFirefox\/(\d+)/.exec(ua);
  if (firefox) return { name: "firefox", major: Number(firefox[1]) };
  const chromium = /\b(?:Chrome|Chromium)\/(\d+)/.exec(ua);
  if (chromium) return { name: "chromium", major: Number(chromium[1]) };
  const safari = /\bVersion\/(\d+)[.\d]* .*Safari\//.exec(ua);
  if (safari) return { name: "webkit", major: Number(safari[1]) };
  return { name: "unknown", major: 0 };
}
function currentEngine() {
  return engineOf(userAgent());
}
function simulcastSupported() {
  if (!encodingParametersAvailable()) return false;
  const { name, major } = currentEngine();
  if (name === "firefox" && major < 110) return false;
  if (name === "webkit" && major > 0 && major < 15) return false;
  return true;
}
function simulcastTookEffect(transceiver, wanted) {
  try {
    const encodings = transceiver.sender.getParameters().encodings;
    return Array.isArray(encodings) && encodings.length >= wanted;
  } catch {
    return true;
  }
}
function isPlaybackBlocked(error) {
  return error?.name !== "AbortError";
}

// src/signaling.ts
var LATE_TICK_FACTOR = 1.5;
var MAX_BACKLOG = 64;
var SignalClosedError = class extends Error {
  constructor(info) {
    super(`signaling connection closed (${info.code})`);
    this.info = info;
    this.name = "SignalClosedError";
  }
  info;
};
var SignalingConnection = class {
  constructor(url, log) {
    this.url = url;
    this.log = log;
  }
  url;
  log;
  /** The connection ended without the client asking for it. Fires at most once. */
  onClose;
  /** Latest signaling round trip measured from `ping`/`pong`. */
  rttMs = null;
  ws;
  nextId = 1;
  opened = false;
  done = false;
  pending = /* @__PURE__ */ new Map();
  pingTimer;
  lastReceivedAt = 0;
  fatalError;
  kicked;
  failOpen;
  closeInfo;
  closeWaiters = [];
  listener;
  backlog = [];
  /**
   * Messages that are not a reply to a pending request. Messages that came
   * in before a listener was set are delivered when it is.
   */
  get onMessage() {
    return this.listener;
  }
  set onMessage(listener) {
    this.listener = listener;
    if (!listener) return;
    for (const m of this.backlog.splice(0)) listener(m);
  }
  /** `join` (always the first message) was sent on this connection. */
  get joinSent() {
    return this.nextId > 1;
  }
  /** True between a successful `open` and the close. */
  get isOpen() {
    return this.opened && !this.done;
  }
  /** Open the socket. Rejects with {@link SignalClosedError} or a `timeout` error. */
  open(timeoutMs) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(this.url);
      } catch (e) {
        this.done = true;
        this.log.debug("WebSocket constructor threw", e);
        reject(new SignalClosedError({ code: 1006, reason: "cannot open", local: true }));
        return;
      }
      this.ws = ws;
      const timer = setTimeout(() => {
        this.failOpen = void 0;
        this.close();
        reject(err("timeout", `the server did not accept the connection within ${timeoutMs} ms`));
      }, timeoutMs);
      this.failOpen = (e) => {
        clearTimeout(timer);
        reject(e);
      };
      ws.onopen = () => {
        clearTimeout(timer);
        this.failOpen = void 0;
        this.opened = true;
        this.lastReceivedAt = Date.now();
        resolve();
      };
      ws.onmessage = (ev) => this.handleFrame(ev.data);
      ws.onclose = (ev) => this.finish({ code: ev.code || 1006, reason: ev.reason ?? "" }, true);
      ws.onerror = () => void 0;
    });
  }
  /** Send a message. Returns the id it was given (ids increase per connection). */
  send(message) {
    const id = this.nextId++;
    if (!this.ws || !this.isOpen) return id;
    try {
      this.ws.send(JSON.stringify({ ...message, id }));
    } catch (e) {
      this.log.debug(`could not send ${message.type}`, e);
    }
    return id;
  }
  /**
   * Send a message and wait for the server message that carries its id in
   * `replyTo` (`joined`, `answer`, or an `error`). Rejects with
   * {@link SignalClosedError} when the connection ends first, or a `timeout` error.
   */
  request(message, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (!this.isOpen) {
        reject(new SignalClosedError(this.closeInfo ?? { code: 1006, reason: "not open", local: true }));
        return;
      }
      const id = this.send(message);
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(err("timeout", `no reply to ${message.type} within ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
    });
  }
  /**
   * Send `ping` every `intervalMs` and give up on the socket when nothing at
   * all arrived for twice that long (protocol section 5.1).
   *
   * "Nothing arrived" is only evidence while this timer runs on time. In a
   * background tab the browser throttles timers, and a frozen page runs none
   * at all: the clock then shows a long silence in which no ping was sent
   * and no pong could have been processed. So:
   *
   * - A tick that comes late never condemns the socket by the clock. It
   *   sends a ping as a probe; the socket is dead only if a later tick finds
   *   that probe unanswered after two intervals. The 2 x interval countdown
   *   for on-time ticks starts again from the late tick.
   * - While the page is hidden, on-time ticks allow three intervals instead
   *   of two (the server's own idle timeout), since timers there are
   *   aligned and budgeted by the browser.
   *
   * @param hidden - Whether the page is in the background; injectable for tests.
   */
  startKeepalive(intervalMs, hidden = pageHidden) {
    this.stopKeepalive();
    if (!(intervalMs > 0)) return;
    const started = Date.now();
    this.lastReceivedAt = started;
    let lastTickAt = started;
    let countFrom = started;
    let probeAt;
    this.pingTimer = setInterval(() => {
      const now2 = Date.now();
      const late = now2 - lastTickAt > intervalMs * LATE_TICK_FACTOR;
      lastTickAt = now2;
      let dead;
      if (late) {
        const unanswered = probeAt !== void 0 && this.lastReceivedAt < probeAt;
        dead = unanswered && probeAt !== void 0 && now2 - probeAt >= 2 * intervalMs;
        if (!unanswered) probeAt = now2;
        countFrom = now2;
      } else {
        probeAt = void 0;
        dead = now2 - Math.max(this.lastReceivedAt, countFrom) >= (hidden() ? 3 : 2) * intervalMs;
      }
      if (dead) {
        this.log.warn("signaling connection is silent, reconnecting");
        this.drop();
        return;
      }
      this.send({ type: "ping", ts: now2 });
    }, intervalMs);
  }
  /**
   * Send a `ping` right away, outside the schedule: when the page returns to
   * the foreground, so a socket that died meanwhile is noticed (and a live
   * one confirmed) without waiting for the next tick.
   */
  probe() {
    if (this.isOpen) this.send({ type: "ping", ts: Date.now() });
  }
  /** Resolve with the close details once the connection has ended, or `undefined` after `ms`. */
  waitClosed(ms) {
    if (this.closeInfo) return Promise.resolve(this.closeInfo);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(void 0), ms);
      this.closeWaiters.push((info) => {
        clearTimeout(timer);
        resolve(info);
      });
    });
  }
  /** Close on purpose. `onClose` is not called; pending requests are rejected. */
  close(code = 1e3) {
    const ws = this.ws;
    this.finish({ code: 1006, reason: "closed by client", local: true }, false);
    try {
      ws?.close(code);
    } catch {
    }
  }
  /**
   * Close and give the session up. `leave` goes out even while `joined` is
   * still on its way: the server handles messages in order, and without it
   * would hold the session for the resume window, visible to the others.
   */
  leave() {
    if (this.joinSent) this.send({ type: "leave" });
    this.close();
  }
  /** Treat the connection as dead (it may still look open) and report it through `onClose`. */
  drop() {
    const ws = this.ws;
    this.finish({ code: 1006, reason: "no response", local: true }, true);
    try {
      ws?.close();
    } catch {
    }
  }
  stopKeepalive() {
    if (this.pingTimer !== void 0) clearInterval(this.pingTimer);
    this.pingTimer = void 0;
  }
  handleFrame(data) {
    if (this.done || typeof data !== "string") return;
    let message;
    try {
      const parsed = JSON.parse(data);
      if (parsed === null || typeof parsed !== "object" || typeof parsed.type !== "string") return;
      message = parsed;
    } catch {
      this.log.debug("ignored a frame that is not JSON");
      return;
    }
    this.lastReceivedAt = Date.now();
    if (message.type === "pong") {
      const ts = message["ts"];
      if (typeof ts === "number") this.rttMs = Math.max(0, Date.now() - ts);
      return;
    }
    if (message.type === "error" && message["fatal"] === true) this.fatalError = message;
    if (message.type === "kicked" && typeof message["reason"] === "string") {
      const text = message["message"];
      this.kicked = typeof text === "string" ? { reason: message["reason"], message: text } : { reason: message["reason"] };
    }
    const replyTo = message.replyTo;
    if (typeof replyTo === "number") {
      const pending = this.pending.get(replyTo);
      if (pending) {
        this.pending.delete(replyTo);
        clearTimeout(pending.timer);
        pending.resolve(message);
        return;
      }
    }
    if (this.listener) this.listener(message);
    else if (this.backlog.length < MAX_BACKLOG) this.backlog.push(message);
  }
  finish(base, notify) {
    if (this.done) return;
    this.done = true;
    this.stopKeepalive();
    const info = { ...base };
    if (this.fatalError) info.fatalError = this.fatalError;
    if (this.kicked) info.kicked = this.kicked;
    this.closeInfo = info;
    const ws = this.ws;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
    }
    const closed = new SignalClosedError(info);
    this.failOpen?.(closed);
    this.failOpen = void 0;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(closed);
    }
    this.pending.clear();
    for (const w of this.closeWaiters.splice(0)) w(info);
    if (notify) this.onClose?.(info);
  }
};

// src/simulcast.ts
var TWO_LAYERS_MIN_SIDE = 270;
var THREE_LAYERS_MIN_SIDE = 540;
var LOWEST_LAYER_MAX_FRAMERATE = 15;
var THREE = [
  { rid: "q", scale: 4 },
  { rid: "h", scale: 2 },
  { rid: "f", scale: 1 }
];
var TWO = [
  { rid: "h", scale: 2 },
  { rid: "f", scale: 1 }
];
function layerCount(width, height) {
  const side = Math.min(width, height);
  if (!(side > 0)) return 3;
  if (side < TWO_LAYERS_MIN_SIDE) return 1;
  return side < THREE_LAYERS_MIN_SIDE ? 2 : 3;
}
function splitBitrate(total, count = 3) {
  const sum = Math.max(count, Math.floor(total));
  if (count === 1) return [sum];
  if (count === 2) {
    const h2 = Math.max(1, Math.floor(sum / 4));
    return [h2, sum - h2];
  }
  const q = Math.max(1, Math.floor(sum / 15));
  const h = Math.max(1, Math.floor(sum * 3 / 15));
  return [q, h, sum - q - h];
}
function even(n) {
  return Math.max(2, Math.floor(n / 2) * 2);
}
function simulcastPlan(width, height, total) {
  const count = layerCount(width, height);
  if (count === 1) return void 0;
  const planned = count === 2 ? TWO : THREE;
  const bitrates = splitBitrate(total, count);
  const known = width > 0 && height > 0;
  const encodings = planned.map((layer, i) => {
    const encoding = { rid: layer.rid, maxBitrate: bitrates[i] ?? 0 };
    if (layer.scale !== 1) encoding.scaleResolutionDownBy = layer.scale;
    if (i === 0) encoding.maxFramerate = LOWEST_LAYER_MAX_FRAMERATE;
    return encoding;
  });
  const layers = planned.map(
    (layer) => (
      // Intended sizes, not measured ones: capture size over the scale, rounded down to even.
      known ? { rid: layer.rid, width: even(width / layer.scale), height: even(height / layer.scale) } : { rid: layer.rid }
    )
  );
  return { encodings, layers };
}
function parseLayers(raw) {
  if (!Array.isArray(raw)) return void 0;
  const out = [];
  for (const item of raw) {
    const l = item;
    if (!l || l.rid !== "q" && l.rid !== "h" && l.rid !== "f") continue;
    const size = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
    out.push({ rid: l.rid, ...size(l.width) ? { width: l.width } : {}, ...size(l.height) ? { height: l.height } : {} });
  }
  return out.length > 0 ? out : void 0;
}
function toQuality(raw) {
  return raw === "low" || raw === "medium" || raw === "high" ? raw : "auto";
}
var RANK = { low: 0, medium: 1, high: 2, auto: 2 };
function lowerQuality(a, b) {
  return RANK[b] < RANK[a] ? b : a;
}

// src/stats.ts
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : void 0;
function entries(report) {
  const out = [];
  report.forEach((value) => {
    if (value !== null && typeof value === "object") out.push(value);
  });
  return out;
}
function selectedPair(all) {
  const byId = new Map(all.map((s) => [s["id"], s]));
  const transport = all.find((s) => s["type"] === "transport" && typeof s["selectedCandidatePairId"] === "string");
  const viaTransport = transport ? byId.get(transport["selectedCandidatePairId"]) : void 0;
  if (viaTransport) return viaTransport;
  const pairs = all.filter((s) => s["type"] === "candidate-pair");
  return pairs.find((p) => p["selected"] === true) ?? pairs.find((p) => p["nominated"] === true && p["state"] === "succeeded") ?? void 0;
}
function connectionType(all, pair) {
  if (!pair) return null;
  const local = all.find((s) => s["id"] === pair["localCandidateId"]);
  if (!local) return null;
  if (local["candidateType"] === "relay") return "relay";
  const protocol = typeof local["protocol"] === "string" ? local["protocol"].toLowerCase() : "";
  return protocol === "tcp" ? "tcp" : "udp";
}
function normalizeStats(report, previous, now2 = Date.now()) {
  const all = entries(report);
  const pair = selectedPair(all);
  const sample = {
    timestamp: now2,
    bytesSent: 0,
    bytesReceived: 0,
    packetsSent: 0,
    packetsReceived: 0,
    lostInbound: 0,
    lostOutbound: 0
  };
  let remoteRtt;
  let fractionLost;
  for (const s of all) {
    switch (s["type"]) {
      case "outbound-rtp":
        sample.bytesSent += num(s["bytesSent"]) ?? 0;
        sample.packetsSent += num(s["packetsSent"]) ?? 0;
        break;
      case "inbound-rtp":
        sample.bytesReceived += num(s["bytesReceived"]) ?? 0;
        sample.packetsReceived += num(s["packetsReceived"]) ?? 0;
        sample.lostInbound += Math.max(0, num(s["packetsLost"]) ?? 0);
        break;
      case "remote-inbound-rtp": {
        sample.lostOutbound += Math.max(0, num(s["packetsLost"]) ?? 0);
        const rtt = num(s["roundTripTime"]);
        if (rtt !== void 0) remoteRtt = Math.max(remoteRtt ?? 0, rtt);
        const fl = num(s["fractionLost"]);
        if (fl !== void 0) fractionLost = Math.max(fractionLost ?? 0, fl);
        break;
      }
    }
  }
  const pairRtt = pair ? num(pair["currentRoundTripTime"]) : void 0;
  const rttSeconds = pairRtt ?? remoteRtt;
  let bitrateUp = 0;
  let bitrateDown = 0;
  let lossIn;
  let lossOut = fractionLost;
  const dt = previous ? now2 - previous.timestamp : 0;
  if (previous && dt > 0) {
    bitrateUp = Math.max(0, Math.round((sample.bytesSent - previous.bytesSent) * 8e3 / dt));
    bitrateDown = Math.max(0, Math.round((sample.bytesReceived - previous.bytesReceived) * 8e3 / dt));
    const lost = sample.lostInbound - previous.lostInbound;
    const received = sample.packetsReceived - previous.packetsReceived;
    if (lost >= 0 && received >= 0 && lost + received > 0) lossIn = lost / (lost + received);
    if (lossOut === void 0) {
      const lostOut = sample.lostOutbound - previous.lostOutbound;
      const sent = sample.packetsSent - previous.packetsSent;
      if (lostOut >= 0 && sent > 0) lossOut = Math.min(1, lostOut / sent);
    }
  }
  const packetLoss = lossIn === void 0 && lossOut === void 0 ? null : Math.min(1, Math.max(lossIn ?? 0, lossOut ?? 0));
  return {
    sample,
    stats: {
      rttMs: rttSeconds === void 0 ? null : Math.round(rttSeconds * 1e3 * 10) / 10,
      packetLoss,
      bitrateUp,
      bitrateDown,
      connectionType: connectionType(all, pair),
      timestamp: now2
    }
  };
}
function qualityOf(stats) {
  const rtt = stats.rttMs ?? 0;
  const loss = stats.packetLoss ?? 0;
  if (rtt > 400 || loss > 0.05) return "poor";
  if (rtt > 150 || loss > 0.01) return "good";
  return "excellent";
}

// src/render.ts
var BLUR_FILTER = "blur(24px)";
var PLACEHOLDER_FILTER = "brightness(0)";
var FILTERS = { blur: BLUR_FILTER, placeholder: PLACEHOLDER_FILTER };
function createTarget(kind) {
  return document.createElement(kind);
}
function bindMedia(el, media, local) {
  el.autoplay = true;
  el.playsInline = true;
  el.setAttribute?.("playsinline", "");
  if (local) el.muted = true;
  const current = el.srcObject;
  if (typeof MediaStream !== "undefined" && current instanceof MediaStream) {
    for (const t of current.getTracks()) {
      if (t.kind === media.kind && t !== media) current.removeTrack(t);
    }
    if (!current.getTracks().includes(media)) current.addTrack(media);
  } else {
    el.srcObject = new MediaStream([media]);
  }
}
function unbindMedia(el, media) {
  const stream = el.srcObject;
  if (typeof MediaStream !== "undefined" && stream instanceof MediaStream) {
    stream.removeTrack(media);
    if (stream.getTracks().length === 0) el.srcObject = null;
  } else {
    el.srcObject = null;
  }
}
function swapMedia(el, old, next) {
  const stream = el.srcObject;
  if (typeof MediaStream !== "undefined" && stream instanceof MediaStream) {
    stream.removeTrack(old);
    stream.addTrack(next);
  } else {
    el.srcObject = new MediaStream([next]);
  }
}
function startPlayback(el, blocked) {
  let playing;
  try {
    playing = el.play?.();
  } catch (e) {
    playing = Promise.reject(e);
  }
  if (!playing || typeof playing.catch !== "function") return;
  playing.catch((e) => {
    if (isPlaybackBlocked(e)) blocked(e);
  });
}
function paint(el, cover, saved) {
  if (cover === "none") {
    unpaint(el, saved);
    return;
  }
  if (!el.style) return;
  const ours = el.style.filter === BLUR_FILTER || el.style.filter === PLACEHOLDER_FILTER;
  if (!saved.has(el)) saved.set(el, el.style.filter ?? "");
  else if (!ours) return;
  el.style.filter = FILTERS[cover];
}
function unpaint(el, saved) {
  const before = saved.get(el);
  if (before === void 0) return;
  saved.delete(el);
  if (el.style && (el.style.filter === BLUR_FILTER || el.style.filter === PLACEHOLDER_FILTER)) el.style.filter = before;
}

// src/track.ts
var renderedBy = /* @__PURE__ */ new WeakMap();
var TrackImpl = class {
  /** @internal */
  constructor(sid, kind, source, mediaStreamTrack, local, host) {
    this.sid = sid;
    this.kind = kind;
    this.source = source;
    this.local = local;
    this.host = host;
    this.media = mediaStreamTrack;
  }
  sid;
  kind;
  source;
  local;
  host;
  elements = [];
  // What each element looked like before the SDK covered it (render.ts).
  savedFilter = /* @__PURE__ */ new Map();
  cover = "none";
  media;
  get mediaStreamTrack() {
    return this.media;
  }
  get attachedElements() {
    return this.elements.slice();
  }
  attach(element) {
    const el = element ?? createTarget(this.kind === "audio" ? "audio" : "video");
    if (this.elements.includes(el)) return el;
    const previous = renderedBy.get(el)?.[this.kind];
    if (previous && previous !== this) previous.detach(el);
    try {
      bindMedia(el, this.media, this.local);
      this.elements.push(el);
      this.own(el);
      this.paint(el);
      this.notify("elementAttached", el);
      this.play(el);
    } catch {
    }
    return el;
  }
  detach(element) {
    const targets = element ? this.elements.filter((e) => e === element) : this.elements.slice();
    for (const el of targets) {
      try {
        this.unpaint(el);
        unbindMedia(el, this.media);
      } catch {
      }
      const i = this.elements.indexOf(el);
      if (i >= 0) this.elements.splice(i, 1);
      this.disown(el);
      this.notify("elementDetached", el);
    }
    return targets;
  }
  /** @internal Blur, black out or uncover every attached element (and elements attached later). */
  _setCover(cover) {
    if (this.cover === cover) return;
    this.cover = cover;
    for (const el of this.elements) this.paint(el);
  }
  /** @internal */
  get _cover() {
    return this.cover;
  }
  /**
   * @internal Hand the attached elements to the track that replaces this one
   * after a rejoin (same media, new sid), so a self-view keeps rendering.
   */
  _releaseElements() {
    const els = this.elements.splice(0);
    for (const el of els) {
      this.unpaint(el);
      this.disown(el);
    }
    return els;
  }
  /** @internal Counterpart of {@link _releaseElements}; `srcObject` is already in place. */
  _adoptElements(els) {
    for (const el of els) {
      if (this.elements.includes(el)) continue;
      const holder = renderedBy.get(el)?.[this.kind];
      if (holder && holder !== this) continue;
      this.elements.push(el);
      this.own(el);
      this.paint(el);
    }
  }
  /**
   * @internal Capture was restarted: render the new browser track in every
   * attached element, in place of the old one.
   */
  _replaceMedia(next) {
    const old = this.media;
    if (old === next) return;
    this.media = next;
    for (const el of this.elements) {
      try {
        swapMedia(el, old, next);
        this.play(el);
      } catch {
      }
    }
  }
  /** Start playback and report a refusal. Autoplay may be blocked until a user gesture. */
  play(el) {
    startPlayback(el, (e) => {
      if (!this.elements.includes(el)) return;
      try {
        this.host?.playbackBlocked(this, el, e);
      } catch {
      }
    });
  }
  notify(what, el) {
    try {
      this.host?.[what](this, el);
    } catch {
    }
  }
  own(el) {
    const byKind = renderedBy.get(el) ?? {};
    byKind[this.kind] = this;
    renderedBy.set(el, byKind);
  }
  disown(el) {
    const byKind = renderedBy.get(el);
    if (byKind?.[this.kind] === this) delete byKind[this.kind];
  }
  /** Show the current cover on `el`. */
  paint(el) {
    paint(el, this.cover, this.savedFilter);
  }
  unpaint(el) {
    unpaint(el, this.savedFilter);
  }
};
var TrackPublicationImpl = class {
  /** @internal */
  constructor(sid, kind, source) {
    this.sid = sid;
    this.kind = kind;
    this.source = source;
  }
  sid;
  kind;
  source;
  /** @internal */
  _muted = false;
  /** @internal */
  _moderation = "off";
  /** @internal Action in force while flagged. */
  _moderationAction;
  /** @internal Simulcast layers, lowest first; `undefined` for a single encoding. */
  _layers;
  /**
   * @internal Fail mode a `trackModerationStatus` gave for this track while it
   * is `unavailable`; `undefined` when the room's applies.
   */
  _failMode;
  /** @internal The reason that came with `_failMode`, when the server gave one. */
  _failReason;
  /** @internal Set exactly while `_moderation` is `paused`. */
  _moderationPause;
  get muted() {
    return this._muted;
  }
  get moderation() {
    return this._moderation;
  }
  get moderationPause() {
    return this._moderationPause;
  }
  get layers() {
    return this._layers;
  }
  /**
   * @internal What belongs over the track's elements (protocol section 4.8):
   * a blur while flagged with action `blur`; a placeholder while the server
   * withholds the track, which it does for a flag with action `block` and for
   * a track that is not analysed under fail mode `closed`.
   */
  _wantedCover(roomFailMode) {
    if (this.kind !== "video") return "none";
    if (this._moderation === "flagged") {
      return this._moderationAction === "blur" ? "blur" : this._moderationAction === "block" ? "placeholder" : "none";
    }
    if (this._moderation === "unavailable") return (this._failMode ?? roomFailMode) === "closed" ? "placeholder" : "none";
    return "none";
  }
};
var LocalTrackPublicationImpl = class extends TrackPublicationImpl {
  /** @internal */
  constructor(sid, kind, source, track) {
    super(sid, kind, source);
    this.track = track;
  }
  track;
  /** @internal */
  _mutedByServer = false;
  /** @internal */
  _mutedByPublisher = false;
  get mutedByServer() {
    return this._mutedByServer;
  }
  get mutedByPublisher() {
    return this._mutedByPublisher;
  }
};
var RemoteTrackPublicationImpl = class extends TrackPublicationImpl {
  /** @internal */
  constructor(sid, kind, source, host) {
    super(sid, kind, source);
    this.host = host;
  }
  host;
  /** @internal */
  _track;
  /** @internal */
  _subscribed = false;
  /** @internal Set when the publication went away; calls on it then fail. */
  _gone;
  /** @internal The server is not sending the track (downlink too small). */
  _paused = false;
  /** @internal What the application asked for. */
  _quality = "auto";
  /** @internal What the application asked for. */
  _priority = 0;
  /** @internal Adaptive stream: an element is on screen. `undefined` when it has no say. */
  _autoVisible;
  /** @internal Adaptive stream: quality the rendered size calls for. */
  _autoQuality;
  get subscribed() {
    return this._subscribed;
  }
  get track() {
    return this._track;
  }
  get paused() {
    return this._paused;
  }
  get quality() {
    return this._quality;
  }
  get priority() {
    return this._priority;
  }
  subscribe() {
    return this.host.subscribe(this);
  }
  unsubscribe() {
    return this.host.unsubscribe(this);
  }
  setQuality(quality) {
    const next = toQuality(quality);
    if (next === this._quality) return;
    this._quality = next;
    try {
      this.host.qualityChanged(this);
    } catch {
    }
  }
  setPriority(priority) {
    const next = typeof priority === "number" && Number.isFinite(priority) ? priority : 0;
    if (next === this._priority) return;
    this._priority = next;
    try {
      this.host.priorityChanged(this);
    } catch {
    }
  }
};

// src/version.ts
var SDK_VERSION = "0.1.0-beta.4";

// src/room.ts
var OPERATION_TIMEOUT_MS = 15e3;
var QUALITY_INTERVAL_MS = 5e3;
var ICE_DISCONNECTED_GRACE_MS = 3e3;
var SOURCES = ["camera", "microphone", "screen"];
var MUTED_GRACE_MS = 1500;
var FOREGROUND_SETTLE_MS = 2e3;
var RESTART_MIN_INTERVAL_MS = 5e3;
var RESTART_WINDOW_MS = 6e4;
var RESTART_MAX = 3;
var MAX_UNCONFIRMED = 32;
var MAX_EARLY_STATUS = 16;
function nodeUnavailable(f) {
  const c = f.closeCode;
  if (tokenInUse(f)) return false;
  return c === void 0 || c === 1001 || c === 1006 || c === 1011 || c === 1012 || c === 1013 || c === 4002 || c === 4503;
}
function tokenInUse(f) {
  return f.closeCode === 4503 && f.error.reason === "token_in_use";
}
var TOKEN_IN_USE_RETRIES = 3;
var TOKEN_IN_USE_WAIT_MS = 5e3;
var MOVE_AFTER_FAILURES = 3;
var JoinFailure = class {
  constructor(error, closeCode, retryAfterMs) {
    this.error = error;
    this.closeCode = closeCode;
    this.retryAfterMs = retryAfterMs;
  }
  error;
  closeCode;
  retryAfterMs;
};
var LEFT_DURING_RECONNECT = "reconnect";
var STALE = err("aborted", "negotiation was superseded");
function closeCodeForWire(code) {
  switch (code) {
    case "invalid_request":
      return 4400;
    case "unauthorized":
    case "token_expired":
    case "region_mismatch":
      return 4401;
    // Only fatal errors come here; a fatal `forbidden` is a refused join.
    case "forbidden":
    case "account_suspended":
    case "banned":
    case "limit_exceeded":
      return 4403;
    case "rate_limited":
      return 4429;
    case "region_at_capacity":
      return 4503;
    default:
      return 1011;
  }
}
function clientInfo() {
  const info = { sdk: SDK_NAME, version: SDK_VERSION };
  const platform = clientPlatform();
  if (platform) info.platform = platform;
  return info;
}
function isJoined(m) {
  const j = m;
  return m.type === "joined" && typeof j.participant?.sid === "string" && typeof j.participant.identity === "string" && typeof j.room?.sid === "string" && Array.isArray(j.participants);
}
function permissionsOf(j) {
  const g = j.participant.grants ?? { publish: true, subscribe: true, sources: SOURCES };
  return {
    canPublish: g.publish !== false,
    canSubscribe: g.subscribe !== false,
    sources: Array.isArray(g.sources) ? g.sources.filter((s) => SOURCES.includes(s)) : SOURCES.slice(),
    // Only a session the server offered messages to may send them (as the Go and Python SDKs).
    canSendMessages: !!j.data && g.message !== false
  };
}
function isWireTrack(t) {
  const w = t;
  return !!w && typeof w.sid === "string" && (w.kind === "audio" || w.kind === "video") && typeof w.source === "string" && SOURCES.includes(w.source);
}
function moderationAction(raw) {
  return raw === "blur" || raw === "block" || raw === "disconnect" ? raw : "notify";
}
function moderationState(raw) {
  return raw === "clear" || raw === "flagged" || raw === "unavailable" || raw === "paused" ? raw : "off";
}
function moderationPauseOf(reason, resumesAt) {
  const r = typeof reason === "string" ? reason : "";
  if (typeof resumesAt !== "string" || resumesAt === "") return { reason: r };
  const at = new Date(resumesAt);
  return Number.isNaN(at.getTime()) ? { reason: r } : { reason: r, resumesAt: at };
}
function failModeOf(raw) {
  return raw === "closed" ? "closed" : "open";
}
function moderationStatusOf(available, failMode, processedIn) {
  const mode = failModeOf(failMode);
  return typeof processedIn === "string" && processedIn !== "" ? { available, failMode: mode, processedIn } : { available, failMode: mode };
}
var RoomImpl = class _RoomImpl {
  constructor(token, claims, endpoints, options, log) {
    this.token = token;
    this.claims = claims;
    this.options = options;
    this.log = log;
    this.endpoints = endpoints.length > 0 ? endpoints : [{ url: regionUrl(claims.region), via: "home" }];
    this.endpoint = this.endpoints[0];
    this.url = this.endpoint.url;
    this.info = connectionInfoOf(this.endpoint);
    this._region = claims.region;
    this._name = claims.room ?? "";
    this.autoSubscribe = options.autoSubscribe !== false;
    this.autoBlur = options.moderation?.autoBlur !== false;
    this.policy = resolvePolicy(options.reconnect);
    this.getToken = typeof options.getToken === "function" ? options.getToken : void 0;
    this.rtcUrl = options.rtcUrl;
    this.emitter = new Emitter(log);
    if (options.messages === true) {
      this.messages = new MessageConnection(log, {
        message: (m) => {
          const participant = m.from ? this.bySid.get(m.from.sid) : void 0;
          this.emitter.emit("message", participant ? { ...m, participant } : m);
        },
        state: (state, lost) => this.emitter.emit("messagesState", lost ? { state, lost: true } : { state }),
        hidden: () => this.pageHidden()
      });
    }
    this.negotiator = new Negotiator(
      (iceRestart) => this.performOffer(iceRestart),
      () => this._state === "connected" && !!this.pc && !!this.signal?.isOpen
    );
  }
  token;
  claims;
  options;
  log;
  /** Join the room named in the token. */
  static async connect(token, options = {}) {
    const log = createLogger(options?.logLevel ?? "warn");
    if (!webrtcAvailable()) {
      throw err("unsupported_browser", "this browser lacks WebSocket or WebRTC support");
    }
    const claims = decodeToken(token);
    const endpoints = await _RoomImpl.endpointsFor(claims, options ?? {}, void 0);
    if (options?.signal?.aborted) throw err("aborted", "connect was aborted");
    const room = new _RoomImpl(token, claims, endpoints, options ?? {}, log);
    await room.start();
    return room;
  }
  /**
   * Where to connect for `claims`, best first, ending with the region's URL:
   * an explicit `rtcUrl`, the region's URL alone (`edge: "off"`), or the
   * region's edges (then its cores as a cover) by measurement.
   */
  static async endpointsFor(claims, options, exclude) {
    if (options.rtcUrl !== void 0 && options.rtcUrl !== "") return [{ url: resolveUrl(claims, options.rtcUrl), via: "home" }];
    const homeUrl = regionUrl(claims.region);
    if (options.edge === "off") return [{ url: homeUrl, via: "home" }];
    return chooseEndpoint(claims.region, {
      homeUrl,
      ...claims.room !== void 0 ? { room: claims.room } : {},
      ...options.apiUrl !== void 0 ? { apiUrl: options.apiUrl } : {},
      ...exclude !== void 0 ? { exclude: [exclude] } : {},
      ...options.signal ? { signal: options.signal } : {}
    });
  }
  localParticipant;
  _name = "";
  _sid = "";
  _region;
  _state = "connecting";
  _moderationStatus = { available: true, failMode: "open" };
  moderationEnabled = false;
  unmoderated;
  /** Status of tracks of our own that arrived before the answer named them. */
  earlyStatus = /* @__PURE__ */ new Map();
  /**
   * `trackMuted {by: "server"}` for tracks of our own that arrived before the
   * answer named them: the server tells a new publication of a muted source
   * right after the answer, while the answer is still being applied.
   */
  earlyMute = /* @__PURE__ */ new Map();
  participants = /* @__PURE__ */ new Map();
  bySid = /* @__PURE__ */ new Map();
  emitter;
  /** Only with `messages: true`; see messages.ts. */
  messages;
  autoSubscribe;
  autoBlur;
  policy;
  getToken;
  rtcUrl;
  /** Where to try, best first; the home is last. */
  endpoints;
  endpoint;
  info;
  url;
  signal;
  /** A connection that is still opening or joining, so it can be cancelled. */
  connecting;
  pc;
  negotiator;
  resumeToken = "";
  resumeWindowMs = 6e4;
  /** When the connection the reconnect loop is replacing was lost. */
  droppedAt = 0;
  wireLimits = {
    maxPublishTracks: 0,
    maxSubscribeTracks: 0,
    maxParticipants: 0,
    maxCameraBitrate: 0,
    maxScreenBitrate: 0,
    maxMessageBytes: 65536
  };
  /** The limits the last `joined` carried, as the public {@link RoomImpl.limits} returns them. */
  _limits;
  pubSlots = [];
  subSlots = /* @__PURE__ */ new Map();
  // Transceivers made inactive whose mid the server has not seen inactive yet.
  // They join the idle pool only after an offer told the server; reusing one
  // earlier would keep the old track sid alive on the server.
  releasing = /* @__PURE__ */ new Map();
  // Separate pools: a mid that received must never be reused for sending.
  idleSend = { audio: [], video: [] };
  idleRecv = { audio: [], video: [] };
  pendingCandidates = [];
  pendingMutes = /* @__PURE__ */ new Map();
  /** Rids of transceivers created with simulcast encodings, e.g. `q,h,f`. A mid never changes its set of encodings. */
  simulcastSenders = /* @__PURE__ */ new WeakMap();
  /** Ids of `subscriptionQuality` messages; an error reply to one is not news. */
  pendingQuality = /* @__PURE__ */ new Set();
  /** Order of `subscriptions` in the last offer: the server's bandwidth priority. */
  offeredOrder = "";
  /** Tracks that were paused when the session was resumed and that the server has not confirmed yet. */
  pauseUnconfirmed = /* @__PURE__ */ new Set();
  adaptive;
  /** Elements the browser refused to play. */
  blocked = /* @__PURE__ */ new Map();
  unlisten = [];
  /** `pagehide` was seen without a `pageshow` since. */
  pageHid = false;
  foregroundAt = 0;
  trackHost = {
    elementAttached: (track, element) => {
      const pub = this.remoteVideoOf(track);
      if (pub) this.adaptive?.observe(pub, element);
    },
    elementDetached: (track, element) => {
      if (this.blocked.get(element) === track) this.blocked.delete(element);
      this.adaptive?.unobserve(element);
    },
    playbackBlocked: (track, element, error) => {
      if (this._state === "disconnected" || this.blocked.has(element)) return;
      this.blocked.set(element, track);
      this.emitter.emit("playbackBlocked", { element, track, error });
    }
  };
  loopId = 0;
  restartTimer;
  iceTimer;
  monitorTimer;
  lastSample;
  // --- public surface ------------------------------------------------------
  get name() {
    return this._name;
  }
  get sid() {
    return this._sid;
  }
  get region() {
    return this._region;
  }
  get connectionInfo() {
    return this.info;
  }
  setEndpoint(e) {
    this.endpoint = e;
    this.url = e.url;
    this.info = connectionInfoOf(e);
  }
  get state() {
    return this._state;
  }
  get remoteParticipants() {
    return this.participants;
  }
  get moderationStatus() {
    return this._moderationStatus;
  }
  /** Whether video the local participant publishes is being analysed right now. */
  get videoModerated() {
    return this.moderationEnabled && this._moderationStatus.available;
  }
  /** Why video the project wanted moderated is not (`joined.moderation.unmoderatedReason`). */
  get unmoderatedReason() {
    return this.unmoderated;
  }
  get playbackBlockedElements() {
    return [...this.blocked.keys()];
  }
  get messagesState() {
    return this.messages?.state ?? "off";
  }
  get limits() {
    return this._limits;
  }
  async sendMessage(payload, options) {
    if (!this.messages) throw err("not_connected", "connect with { messages: true } to use messages", { retryable: false });
    return this.messages.send(payload, options);
  }
  async resumePlayback() {
    const attempts = [...this.blocked.keys()].map((element) => {
      try {
        return Promise.resolve(element.play()).then(() => {
          this.blocked.delete(element);
        }, noop);
      } catch {
        return Promise.resolve();
      }
    });
    await Promise.all(attempts);
  }
  autoPrioritizeVisible(options = {}) {
    this.stopAdaptive();
    if (this._state === "disconnected") return noop;
    if (!AdaptiveStream.supported()) {
      this.log.warn("adaptive stream needs IntersectionObserver; it stays off");
      return noop;
    }
    let adaptive;
    try {
      adaptive = new AdaptiveStream(options ?? {}, (pub, state) => this.applyAdaptive(pub, state));
    } catch (e) {
      this.log.warn("adaptive stream could not start", e);
      return noop;
    }
    this.adaptive = adaptive;
    for (const slot of this.subSlots.values()) {
      const track = slot.publication._track;
      if (!track || track.kind !== "video") continue;
      for (const element of track.attachedElements) adaptive.observe(slot.publication, element);
    }
    return () => {
      if (this.adaptive === adaptive) this.stopAdaptive();
    };
  }
  on(event, listener) {
    this.emitter.on(event, listener);
    return this;
  }
  off(event, listener) {
    this.emitter.off(event, listener);
    return this;
  }
  once(event, listener) {
    this.emitter.once(event, listener);
    return this;
  }
  async getStats() {
    const pc = this.pc;
    if (this._state !== "connected" || !pc) throw err("not_connected", "the room is not connected");
    return this.sampleStats(pc);
  }
  async disconnect() {
    try {
      if (this._state === "disconnected") return;
      if (this.signal?.isOpen) this.signal.send({ type: "leave" });
      else this.releaseHeldSession();
      this.finalize("client_initiated");
    } catch (e) {
      this.log.error("disconnect failed", e);
    }
  }
  /**
   * `disconnect()` while reconnecting, with no socket that has sent `join`:
   * nothing to say `leave` on, and the server would hold the session for the
   * rest of the resume window, a ghost to the others. Resume it on a
   * socket of its own only to leave it. Best effort: nothing waits for it.
   */
  releaseHeldSession() {
    if (this._state !== "reconnecting" || this.resumeToken === "" || !this.localParticipant) return;
    if (this.connecting?.joinSent) return;
    if (Date.now() - this.droppedAt >= this.resumeWindowMs) return;
    const resume = { participantSid: this.localParticipant.sid, resumeToken: this.resumeToken };
    const token = this.token;
    const signal = new SignalingConnection(this.url, this.log);
    signal.open(OPEN_TIMEOUT_MS).then(() => {
      signal.send({ type: "join", token, resume, client: clientInfo() });
      signal.leave();
    }, noop);
  }
  // --- connecting ----------------------------------------------------------
  async start() {
    const abort = this.options.signal;
    let onAbort;
    const aborted = new Promise((_, reject) => {
      if (!abort) return;
      onAbort = () => {
        this.connecting?.leave();
        reject(err("aborted", "connect was aborted"));
      };
      abort.addEventListener("abort", onAbort, { once: true });
    });
    aborted.catch(noop);
    try {
      let inUse = 0;
      for (let i = 0; ; ) {
        const endpoint = this.endpoints[i];
        this.setEndpoint(endpoint);
        const attempt = this.openAndJoin(this.token, void 0);
        attempt.catch(noop);
        try {
          const { signal, joined } = await Promise.race([attempt, aborted]);
          if (abort?.aborted) {
            signal.leave();
            throw err("aborted", "connect was aborted");
          }
          this.adopt(signal, joined, false, true);
          return;
        } catch (e) {
          if (abort?.aborted || !(e instanceof JoinFailure)) throw e;
          if (tokenInUse(e) && this.policy && inUse < TOKEN_IN_USE_RETRIES) {
            inUse++;
            const waitMs = e.retryAfterMs !== void 0 && e.retryAfterMs > 0 ? e.retryAfterMs : TOKEN_IN_USE_WAIT_MS;
            this.log.info(`the token is still in use, trying again in ${waitMs} ms`);
            await Promise.race([sleep(waitMs), aborted]);
            continue;
          }
          if (!nodeUnavailable(e) || i + 1 >= this.endpoints.length) throw e;
          this.log.info(`${endpoint.url} is unavailable, trying the next endpoint`, e.error);
          i++;
        }
      }
    } catch (e) {
      this._state = "disconnected";
      if (abort?.aborted) throw err("aborted", "connect was aborted");
      throw e instanceof JoinFailure ? e.error : toError(e, "connection_failed");
    } finally {
      if (abort && onAbort) abort.removeEventListener("abort", onAbort);
    }
  }
  /** Open a socket and join. Rejects with a {@link JoinFailure}. */
  async openAndJoin(token, resume) {
    const signal = new SignalingConnection(this.url, this.log);
    this.connecting = signal;
    try {
      try {
        await signal.open(OPEN_TIMEOUT_MS);
      } catch (e) {
        throw this.joinFailure(e, "the server could not be reached");
      }
      this.log.debug(resume ? "joining (resume)" : "joining", { url: this.url });
      let reply;
      try {
        reply = await signal.request(
          { type: "join", token, ...resume ? { resume } : {}, client: clientInfo() },
          JOIN_TIMEOUT_MS
        );
      } catch (e) {
        if (!resume && !(e instanceof SignalClosedError)) signal.leave();
        throw this.joinFailure(e, "the connection closed before the room was joined");
      }
      if (reply.type === "error") {
        const wire = reply;
        const info = await signal.waitClosed(1e3);
        const error = fromWireError(wire);
        throw new JoinFailure(error, info && !info.local ? info.code : closeCodeForWire(wire.code), error.retryAfterMs);
      }
      if (!isJoined(reply)) {
        throw new JoinFailure(err("internal", "unexpected reply to join", { retryable: false }), 4400);
      }
      return { signal, joined: reply };
    } catch (e) {
      signal.close();
      throw e;
    } finally {
      if (this.connecting === signal) this.connecting = void 0;
    }
  }
  joinFailure(e, message) {
    if (e instanceof JoinFailure) return e;
    if (e instanceof SignalClosedError) {
      const info = e.info;
      if (info.fatalError) {
        const error = fromWireError(info.fatalError);
        return new JoinFailure(error, info.local ? closeCodeForWire(info.fatalError.code) : info.code, error.retryAfterMs);
      }
      if (info.local) return new JoinFailure(err("connection_failed", message), void 0);
      return new JoinFailure(err(codeForClose(info.code), `${message} (close code ${info.code})`), info.code);
    }
    return new JoinFailure(toError(e, "connection_failed", message), void 0);
  }
  /** Make `signal` the room's connection and apply what `joined` says. */
  adopt(signal, joined, askedResume, initial) {
    this.signal = signal;
    this.resumeToken = typeof joined.resumeToken === "string" ? joined.resumeToken : "";
    if (typeof joined.resumeWindowMs === "number") this.resumeWindowMs = joined.resumeWindowMs;
    if (joined.limits) {
      this.wireLimits = { ...this.wireLimits, ...joined.limits };
      this._limits = Object.freeze({ ...joined.limits });
    }
    this.pendingMutes.clear();
    this.pendingQuality.clear();
    signal.onClose = (info) => this.handleSignalClose(signal, info);
    signal.startKeepalive(joined.pingIntervalMs, () => this.pageHidden());
    const before = this._moderationStatus;
    const mod = joined.moderation ?? { enabled: false, available: true, failMode: "open" };
    this.moderationEnabled = mod.enabled === true;
    this.unmoderated = !this.moderationEnabled && typeof mod.unmoderatedReason === "string" && mod.unmoderatedReason !== "" ? mod.unmoderatedReason : void 0;
    this._moderationStatus = moderationStatusOf(mod.available !== false, mod.failMode, mod.processedIn);
    this.earlyStatus.clear();
    this.earlyMute.clear();
    const resumed = askedResume && joined.resumed === true && !!this.pc && joined.participant.sid === this.localParticipant?.sid;
    this._state = "connected";
    if (resumed) this.applyResumed(joined);
    else this.applyFresh(joined);
    if (this.ended()) {
      this.closePeer();
      return;
    }
    this.settleAvailability("own");
    this.startMonitor();
    if (initial) {
      this.watchPage();
      const adaptive = this.options.adaptiveStream;
      if (adaptive) this.autoPrioritizeVisible(adaptive === true ? {} : adaptive);
    } else {
      const now2 = this._moderationStatus;
      if (before.available !== now2.available || before.processedIn !== now2.processedIn || before.failMode !== now2.failMode) {
        this.emitter.emit("moderationStatus", now2);
      }
      this.emitter.emit("reconnected", { resumed });
    }
    if (this.signal === signal) signal.onMessage = (m) => this.handleMessage(signal, m);
    this.updateMessages(joined);
  }
  /**
   * The room has ended. A method, not a comparison of `_state`, so that the
   * compiler does not take a state set earlier in the same function as
   * still true after an event was fired.
   */
  ended() {
    return this._state === "disconnected";
  }
  /** Nothing that goes wrong with the messages may reach the call. */
  updateMessages(joined) {
    if (!this.messages || this._state === "disconnected") return;
    try {
      this.messages.update(this.url, joined.participant.sid, joined.data);
    } catch (e) {
      this.log.error("messages could not be connected", e);
    }
  }
  /**
   * A new session: on first connect, or when a reconnect could not resume.
   * Everything tied to the old PeerConnection is discarded; what the
   * application had published and subscribed to is set up again.
   */
  applyFresh(joined) {
    const lp = joined.participant;
    if (!this.localParticipant) {
      this.localParticipant = new LocalParticipantImpl(lp.sid, lp.identity, lp.name, lp.metadata, permissionsOf(joined), this);
    } else {
      this.localParticipant._sid = lp.sid;
      this.localParticipant._name = lp.name;
      this.localParticipant._metadata = lp.metadata;
      this.localParticipant._permissions = permissionsOf(joined);
    }
    this._name = joined.room.name;
    this._sid = joined.room.sid;
    if (typeof joined.region === "string") this._region = joined.region;
    const wanted = /* @__PURE__ */ new Map();
    const key = (identity, t) => `${identity}
${t.source}
${t.kind}`;
    for (const p of this.participants.values()) {
      for (const pub of p._publications.values()) {
        wanted.set(key(p.identity, pub), { subscribed: pub._subscribed, quality: pub._quality, priority: pub._priority });
      }
    }
    this.pauseUnconfirmed.clear();
    for (const p of this.participants.values()) this.dropPublications(p, false);
    for (const slot of this.pubSlots) {
      const pub = slot.publication;
      if (pub) {
        slot.carry = pub.track._releaseElements();
        slot.publication = void 0;
        this.localParticipant._publications.delete(pub.sid);
        this.emitter.emit("trackUnpublished", { participant: this.localParticipant, publication: pub });
      }
      if (slot.deferred.settled) slot.deferred = deferred();
      slot.serverMuted = false;
      slot.serverMutedSid = void 0;
      slot.mediaTrack.enabled = !slot.userMuted;
    }
    const incoming = new Set(joined.participants.map((w) => w.identity));
    for (const p of [...this.participants.values()]) {
      if (!incoming.has(p.identity)) this.removeParticipant(p, false, LEFT_DURING_RECONNECT);
    }
    this.bySid.clear();
    if (this.ended()) return;
    this.closePeer();
    this.createPeer(joined.iceServers);
    this.negotiator.reset();
    for (const slot of this.pubSlots) {
      try {
        const sender = this.sendTransceiver(slot);
        slot.transceiver = sender.transceiver;
        slot.layers = sender.layers;
      } catch (e) {
        this.log.error("could not republish a track", e);
      }
    }
    for (const w of joined.participants) {
      if (typeof w?.sid !== "string" || typeof w.identity !== "string") continue;
      const existing = this.participants.get(w.identity);
      if (!existing) {
        this.addParticipant(w);
        continue;
      }
      existing._sid = w.sid;
      existing._name = w.name;
      existing._metadata = w.metadata;
      this.bySid.set(w.sid, existing);
      for (const t of w.tracks ?? []) {
        if (!isWireTrack(t)) continue;
        const kept = wanted.get(key(w.identity, t));
        this.addPublication(existing, t, kept?.subscribed ?? this.autoSubscribe, kept);
      }
    }
    if (this.pubSlots.length > 0) this.negotiator.request().catch(noop);
    this.negotiator.kick();
  }
  /**
   * The session was resumed. Events sent during the gap were not replayed,
   * so the room is reconciled against `joined.participants`, then ICE is
   * restarted with an offer that repeats the complete state.
   */
  applyResumed(joined) {
    const lp = joined.participant;
    this.localParticipant._name = lp.name;
    this.localParticipant._metadata = lp.metadata;
    this.localParticipant._permissions = permissionsOf(joined);
    if (Array.isArray(lp.tracks)) {
      for (const t of lp.tracks) this.reconcileOwnTrack(t);
    }
    const incoming = new Set(joined.participants.map((w) => w.sid));
    for (const p of [...this.participants.values()]) {
      if (!incoming.has(p.sid)) this.removeParticipant(p, true, LEFT_DURING_RECONNECT);
    }
    if (this.ended()) return;
    for (const w of joined.participants) {
      if (typeof w?.sid !== "string" || typeof w.identity !== "string") continue;
      const p = this.bySid.get(w.sid);
      if (!p) {
        this.addParticipant(w);
        continue;
      }
      p._name = w.name;
      p._metadata = w.metadata;
      const tracks = new Map((w.tracks ?? []).filter(isWireTrack).map((t) => [t.sid, t]));
      for (const pub of [...p._publications.values()]) {
        if (!tracks.has(pub.sid)) this.removePublication(p, pub, true);
      }
      for (const t of tracks.values()) {
        const pub = p._publications.get(t.sid);
        if (!pub) {
          this.addPublication(p, t, this.autoSubscribe);
          continue;
        }
        if (pub._muted !== (t.muted === true)) {
          pub._muted = t.muted === true;
          this.emitter.emit("trackMuted", { participant: p, publication: pub, muted: pub._muted });
        }
        pub._layers = parseLayers(t.layers);
        this.setWireModeration(pub, t);
      }
    }
    for (const slot of this.subSlots.values()) {
      const pub = slot.publication;
      if (!pub._paused) continue;
      pub._paused = false;
      this.pauseUnconfirmed.add(pub);
    }
    const pc = this.pc;
    if (pc) this.applyIceServers(pc, joined.iceServers);
    this.negotiator.reset();
    this.negotiator.request({ iceRestart: true }).catch(noop);
  }
  // --- PeerConnection ------------------------------------------------------
  createPeer(iceServers) {
    const pc = newPeerConnection({
      iceServers: Array.isArray(iceServers) ? iceServers : [],
      bundlePolicy: "max-bundle",
      rtcpMuxPolicy: "require"
    });
    this.pc = pc;
    pc.onicecandidate = (ev) => {
      if (this.pc !== pc || !ev.candidate) return;
      const c = ev.candidate;
      const init = typeof c.toJSON === "function" ? c.toJSON() : c;
      this.signal?.send({ type: "candidate", candidate: init });
    };
    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const state = pc.iceConnectionState;
      this.log.debug(`ICE ${state}`);
      if (this.iceTimer !== void 0) clearTimeout(this.iceTimer);
      this.iceTimer = void 0;
      if (state === "failed") {
        this.setQuality("lost");
        this.negotiator.request({ iceRestart: true }).catch(noop);
      } else if (state === "disconnected") {
        this.iceTimer = setTimeout(() => {
          this.iceTimer = void 0;
          if (this.pc !== pc || pc.iceConnectionState !== "disconnected") return;
          this.setQuality("lost");
          this.negotiator.request({ iceRestart: true }).catch(noop);
        }, ICE_DISCONNECTED_GRACE_MS);
      }
    };
  }
  closePeer() {
    const pc = this.pc;
    this.pc = void 0;
    if (this.iceTimer !== void 0) clearTimeout(this.iceTimer);
    this.iceTimer = void 0;
    this.releasing.clear();
    this.idleSend.audio = [];
    this.idleSend.video = [];
    this.idleRecv.audio = [];
    this.idleRecv.video = [];
    this.pendingCandidates = [];
    this.lastSample = void 0;
    if (!pc) return;
    pc.onicecandidate = null;
    pc.oniceconnectionstatechange = null;
    try {
      pc.close();
    } catch {
    }
  }
  applyIceServers(pc, iceServers) {
    if (!Array.isArray(iceServers)) return;
    try {
      const base = typeof pc.getConfiguration === "function" ? pc.getConfiguration() : {};
      pc.setConfiguration({ ...base, iceServers });
    } catch (e) {
      this.log.warn("could not apply new ICE servers", e);
    }
  }
  requirePeer() {
    if (!this.pc) throw err("not_connected", "the room is not connected");
    return this.pc;
  }
  /**
   * A `sendonly` transceiver for a track: an idle one that sent before, or a
   * new one. A camera is sent as simulcast where that was asked for and the
   * browser can: two layers (`h` `f`) or three (`q` `h` `f`) by the size of
   * the capture, lowest first, set when the transceiver is created
   * (protocol section 4.10). Everything else, a small capture and a screen
   * share always, is a single encoding.
   */
  sendTransceiver(spec) {
    const pc = this.requirePeer();
    const { mediaTrack: track, kind, maxBitrate } = spec;
    const [width, height] = spec.size;
    const total = maxBitrate ?? cameraBitrate(width, height);
    const plan = spec.simulcast && spec.source === "camera" && kind === "video" && simulcastSupported() ? simulcastPlan(width, height, total) : void 0;
    const rids = plan ? plan.encodings.map((e) => e.rid).join(",") : void 0;
    const scale = spec.source === "screen" && kind === "video" ? screenScaleDown(width, height, this.wireLimits.maxResolution) : void 0;
    const single2 = maxBitrate !== void 0 || scale !== void 0 ? [{ ...maxBitrate !== void 0 ? { maxBitrate } : {}, ...scale !== void 0 ? { scaleResolutionDownBy: scale } : {} }] : [];
    const pool = this.idleSend[kind];
    let i = pool.length - 1;
    while (i >= 0 && this.simulcastSenders.get(pool[i]) !== rids) i--;
    const idle = i >= 0 ? pool.splice(i, 1)[0] : void 0;
    if (idle) {
      idle.direction = "sendonly";
      idle.sender.replaceTrack(track).catch((e) => this.log.warn("replaceTrack failed", e));
      this.capEncodings(idle, plan?.encodings ?? (kind === "video" ? [{ ...single2[0], scaleResolutionDownBy: scale ?? 1 }] : single2));
      return { transceiver: idle, layers: plan?.layers };
    }
    const init = { direction: "sendonly" };
    if (plan) init.sendEncodings = plan.encodings;
    else if (single2.length > 0) init.sendEncodings = single2;
    const transceiver = pc.addTransceiver(track, init);
    if (!plan || rids === void 0) return { transceiver, layers: void 0 };
    if (!simulcastTookEffect(transceiver, plan.encodings.length)) {
      this.log.info("this browser ignored the simulcast encodings; publishing a single one");
      this.capEncodings(transceiver, [{ maxBitrate: total }]);
      return { transceiver, layers: void 0 };
    }
    this.simulcastSenders.set(transceiver, rids);
    return { transceiver, layers: plan.layers };
  }
  /** Set `maxBitrate` (and `scaleResolutionDownBy`) on the encodings of a sender, matched by rid where there is one, by position otherwise. */
  capEncodings(transceiver, wanted) {
    if (wanted.length === 0) return;
    try {
      const params = transceiver.sender.getParameters();
      const current = params.encodings ?? [];
      let changed = false;
      wanted.forEach((w, n) => {
        const encoding = (w.rid !== void 0 ? current.find((e) => e.rid === w.rid) : void 0) ?? current[n];
        if (!encoding) return;
        if (w.maxBitrate !== void 0) {
          encoding.maxBitrate = w.maxBitrate;
          changed = true;
        }
        if (w.scaleResolutionDownBy !== void 0 && encoding.scaleResolutionDownBy !== w.scaleResolutionDownBy) {
          encoding.scaleResolutionDownBy = w.scaleResolutionDownBy;
          changed = true;
        }
      });
      if (changed) transceiver.sender.setParameters(params).catch(noop);
    } catch {
    }
  }
  recvTransceiver(kind) {
    const pc = this.requirePeer();
    const idle = this.idleRecv[kind].pop();
    if (idle) {
      idle.direction = "recvonly";
      return idle;
    }
    return pc.addTransceiver(kind, { direction: "recvonly" });
  }
  deactivate(t, role, kind) {
    try {
      t.direction = "inactive";
      if (role === "send") t.sender.replaceTrack(null).catch(noop);
    } catch {
    }
    this.releasing.set(t, { role, kind });
  }
  // --- negotiation ---------------------------------------------------------
  /** One offer/answer exchange carrying the complete desired state. Driven by the {@link Negotiator}. */
  async performOffer(iceRestart) {
    const pc = this.pc;
    const signal = this.signal;
    if (!pc || !signal) throw STALE;
    const live = () => this.pc === pc && this.signal === signal && this._state === "connected";
    let pubs = [];
    let subs = [];
    let released = [];
    let sdp;
    try {
      if (pc.signalingState === "have-local-offer") await pc.setLocalDescription({ type: "rollback" });
      if (!live()) throw STALE;
      pubs = this.pubSlots.slice();
      subs = [...this.subSlots.values()];
      released = [...this.releasing.keys()];
      const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : {});
      if (!live()) throw STALE;
      await pc.setLocalDescription(offer);
      sdp = pc.localDescription?.sdp ?? offer.sdp ?? "";
    } catch (e) {
      if (!live()) throw STALE;
      const reason = err("connection_failed", "the browser could not create an offer", { cause: e });
      this.failNew(pubs, subs, reason);
      throw reason;
    }
    if (!live()) throw STALE;
    const publications = pubs.flatMap(
      (s) => s.transceiver.mid === null ? [] : [{ mid: s.transceiver.mid, source: s.source, ...s.layers ? { layers: s.layers } : {} }]
    );
    const subscriptions = this.byPriority(subs).flatMap((s) => {
      const mid = s.transceiver.mid;
      if (mid === null) return [];
      const quality = this.wantedQuality(s.publication);
      s.sentQuality = quality;
      return [{ mid, trackSid: s.publication.sid, ...quality !== "auto" ? { quality } : {} }];
    });
    this.offeredOrder = subscriptions.map((s) => s.mid).join(",");
    this.log.debug("offer", { publications, subscriptions, iceRestart });
    let reply;
    try {
      reply = await signal.request({ type: "offer", sdp, publications, subscriptions }, OFFER_TIMEOUT_MS);
    } catch (e) {
      if (e instanceof PurpleumeErrorImpl && e.code === "timeout" && live()) signal.drop();
      throw e;
    }
    if (!live()) throw STALE;
    if (reply.type === "error") {
      const wire = reply;
      const reason = fromWireError(wire);
      this.log.warn("the server refused the offer", { code: wire.code, message: wire.message });
      try {
        await pc.setLocalDescription({ type: "rollback" });
      } catch {
      }
      if (!live()) throw STALE;
      this.noteServerPushback(wire);
      this.failNew(pubs, subs, reason);
      throw reason;
    }
    const answer = reply;
    if (reply.type !== "answer" || typeof answer.sdp !== "string") {
      const reason = err("internal", "unexpected reply to offer");
      this.log.warn("unexpected reply to an offer", { type: reply.type });
      try {
        await pc.setLocalDescription({ type: "rollback" });
      } catch {
      }
      if (!live()) throw STALE;
      this.failNew(pubs, subs, reason);
      throw reason;
    }
    try {
      await pc.setRemoteDescription({ type: "answer", sdp: answer.sdp });
    } catch (e) {
      if (!live()) throw STALE;
      const reason = err("connection_failed", "the browser rejected the answer", { cause: e });
      this.failNew(pubs, subs, reason);
      throw reason;
    }
    if (!live()) throw STALE;
    for (const c of this.pendingCandidates.splice(0)) this.addCandidate(pc, c);
    const accepted = new Map((answer.publications ?? []).map((p) => [p.mid, p.trackSid]));
    const rejected = new Map((answer.rejected ?? []).map((r) => [r.mid, r]));
    for (const slot of pubs) {
      const mid = slot.transceiver.mid;
      if (mid === null || !this.pubSlots.includes(slot)) continue;
      const refusal = rejected.get(mid);
      const sid = accepted.get(mid);
      if (refusal !== void 0 || sid === void 0) {
        this.rejectPublication(slot, refusal?.code ?? "internal", refusal?.limit);
      } else if (slot.publication?.sid !== sid) {
        this.establishPublication(slot, sid);
      }
    }
    for (const slot of subs) {
      const mid = slot.transceiver.mid;
      if (mid === null || this.subSlots.get(slot.publication.sid) !== slot) continue;
      const refusal = rejected.get(mid);
      if (refusal !== void 0) {
        this.rejectSubscription(slot, refusal.code, refusal.limit);
        continue;
      }
      slot.answered = true;
      if (!slot.established) this.establishSubscription(slot);
      this.syncQuality(slot.publication);
    }
    for (const t of released) {
      const meta = this.releasing.get(t);
      if (!meta) continue;
      this.releasing.delete(t);
      (meta.role === "send" ? this.idleSend : this.idleRecv)[meta.kind].push(t);
    }
    this.settlePauseState();
  }
  /** Fail what this offer was meant to set up; what was already established is left alone. */
  failNew(pubs, subs, reason) {
    for (const slot of pubs) {
      if (!slot.publication && this.pubSlots.includes(slot)) this.dropSlot(slot, reason);
    }
    for (const slot of subs) {
      if (!slot.established && this.subSlots.get(slot.publication.sid) === slot) this.endSubscription(slot.publication, reason);
    }
  }
  rejectedError(code, what, limit) {
    const reasons = {
      forbidden: "the token does not allow it",
      not_found: "the track no longer exists",
      limit_exceeded: "a limit of this session was reached",
      invalid_request: "the request was not valid"
    };
    return err(publicCode(code), `${what} was refused: ${reasons[code] ?? code}`, { limit });
  }
  /**
   * `limit` is `rejected[].limit`, passed on as the server wrote it. A server
   * that sends none can only have meant the one limit a publication (a
   * subscription) is subject to.
   */
  rejectPublication(slot, code, limit) {
    const named = code === "limit_exceeded" ? limitName(limit) ?? "publish_tracks" : void 0;
    const reason = this.rejectedError(code, `publishing the ${slot.source}`, named);
    this.log.warn(reason.message);
    if (named !== void 0) this.emitter.emit("limitExceeded", { limit: named, message: reason.message });
    this.dropSlot(slot, reason);
  }
  rejectSubscription(slot, code, limit) {
    const named = code === "limit_exceeded" ? limitName(limit) ?? "subscribe_tracks" : void 0;
    const reason = this.rejectedError(code, `subscribing to ${slot.publication.sid}`, named);
    this.log.warn(reason.message);
    if (named !== void 0) this.emitter.emit("limitExceeded", { limit: named, message: reason.message });
    this.endSubscription(slot.publication, reason);
  }
  establishPublication(slot, sid) {
    const lp = this.localParticipant;
    const old = slot.publication;
    if (old) {
      slot.carry = old.track._releaseElements();
      lp._publications.delete(old.sid);
      this.emitter.emit("trackUnpublished", { participant: lp, publication: old });
    }
    const track = new TrackImpl(sid, slot.kind, slot.source, slot.mediaTrack, true, this.trackHost);
    track._adoptElements(slot.carry);
    slot.carry = [];
    const pub = new LocalTrackPublicationImpl(sid, slot.kind, slot.source, track);
    pub._layers = slot.layers;
    if (slot.kind === "video" && this.moderationEnabled) {
      pub._moderation = this._moderationStatus.available ? "clear" : "unavailable";
    }
    slot.publication = pub;
    lp._publications.set(sid, pub);
    const early = this.earlyStatus.get(sid);
    this.earlyStatus.delete(sid);
    if (early && slot.kind === "video") this.applyTrackStatus(pub, early);
    const earlyMute = this.earlyMute.get(sid);
    this.earlyMute.delete(sid);
    if (earlyMute !== void 0) {
      slot.serverMuted = earlyMute;
      slot.serverMutedSid = earlyMute ? sid : void 0;
    }
    this.applyMute(slot, false);
    this.applyCover(pub);
    if (slot.userMuted) this.signal?.send({ type: "mute", trackSid: sid, muted: true });
    this.emitter.emit("trackPublished", { participant: lp, publication: pub });
    if (early?.moderation === "paused" && slot.kind === "video") this.emitPause(lp, pub, "paused", pub._moderationPause);
    slot.deferred.resolve(pub);
  }
  establishSubscription(slot) {
    const pub = slot.publication;
    slot.established = true;
    const track = new TrackImpl(pub.sid, pub.kind, pub.source, slot.transceiver.receiver.track, false, this.trackHost);
    pub._track = track;
    this.applyCover(pub);
    this.emitter.emit("trackSubscribed", { participant: slot.participant, publication: pub, track });
    slot.deferred.resolve(track);
  }
  // --- publishing ----------------------------------------------------------
  checkPublish(source, kind) {
    if (this._state !== "connected") throw err("not_connected", "the room is not connected");
    const perms = this.localParticipant.permissions;
    if (!perms.canPublish || !perms.sources.includes(source)) {
      throw err("forbidden", `the token does not allow publishing the ${source}`);
    }
    if (kind === "video" && this.wireLimits.maxResolution === "audio") {
      throw err("forbidden", `this room is audio only: the ${source} cannot be published`, { retryable: false });
    }
    if (this.pubSlots.some((s) => s.source === source && s.kind === kind)) {
      throw err("invalid_request", `a ${source} ${kind} track is already published`);
    }
  }
  cap(wanted, fallback, limit) {
    const value = wanted !== void 0 && wanted > 0 ? wanted : fallback;
    if (value === void 0) return limit > 0 ? limit : void 0;
    return limit > 0 ? Math.min(value, limit) : value;
  }
  async publishCamera(options = {}) {
    this.checkPublish("camera", "video");
    const track = await captureCamera(options);
    const size = trackSize(track, options.width ?? 1280, options.height ?? 720);
    return this.publishOwned(track, "camera", {
      maxBitrate: this.cap(options.maxBitrate, cameraBitrate(size[0], size[1]), this.wireLimits.maxCameraBitrate),
      simulcast: options.simulcast !== false,
      size,
      recipe: { device: "camera", constraints: cameraConstraints(options) }
    });
  }
  async publishMicrophone(options = {}) {
    this.checkPublish("microphone", "audio");
    const track = await captureMicrophone(options);
    return this.publishOwned(track, "microphone", {
      maxBitrate: void 0,
      simulcast: false,
      size: [0, 0],
      recipe: { device: "microphone", constraints: microphoneConstraints(options) }
    });
  }
  async publishScreen(options = {}) {
    this.checkPublish("screen", "video");
    const track = await captureScreen(options);
    const size = trackSize(track, 1920, 1080);
    const sent = screenShareSize(size[0], size[1], this.wireLimits.maxResolution) ?? size;
    return this.publishOwned(track, "screen", {
      maxBitrate: this.cap(options.maxBitrate, screenBitrate(sent[0], sent[1]), this.wireLimits.maxScreenBitrate),
      simulcast: false,
      size,
      recipe: void 0
    });
  }
  async publishTrack(track, options) {
    const source = options?.source;
    if (!track || track.kind !== "audio" && track.kind !== "video" || !SOURCES.includes(source)) {
      throw err("invalid_request", "publishTrack needs a MediaStreamTrack and a source");
    }
    if (track.readyState === "ended") throw err("invalid_request", "the track has ended");
    if (source === "microphone" !== (track.kind === "audio")) {
      throw err("invalid_request", `a ${track.kind} track cannot be published as ${source}`);
    }
    const limit = source === "camera" ? this.wireLimits.maxCameraBitrate : source === "screen" ? this.wireLimits.maxScreenBitrate : 0;
    const maxBitrate = track.kind === "video" ? this.cap(options.maxBitrate, void 0, limit) : void 0;
    return this.startPublish(track, source, false, {
      maxBitrate,
      simulcast: source === "camera" && options.simulcast === true,
      // A size that cannot be read stays unknown; it is not guessed.
      size: track.kind === "video" ? trackSize(track, 0, 0) : [0, 0],
      recipe: void 0
    });
  }
  async publishOwned(track, source, how) {
    try {
      return await this.startPublish(track, source, true, how);
    } catch (e) {
      track.stop();
      throw e;
    }
  }
  startPublish(track, source, owned, how) {
    const kind = track.kind === "audio" ? "audio" : "video";
    this.checkPublish(source, kind);
    const spec = { source, kind, mediaTrack: track, maxBitrate: how.maxBitrate, simulcast: how.simulcast, size: how.size };
    let sender;
    try {
      sender = this.sendTransceiver(spec);
    } catch (e) {
      throw toError(e, "connection_failed", "the track could not be added to the connection");
    }
    const slot = {
      ...spec,
      owned,
      transceiver: sender.transceiver,
      layers: sender.layers,
      recipe: how.recipe,
      interrupted: false,
      restarting: false,
      restarts: [],
      restartTimer: void 0,
      deferred: deferred(),
      publication: void 0,
      userMuted: false,
      serverMuted: false,
      serverMutedSid: void 0,
      carry: [],
      onEnded: void 0
    };
    this.pubSlots.push(slot);
    if (owned) this.watchCapture(slot);
    this.negotiator.request().catch(noop);
    return withTimeout(slot.deferred.promise, OPERATION_TIMEOUT_MS, "publish", () => {
      if (!slot.publication && this.pubSlots.includes(slot)) {
        this.dropSlot(slot, err("timeout", "publish timed out"));
        this.negotiator.request().catch(noop);
      }
    });
  }
  /** Remove a slot without telling anyone but its own caller. Owned media is released by the caller's catch or here. */
  dropSlot(slot, reason) {
    const i = this.pubSlots.indexOf(slot);
    if (i < 0) return;
    this.pubSlots.splice(i, 1);
    this.deactivate(slot.transceiver, "send", slot.kind);
    this.releaseMedia(slot);
    slot.deferred.reject(reason);
  }
  releaseMedia(slot) {
    if (slot.onEnded) slot.mediaTrack.removeEventListener("ended", slot.onEnded);
    slot.onEnded = void 0;
    if (slot.restartTimer !== void 0) clearTimeout(slot.restartTimer);
    slot.restartTimer = void 0;
    if (slot.owned) {
      try {
        slot.mediaTrack.stop();
      } catch {
      }
    }
  }
  matching(target) {
    return this.pubSlots.filter((s) => typeof target === "string" ? s.source === target : s.publication === target);
  }
  async removeSlots(slots) {
    let changed = false;
    for (const slot of slots) {
      const i = this.pubSlots.indexOf(slot);
      if (i < 0) continue;
      changed = true;
      this.pubSlots.splice(i, 1);
      this.deactivate(slot.transceiver, "send", slot.kind);
      this.releaseMedia(slot);
      const pub = slot.publication;
      if (pub) {
        pub.track.detach();
        this.localParticipant._publications.delete(pub.sid);
        this.emitter.emit("trackUnpublished", { participant: this.localParticipant, publication: pub });
      } else {
        slot.deferred.reject(err("aborted", "unpublished before the publication completed"));
      }
    }
    if (changed && this._state === "connected") await this.negotiator.request();
  }
  /**
   * Local changes the user must always be able to make: stopping the camera
   * and muting. While reconnecting, media may still flow (protocol section
   * 4.6), so they take effect locally at once and reach the server with the
   * new connection.
   */
  localChangeAllowed() {
    return this._state === "connected" || this._state === "reconnecting";
  }
  async unpublish(target) {
    if (!this.localChangeAllowed()) throw err("not_connected", "the room is not connected");
    await this.removeSlots(this.matching(target));
  }
  async setMuted(target, muted) {
    if (!this.localChangeAllowed()) throw err("not_connected", "the room is not connected");
    const send = this._state === "connected";
    const want = muted === true;
    const slots = this.matching(target);
    if (!want && slots.some((s) => s.serverMuted)) {
      throw err("forbidden", "the server muted this track; only the server can unmute it", { retryable: false });
    }
    for (const slot of slots) {
      if (slot.userMuted === want) continue;
      slot.userMuted = want;
      this.applyMute(slot, true);
      const pub = slot.publication;
      if (!pub) continue;
      const id = send ? this.signal?.send({ type: "mute", trackSid: pub.sid, muted: want }) : void 0;
      if (id !== void 0) {
        this.pendingMutes.set(id, { slot, previous: !want });
        if (this.pendingMutes.size > 32) {
          const oldest = this.pendingMutes.keys().next();
          if (!oldest.done) this.pendingMutes.delete(oldest.value);
        }
      }
    }
  }
  /**
   * Make a publication of our own send, and report, what the user's and the
   * server's mutes together call for. `trackMuted` fires when `muted` or
   * who holds the mute changed (`emit`).
   */
  applyMute(slot, emit) {
    const muted = slot.userMuted || slot.serverMuted;
    slot.mediaTrack.enabled = !muted;
    const pub = slot.publication;
    if (!pub) return;
    const changed = pub._muted !== muted || pub._mutedByServer !== slot.serverMuted || pub._mutedByPublisher !== slot.userMuted;
    pub._muted = muted;
    pub._mutedByServer = slot.serverMuted;
    pub._mutedByPublisher = slot.userMuted;
    if (changed && emit) this.emitter.emit("trackMuted", { participant: this.localParticipant, publication: pub, muted });
  }
  /**
   * `trackMuted` for a track of our own. Only the server reports our own
   * tracks, and only when its mute changed (REST); `muted` is the effective
   * state (protocol section 3.3). So a message while the server's mute of
   * this very track is in force is its lift, even with `muted: true`: the
   * server then still holds the publisher's own mute (control.go Mute).
   */
  onOwnTrackMuted(slot, sid, muted) {
    const lift = !muted || slot.serverMuted && slot.serverMutedSid === sid;
    if (lift) {
      slot.serverMuted = false;
      slot.serverMutedSid = void 0;
      if (muted && !slot.userMuted) this.signal?.send({ type: "mute", trackSid: sid, muted: false });
    } else {
      slot.serverMuted = true;
      slot.serverMutedSid = sid;
    }
    this.applyMute(slot, true);
  }
  // --- capture lifecycle ---------------------------------------------------
  //
  // A camera or microphone the SDK captured can stop without anyone asking:
  // - the device is unplugged or the permission revoked: the track `ended`
  //   while the page is visible. It is unpublished and `trackEnded` fires.
  // - the system takes it while the page is in the background (iOS stops
  //   camera capture there): the track ends or stays muted. On return it is
  //   captured again with the original constraints and swapped into the same
  //   sender, so the publication, its mid and its track sid stay as they are.
  pageHidden() {
    return this.pageHid || pageHidden();
  }
  /** Follow the page between foreground and background, and device changes. */
  watchPage() {
    if (this.unlisten.length > 0) return;
    this.unlisten.push(
      ...watchPage({
        hidden: (unloading) => {
          this.pageHid = true;
          if (unloading === true && this.options.leaveOnPageHide !== false && this._state !== "disconnected") {
            void this.disconnect();
            return;
          }
          for (const slot of this.pubSlots) {
            if (slot.recipe && captureStopsInBackground(slot.mediaTrack.kind)) ;
          }
        },
        shown: () => {
          this.pageHid = false;
          this.onForeground();
        },
        devicesChanged: () => {
          if (this._state !== "disconnected") this.emitter.emit("devicesChanged", {});
        }
      })
    );
  }
  onForeground() {
    if (this._state === "disconnected" || this.pageHidden()) return;
    this.foregroundAt = Date.now();
    this.signal?.probe();
    this.messages?.probe();
    for (const slot of this.pubSlots.slice()) this.checkCapture(slot);
  }
  watchCapture(slot) {
    const track = slot.mediaTrack;
    slot.onEnded = () => this.captureEnded(slot, track);
    track.addEventListener("ended", slot.onEnded);
  }
  captureEnded(slot, track) {
    if (slot.mediaTrack !== track || !this.pubSlots.includes(slot)) return;
    if (!slot.recipe) {
      void this.removeSlots([slot]).catch(noop);
      return;
    }
    if (this.pageHidden()) {
      slot.interrupted = true;
      return;
    }
    if (Date.now() - this.foregroundAt < FOREGROUND_SETTLE_MS) {
      this.restartCapture(slot);
      return;
    }
    this.captureLost(slot, "device_lost");
  }
  /** Back in the foreground: is this capture still delivering? */
  checkCapture(slot) {
    if (!slot.recipe || slot.restarting || !this.pubSlots.includes(slot)) return;
    const track = slot.mediaTrack;
    if (slot.interrupted && captureStopsInBackground(track.kind)) ;
    if (track.readyState === "ended") {
      this.restartCapture(slot);
      return;
    }
    if (track.muted !== true) {
      slot.interrupted = false;
      return;
    }
    if (slot.restartTimer !== void 0) return;
    slot.restartTimer = setTimeout(() => {
      slot.restartTimer = void 0;
      if (this.pageHidden() || slot.mediaTrack !== track || !this.pubSlots.includes(slot)) return;
      if (track.readyState === "ended" || track.muted === true) this.restartCapture(slot);
    }, MUTED_GRACE_MS);
  }
  /**
   * Capture again and swap the new track into the sender, unless that just
   * happened. `planned`: the return from the background on a platform that
   * stops the capture there, which is not counted as an interruption.
   */
  restartCapture(slot, planned = false) {
    const recipe = slot.recipe;
    if (!recipe || slot.restarting || !this.pubSlots.includes(slot) || this._state === "disconnected") return;
    if (slot.restartTimer !== void 0) clearTimeout(slot.restartTimer);
    slot.restartTimer = void 0;
    if (!planned) {
      const now2 = Date.now();
      slot.restarts = slot.restarts.filter((at) => now2 - at < RESTART_WINDOW_MS);
      if (slot.restarts.length >= RESTART_MAX) {
        this.captureLost(slot, "restart_failed", err("device_in_use", `capture of the ${slot.source} keeps being interrupted`));
        return;
      }
      const last = slot.restarts.at(-1);
      if (last !== void 0 && now2 - last < RESTART_MIN_INTERVAL_MS) {
        slot.restartTimer = setTimeout(() => {
          slot.restartTimer = void 0;
          if (!this.pageHidden()) this.checkCapture(slot);
        }, RESTART_MIN_INTERVAL_MS - (now2 - last));
        return;
      }
      slot.restarts.push(now2);
    }
    slot.restarting = true;
    void this.performRestart(slot, recipe).catch((e) => this.log.error("capture restart failed", e)).finally(() => {
      slot.restarting = false;
    });
  }
  async performRestart(slot, recipe) {
    const gone = () => !this.pubSlots.includes(slot) || this._state === "disconnected";
    let next;
    try {
      next = await recapture(recipe);
    } catch (e) {
      if (gone()) return;
      if (this.pageHidden()) {
        slot.interrupted = true;
        return;
      }
      this.captureLost(slot, "restart_failed", toError(e, "unknown"));
      return;
    }
    next.enabled = !(slot.userMuted || slot.serverMuted);
    for (; ; ) {
      if (gone()) {
        next.stop();
        return;
      }
      const transceiver = slot.transceiver;
      try {
        await transceiver.sender.replaceTrack(next);
        if (slot.transceiver === transceiver) break;
      } catch (e) {
        if (slot.transceiver !== transceiver) continue;
        next.stop();
        if (!gone()) this.captureLost(slot, "restart_failed", toError(e, "internal", "the new capture could not be sent"));
        return;
      }
    }
    if (gone()) {
      next.stop();
      return;
    }
    const old = slot.mediaTrack;
    if (slot.onEnded) old.removeEventListener("ended", slot.onEnded);
    try {
      old.stop();
    } catch {
    }
    slot.mediaTrack = next;
    slot.interrupted = false;
    this.watchCapture(slot);
    const pub = slot.publication;
    if (!pub) return;
    pub.track._replaceMedia(next);
    this.log.info(`restarted capture of the ${slot.source}`);
    this.emitter.emit("trackRestarted", { participant: this.localParticipant, publication: pub, track: pub.track });
  }
  /** The capture is over for good: unpublish and say why. */
  captureLost(slot, reason, error) {
    const pub = slot.publication;
    this.log.warn(`the ${slot.source} stopped (${reason})`);
    void this.removeSlots([slot]).catch(noop);
    if (!pub) return;
    const participant = this.localParticipant;
    this.emitter.emit("trackEnded", error ? { participant, publication: pub, reason, error } : { participant, publication: pub, reason });
  }
  // --- subscribing ---------------------------------------------------------
  subscribe(pub) {
    if (this._state !== "connected") return Promise.reject(err("not_connected", "the room is not connected"));
    if (pub._gone) return Promise.reject(pub._gone);
    if (!this.localParticipant.permissions.canSubscribe) {
      return Promise.reject(err("forbidden", "the token does not allow subscribing"));
    }
    const participant = this.ownerOf(pub);
    if (!participant) return Promise.reject(err("not_connected", "the publication is gone"));
    let promise;
    try {
      promise = this.startSubscription(participant, pub);
    } catch (e) {
      return Promise.reject(toError(e, "connection_failed"));
    }
    return withTimeout(promise, OPERATION_TIMEOUT_MS, "subscribe", () => {
      const slot = this.subSlots.get(pub.sid);
      if (slot && !slot.established) {
        this.endSubscription(pub, err("timeout", "subscribe timed out"));
        this.negotiator.request().catch(noop);
      }
    });
  }
  async unsubscribe(pub) {
    if (this._state !== "connected") throw err("not_connected", "the room is not connected");
    if (!this.endSubscription(pub, err("aborted", "unsubscribed before the subscription completed"))) return;
    await this.negotiator.request();
  }
  ownerOf(pub) {
    for (const p of this.participants.values()) if (p._publications.get(pub.sid) === pub) return p;
    return void 0;
  }
  startSubscription(participant, pub) {
    let slot = this.subSlots.get(pub.sid);
    if (!slot) {
      slot = {
        publication: pub,
        participant,
        transceiver: this.recvTransceiver(pub.kind),
        deferred: deferred(),
        established: false,
        answered: false,
        sentQuality: "auto"
      };
      this.subSlots.set(pub.sid, slot);
      pub._subscribed = true;
      this.negotiator.request().catch(noop);
    }
    return slot.deferred.promise;
  }
  /** Stop receiving `pub`. Returns false when it was not subscribed. The caller requests the offer. */
  endSubscription(pub, reason) {
    const slot = this.subSlots.get(pub.sid);
    if (!slot || slot.publication !== pub) return false;
    this.subSlots.delete(pub.sid);
    pub._subscribed = false;
    pub._paused = false;
    this.pauseUnconfirmed.delete(pub);
    pub._autoVisible = void 0;
    pub._autoQuality = void 0;
    this.deactivate(slot.transceiver, "recv", pub.kind);
    const track = pub._track;
    pub._track = void 0;
    if (slot.established && track) {
      this.emitter.emit("trackUnsubscribed", { participant: slot.participant, publication: pub, track });
      track.detach();
    } else {
      slot.deferred.reject(reason);
    }
    return true;
  }
  // --- quality, priority, pause --------------------------------------------
  /** The quality to ask the server for: the lower of what the application and adaptive stream want. */
  wantedQuality(pub) {
    if (pub.kind !== "video") return "auto";
    return lowerQuality(pub._quality, pub._autoQuality ?? "auto");
  }
  /**
   * Subscriptions in the order the server should serve them: higher
   * priority first, then (adaptive stream) visible before unknown before
   * hidden, then in the order they were subscribed.
   */
  byPriority(subs) {
    const seen = (s) => s.publication._autoVisible === void 0 ? 1 : s.publication._autoVisible ? 2 : 0;
    return subs.map((slot, index) => ({ slot, index })).sort((a, b) => b.slot.publication._priority - a.slot.publication._priority || seen(b.slot) - seen(a.slot) || a.index - b.index).map((entry) => entry.slot);
  }
  /** Tell the server the wanted quality of a bound subscription, without renegotiating. */
  syncQuality(pub) {
    const slot = this.subSlots.get(pub.sid);
    if (!slot || slot.publication !== pub || !slot.answered || this._state !== "connected") return;
    const mid = slot.transceiver.mid;
    const quality = this.wantedQuality(pub);
    if (mid === null || quality === slot.sentQuality || !this.signal?.isOpen) return;
    slot.sentQuality = quality;
    const id = this.signal.send({ type: "subscriptionQuality", mid, quality });
    this.pendingQuality.add(id);
    if (this.pendingQuality.size > MAX_UNCONFIRMED) {
      const oldest = this.pendingQuality.values().next();
      if (!oldest.done) this.pendingQuality.delete(oldest.value);
    }
  }
  /** Send an offer when the order the server should serve subscriptions in is no longer the one it has. */
  syncOrder() {
    if (this._state !== "connected") return;
    const order = this.byPriority([...this.subSlots.values()]).flatMap((s) => s.transceiver.mid === null ? [] : [s.transceiver.mid]).join(",");
    if (order !== this.offeredOrder) this.negotiator.request().catch(noop);
  }
  qualityChanged(pub) {
    this.syncQuality(pub);
  }
  priorityChanged(_pub) {
    this.syncOrder();
  }
  setPaused(slot, paused) {
    const pub = slot.publication;
    const wasPaused = this.pauseUnconfirmed.delete(pub) || pub._paused;
    pub._paused = paused;
    if (wasPaused === paused) return;
    this.emitter.emit(paused ? "trackPaused" : "trackResumed", { participant: slot.participant, publication: pub, reason: "bandwidth" });
  }
  /** The resume offer was answered: what the server did not name as paused again has resumed. */
  settlePauseState() {
    if (this.pauseUnconfirmed.size === 0) return;
    const pubs = [...this.pauseUnconfirmed];
    this.pauseUnconfirmed.clear();
    for (const pub of pubs) {
      const slot = this.subSlots.get(pub.sid);
      if (slot && slot.publication === pub && !pub._paused) {
        this.emitter.emit("trackResumed", { participant: slot.participant, publication: pub, reason: "bandwidth" });
      }
    }
  }
  // --- adaptive stream -----------------------------------------------------
  remoteVideoOf(track) {
    const pub = this.subSlots.get(track.sid)?.publication;
    return pub && pub._track === track && track.kind === "video" ? pub : void 0;
  }
  applyAdaptive(pub, state) {
    pub._autoVisible = state?.visible;
    pub._autoQuality = state?.quality;
    this.syncQuality(pub);
    this.syncOrder();
  }
  stopAdaptive() {
    const adaptive = this.adaptive;
    if (!adaptive) return;
    this.adaptive = void 0;
    adaptive.stop();
    for (const p of this.participants.values()) {
      for (const pub of p._publications.values()) {
        if (pub._autoVisible === void 0 && pub._autoQuality === void 0) continue;
        pub._autoVisible = void 0;
        pub._autoQuality = void 0;
        this.syncQuality(pub);
      }
    }
    this.syncOrder();
  }
  // --- remote participants -------------------------------------------------
  addParticipant(w) {
    const stale = this.participants.get(w.identity);
    if (stale) this.removeParticipant(stale, true);
    const p = new RemoteParticipantImpl(w.sid, w.identity, w.name, w.metadata);
    this.participants.set(p.identity, p);
    this.bySid.set(p.sid, p);
    this.emitter.emit("participantJoined", { participant: p });
    for (const t of w.tracks ?? []) if (isWireTrack(t)) this.addPublication(p, t, this.autoSubscribe);
  }
  removeParticipant(p, negotiate, reason) {
    this.dropPublications(p, negotiate);
    if (this.participants.get(p.identity) === p) this.participants.delete(p.identity);
    if (this.bySid.get(p.sid) === p) this.bySid.delete(p.sid);
    this.emitter.emit("participantLeft", reason !== void 0 ? { participant: p, reason } : { participant: p });
  }
  dropPublications(p, negotiate) {
    for (const pub of [...p._publications.values()]) this.removePublication(p, pub, negotiate);
  }
  addPublication(p, t, subscribe, kept) {
    if (p._publications.has(t.sid)) return;
    const pub = new RemoteTrackPublicationImpl(t.sid, t.kind, t.source, this);
    pub._muted = t.muted === true;
    pub._layers = parseLayers(t.layers);
    if (kept) {
      pub._quality = kept.quality;
      pub._priority = kept.priority;
    }
    this.setWireModeration(pub, t);
    p._publications.set(pub.sid, pub);
    this.emitter.emit("trackPublished", { participant: p, publication: pub });
    if (!subscribe || !this.localParticipant.permissions.canSubscribe || !this.pc) return;
    try {
      void this.startSubscription(p, pub);
    } catch (e) {
      this.log.warn("could not subscribe", e);
    }
  }
  removePublication(p, pub, negotiate) {
    const gone = err("not_connected", "the publication is gone");
    const wasSubscribed = this.endSubscription(pub, gone);
    pub._gone = gone;
    p._publications.delete(pub.sid);
    this.emitter.emit("trackUnpublished", { participant: p, publication: pub });
    if (wasSubscribed && negotiate) this.negotiator.request().catch(noop);
  }
  // --- moderation ----------------------------------------------------------
  setWireModeration(pub, t) {
    pub._moderation = moderationState(t.moderation);
    pub._moderationAction = pub._moderation === "flagged" ? moderationAction(t.moderationAction) : void 0;
    pub._moderationPause = pub._moderation === "paused" ? moderationPauseOf(t.moderationPause?.reason, t.moderationPause?.resumesAt) : void 0;
    pub._failMode = void 0;
    pub._failReason = void 0;
    this.applyCover(pub);
  }
  /**
   * Blur, black out or uncover the elements of a track, as its moderation
   * state calls for. `autoBlur: false` drops only the blur: the placeholder
   * for a withheld track is always applied (m1-decisions, "その2").
   */
  applyCover(pub) {
    const wanted = pub._wantedCover(this._moderationStatus.failMode);
    pub.track?._setCover(wanted === "blur" && !this.autoBlur ? "none" : wanted);
  }
  /**
   * Bring tracks in line with the room's availability (protocol section
   * 4.8): while moderation is down a `clear` track is `unavailable`; once it
   * is back, a track the outage (not a reason of its own) made unavailable is
   * `clear`. After `joined`, remote tracks already carry the server's word,
   * so only our own are touched then.
   */
  settleAvailability(scope) {
    const available = this._moderationStatus.available;
    const pubs = scope === "all" ? this.allPublications() : [...this.localParticipant._publications.values()];
    for (const pub of pubs) {
      if (!available && pub._moderation === "clear") {
        pub._moderation = "unavailable";
        pub._failMode = void 0;
      } else if (available && pub._moderation === "unavailable" && pub._failMode === void 0) {
        pub._moderation = "clear";
      }
    }
    for (const pub of this.allPublications()) this.applyCover(pub);
  }
  /** `moderationStatus {available: true}`: every unavailable track counts as analysed again. */
  recoverAll() {
    for (const pub of this.allPublications()) {
      if (pub._moderation !== "unavailable") continue;
      pub._moderation = "clear";
      pub._failMode = void 0;
      pub._failReason = void 0;
    }
  }
  applyTrackStatus(pub, status) {
    pub._moderation = status.moderation;
    if (status.moderation !== "flagged") pub._moderationAction = void 0;
    pub._failMode = status.moderation === "unavailable" ? status.failMode : void 0;
    pub._failReason = status.moderation === "unavailable" ? status.reason : void 0;
    pub._moderationPause = status.moderation === "paused" ? status.pause ?? { reason: "" } : void 0;
  }
  /**
   * Bring one of our own publications in line with its entry in
   * `joined.participant.tracks` after a resume (protocol section 4.6), and
   * tell the application what the messages missed during the gap would have.
   * An entry for a sid we do not know is ignored.
   */
  reconcileOwnTrack(t) {
    if (!t || typeof t.sid !== "string") return;
    const slot = this.pubSlots.find((s) => s.publication?.sid === t.sid);
    const pub = slot?.publication;
    if (!slot || !pub) return;
    const lp = this.localParticipant;
    const listed = t.muted === true;
    if (listed && t.mutedBy === "server") {
      slot.serverMuted = true;
      slot.serverMutedSid = pub.sid;
      if (slot.userMuted) this.signal?.send({ type: "mute", trackSid: pub.sid, muted: true });
    } else {
      slot.serverMuted = false;
      slot.serverMutedSid = void 0;
      if (slot.userMuted !== listed) {
        this.signal?.send({ type: "mute", trackSid: pub.sid, muted: slot.userMuted });
      }
    }
    this.applyMute(slot, true);
    const state = t.moderation;
    if (pub.kind !== "video" || state !== "off" && state !== "clear" && state !== "flagged" && state !== "unavailable" && state !== "paused") {
      return;
    }
    const action = state === "flagged" ? moderationAction(t.moderationAction) : void 0;
    const own = state === "unavailable" && typeof t.moderationFailMode === "string";
    const failMode = own ? failModeOf(t.moderationFailMode) : void 0;
    const reason = own && typeof t.moderationReason === "string" && t.moderationReason !== "" ? t.moderationReason : void 0;
    const pause = state === "paused" ? moderationPauseOf(t.moderationPause?.reason, t.moderationPause?.resumesAt) : void 0;
    const hadOwn = pub._moderation === "unavailable" && pub._failMode !== void 0;
    const wasPaused = pub._moderation === "paused";
    const pauseChanged = pause === void 0 !== (pub._moderationPause === void 0) || pause !== void 0 && (pause.reason !== pub._moderationPause?.reason || pause.resumesAt?.getTime() !== pub._moderationPause?.resumesAt?.getTime());
    const changed = pub._moderation !== state || pub._failMode !== failMode || pub._failReason !== reason;
    pub._moderation = state;
    pub._moderationAction = action;
    pub._failMode = failMode;
    pub._failReason = reason;
    pub._moderationPause = pause;
    this.applyCover(pub);
    if (pause !== void 0 && (!wasPaused || pauseChanged)) {
      this.emitPause(lp, pub, "paused", pause);
    } else if (wasPaused && state !== "paused") {
      this.emitPause(lp, pub, "resumed", void 0);
    }
    if (!changed) return;
    if (failMode !== void 0) {
      this.emitter.emit("trackModerationStatus", {
        participant: lp,
        publication: pub,
        moderation: "unavailable",
        failMode,
        ...reason !== void 0 ? { reason } : {}
      });
    } else if (hadOwn && state === "clear") {
      this.emitter.emit("trackModerationStatus", {
        participant: lp,
        publication: pub,
        moderation: "clear",
        failMode: this._moderationStatus.failMode
      });
    }
  }
  /** Raise `moderation` with `state` `paused` or `resumed`. */
  emitPause(participant, publication, state, pause, incidentId) {
    this.emitter.emit("moderation", {
      participant,
      publication,
      state,
      ...pause !== void 0 ? { reason: pause.reason } : {},
      ...pause?.resumesAt !== void 0 ? { resumesAt: pause.resumesAt } : {},
      ...incidentId !== void 0 ? { incidentId } : {}
    });
  }
  allPublications() {
    const out = [...this.localParticipant._publications.values()];
    for (const p of this.participants.values()) out.push(...p._publications.values());
    return out;
  }
  findPublication(participantSid, trackSid) {
    if (typeof trackSid !== "string") return void 0;
    const local = this.localParticipant._publications.get(trackSid);
    if (local) return { participant: this.localParticipant, publication: local };
    const hinted = typeof participantSid === "string" ? this.bySid.get(participantSid) : void 0;
    for (const p of hinted ? [hinted] : this.participants.values()) {
      const pub = p._publications.get(trackSid);
      if (pub) return { participant: p, publication: pub };
    }
    return void 0;
  }
  // --- server messages -----------------------------------------------------
  handleMessage(signal, m) {
    if (signal !== this.signal || this._state === "disconnected") return;
    try {
      this.dispatch(m);
    } catch (e) {
      this.log.error(`could not handle "${m.type}"`, e);
    }
  }
  dispatch(m) {
    switch (m.type) {
      case "candidate": {
        const c = m["candidate"];
        if (!c || typeof c.candidate !== "string" || !this.pc) return;
        if (!this.pc.remoteDescription) this.pendingCandidates.push(c);
        else this.addCandidate(this.pc, c);
        return;
      }
      case "negotiate": {
        if (this.pc && Array.isArray(m["iceServers"])) this.applyIceServers(this.pc, m["iceServers"]);
        this.log.debug("server asked for an offer", { reason: m["reason"], iceRestart: m["iceRestart"] });
        this.negotiator.request({ iceRestart: m["iceRestart"] === true }).catch(noop);
        return;
      }
      case "participantJoined": {
        const w = m["participant"];
        if (!w || typeof w.sid !== "string" || typeof w.identity !== "string") return;
        if (w.sid === this.localParticipant.sid || this.bySid.has(w.sid)) return;
        this.addParticipant(w);
        return;
      }
      case "participantLeft": {
        const p = typeof m["participantSid"] === "string" ? this.bySid.get(m["participantSid"]) : void 0;
        const reason = typeof m["reason"] === "string" && m["reason"] !== "" ? m["reason"] : void 0;
        if (p) this.removeParticipant(p, true, reason);
        return;
      }
      case "trackPublished": {
        const p = typeof m["participantSid"] === "string" ? this.bySid.get(m["participantSid"]) : void 0;
        const t = m["track"];
        if (p && isWireTrack(t)) this.addPublication(p, t, this.autoSubscribe);
        return;
      }
      case "trackUnpublished": {
        const found = this.findPublication(m["participantSid"], m["trackSid"]);
        if (found && found.participant instanceof RemoteParticipantImpl && found.publication instanceof RemoteTrackPublicationImpl) {
          this.removePublication(found.participant, found.publication, true);
        }
        return;
      }
      case "trackMuted": {
        const found = this.findPublication(m["participantSid"], m["trackSid"]);
        const muted = m["muted"] === true;
        if (!found) {
          const sid = m["trackSid"];
          if (typeof sid === "string" && m["participantSid"] === this.localParticipant?.sid) {
            this.earlyMute.set(sid, muted);
            if (this.earlyMute.size > MAX_EARLY_STATUS) {
              const oldest = this.earlyMute.keys().next();
              if (!oldest.done) this.earlyMute.delete(oldest.value);
            }
          }
          return;
        }
        if (found.participant.isLocal) {
          const slot = this.pubSlots.find((s) => s.publication === found.publication);
          if (slot) {
            this.onOwnTrackMuted(slot, found.publication.sid, muted);
            return;
          }
        }
        if (found.publication._muted === muted) return;
        found.publication._muted = muted;
        this.emitter.emit("trackMuted", { participant: found.participant, publication: found.publication, muted });
        return;
      }
      case "moderation": {
        const state = m["state"];
        const incidentId = typeof m["incidentId"] === "string" && m["incidentId"] !== "" ? m["incidentId"] : void 0;
        if (state === "paused" || state === "resumed") {
          const sid = m["trackSid"];
          const pause = state === "paused" ? moderationPauseOf(m["reason"], m["resumesAt"]) : void 0;
          const found2 = this.findPublication(m["participantSid"], sid);
          if (!found2) {
            if (typeof sid === "string" && m["participantSid"] === this.localParticipant.sid) {
              this.earlyStatus.set(sid, {
                moderation: state === "paused" ? "paused" : "clear",
                reason: void 0,
                failMode: this._moderationStatus.failMode,
                ...pause !== void 0 ? { pause } : {}
              });
              if (this.earlyStatus.size > MAX_EARLY_STATUS) {
                const oldest = this.earlyStatus.keys().next();
                if (!oldest.done) this.earlyStatus.delete(oldest.value);
              }
            }
            return;
          }
          const pub2 = found2.publication;
          if (pub2.kind !== "video") return;
          if (state === "resumed" && pub2._moderation === "flagged") {
            pub2._moderationPause = void 0;
            this.emitPause(found2.participant, pub2, state, void 0, incidentId);
            return;
          }
          pub2._moderation = state === "paused" ? "paused" : "clear";
          pub2._moderationAction = void 0;
          pub2._failMode = void 0;
          pub2._failReason = void 0;
          pub2._moderationPause = pause;
          this.applyCover(pub2);
          this.emitPause(found2.participant, pub2, state, pause, incidentId);
          return;
        }
        const found = this.findPublication(m["participantSid"], m["trackSid"]);
        if (!found || state !== "flagged" && state !== "clear") return;
        const action = moderationAction(m["action"]);
        const pub = found.publication;
        pub._moderation = state;
        pub._moderationAction = state === "flagged" ? action : void 0;
        pub._failMode = void 0;
        pub._failReason = void 0;
        pub._moderationPause = void 0;
        this.applyCover(pub);
        this.emitter.emit("moderation", {
          participant: found.participant,
          publication: pub,
          state,
          category: m["category"],
          action,
          ...incidentId !== void 0 ? { incidentId } : {}
        });
        return;
      }
      case "subscriptionPaused":
      case "subscriptionResumed": {
        const sid = m["trackSid"];
        const slot = typeof sid === "string" ? this.subSlots.get(sid) : void 0;
        if (!slot || typeof m["mid"] === "string" && slot.transceiver.mid !== m["mid"]) return;
        this.setPaused(slot, m.type === "subscriptionPaused");
        return;
      }
      case "moderationStatus": {
        const available = m["available"] !== false;
        this._moderationStatus = moderationStatusOf(available, m["failMode"], m["processedIn"]);
        if (available) this.recoverAll();
        this.settleAvailability("all");
        this.emitter.emit("moderationStatus", this._moderationStatus);
        return;
      }
      case "trackModerationStatus": {
        const moderation = m["moderation"];
        const sid = m["trackSid"];
        if (typeof sid !== "string" || moderation !== "unavailable" && moderation !== "clear" && moderation !== "flagged" && moderation !== "off") {
          return;
        }
        const reason = m["reason"];
        const status = {
          moderation,
          // Any string is passed on: new reasons appear without a new SDK.
          reason: moderation === "unavailable" && typeof reason === "string" && reason !== "" ? reason : void 0,
          failMode: failModeOf(m["failMode"])
        };
        const found = this.findPublication(m["participantSid"], sid);
        if (!found) {
          if (m["participantSid"] === this.localParticipant.sid) {
            this.earlyStatus.set(sid, status);
            if (this.earlyStatus.size > MAX_EARLY_STATUS) {
              const oldest = this.earlyStatus.keys().next();
              if (!oldest.done) this.earlyStatus.delete(oldest.value);
            }
          }
          return;
        }
        if (found.publication.kind !== "video") return;
        this.applyTrackStatus(found.publication, status);
        this.applyCover(found.publication);
        const event = {
          participant: found.participant,
          publication: found.publication,
          moderation,
          failMode: status.failMode,
          ...status.reason !== void 0 ? { reason: status.reason } : {}
        };
        this.emitter.emit("trackModerationStatus", event);
        return;
      }
      case "serverRestart": {
        this.scheduleDrainRejoin(typeof m["graceMs"] === "number" ? m["graceMs"] : 0);
        return;
      }
      case "error": {
        const wire = m;
        if (typeof wire.replyTo === "number" && this.pendingQuality.delete(wire.replyTo) && wire.code === "not_found") {
          this.log.debug("subscriptionQuality arrived after its subscription ended");
          return;
        }
        const mute = typeof wire.replyTo === "number" ? this.pendingMutes.get(wire.replyTo) : void 0;
        if (mute && typeof wire.replyTo === "number") {
          this.pendingMutes.delete(wire.replyTo);
          this.revertMute(mute.slot, mute.previous, wire);
          return;
        }
        if (!this.noteServerPushback(wire)) this.log.warn("server error", { code: wire.code, message: wire.message, fatal: wire.fatal });
        return;
      }
      case "kicked":
        return;
      default:
        this.log.debug(`ignored message "${m.type}"`);
    }
  }
  /** Surface `rate_limited` / `limit_exceeded` as events. Returns false for other codes. */
  noteServerPushback(wire) {
    if (wire.code === "rate_limited") {
      const ms = typeof wire.retryAfter === "number" && wire.retryAfter > 0 ? wire.retryAfter * 1e3 : void 0;
      this.emitter.emit("rateLimited", ms !== void 0 ? { retryAfterMs: ms } : {});
      return true;
    }
    if (wire.code === "limit_exceeded") {
      this.emitter.emit("limitExceeded", {
        limit: limitName(wire.limit) ?? "unknown",
        message: typeof wire.message === "string" ? wire.message : "a limit was exceeded"
      });
      return true;
    }
    return false;
  }
  revertMute(slot, previous, wire) {
    this.log.warn("the server refused the mute change", { code: wire.code, message: wire.message });
    if (!slot.publication || !this.pubSlots.includes(slot) || slot.userMuted === previous) return;
    slot.userMuted = previous;
    this.applyMute(slot, true);
  }
  addCandidate(pc, c) {
    pc.addIceCandidate(c).catch((e) => this.log.debug("addIceCandidate failed", e));
  }
  // --- reconnection --------------------------------------------------------
  handleSignalClose(signal, info) {
    if (signal !== this.signal || this._state === "disconnected") return;
    this.signal = void 0;
    this.log.info(`signaling closed (${info.code})`);
    let action = classifyClose(info.code);
    if (info.kicked && action.kind !== "final") action = classifyClose(closeCodeForKicked(info.kicked.reason));
    if (action.kind === "final") {
      this.finalize(action.reason, this.closeError(action.reason, info));
      return;
    }
    if (!this.policy || action.kind === "token" && !this.getToken) {
      const reason = reasonWithoutRetry(action, info.code);
      this.finalize(reason, this.closeError(reason, info));
      return;
    }
    const retryAfter = info.fatalError?.retryAfter;
    this.enterReconnecting(action, typeof retryAfter === "number" ? retryAfter * 1e3 : void 0, false);
  }
  closeError(reason, info) {
    if (info.fatalError) return fromWireError(info.fatalError);
    const text = info.kicked?.message || void 0;
    const kicked = info.kicked?.reason || void 0;
    switch (reason) {
      case "kicked":
        if (!info.kicked) return void 0;
        return err("forbidden", text ?? "the server removed this participant", { retryable: false, reason: kicked });
      case "room_closed":
      case "replaced":
        if (!info.kicked) return void 0;
        return err("not_connected", text ?? "the server ended this session", { retryable: false, reason: kicked });
      case "server_restart":
      case "idle_timeout":
        return void 0;
      case "unauthorized":
        return err("unauthorized", "the connection token was rejected", { retryable: false });
      case "forbidden":
        return err("forbidden", text ?? "the server refused this participant", { retryable: false, reason: kicked });
      case "rate_limited":
        return err("rate_limited", "the client was rate limited");
      case "region_at_capacity":
        return err("region_at_capacity", "the region is at capacity");
      case "protocol_error":
        return err("invalid_request", "the server rejected a message from this SDK; it may be outdated", { retryable: false });
      default:
        return err("connection_failed", `the connection was lost (close code ${info.code})`);
    }
  }
  enterReconnecting(action, retryAfterMs, immediate) {
    this._state = "reconnecting";
    this.messages?.pause();
    this.stopMonitor();
    if (this.restartTimer !== void 0) clearTimeout(this.restartTimer);
    this.restartTimer = void 0;
    this.negotiator.reset();
    const id = ++this.loopId;
    void this.reconnectLoop(id, action, retryAfterMs, immediate).catch((e) => {
      this.log.error("reconnect loop failed", e);
      this.finalize("reconnect_failed", toError(e, "internal"));
    });
  }
  async reconnectLoop(id, first, firstRetryAfterMs, immediate) {
    const policy = this.policy;
    if (!policy) return;
    const stale = () => id !== this.loopId || this._state !== "reconnecting";
    const droppedAt = Date.now();
    this.droppedAt = droppedAt;
    let action = first;
    let retryAfterMs = firstRetryAfterMs;
    let fresh = first.kind === "fresh";
    const coreDirect = this.endpoint.via === "core";
    let fetchedForRestart = false;
    let reselected = false;
    let nextEndpoint = 0;
    let tokenRetried = false;
    let lastError;
    const canMove = (this.rtcUrl === void 0 || this.rtcUrl === "") && this.options.edge !== "off";
    let unavailableRun = 0;
    let movedPastWindow = false;
    for (let attempt = 1; ; attempt++) {
      if (reconnectExhausted(policy, attempt, Date.now() - droppedAt, this.resumeWindowMs)) {
        this.finalize("reconnect_failed", lastError ?? err("connection_failed", "the connection could not be re-established"));
        return;
      }
      if (action.kind === "fresh" || coreDirect && action.kind === "resume") fresh = true;
      const delayMs = attempt === 1 && immediate ? 0 : reconnectDelay(action, attempt, policy, retryAfterMs);
      this.emitter.emit("reconnecting", { attempt, delayMs });
      if (delayMs > 0) await sleep(delayMs);
      if (stale()) return;
      const rejected = action.kind === "token";
      if (rejected && (tokenRetried || !this.getToken)) {
        this.finalize("unauthorized", lastError ?? err("unauthorized", "the connection token was rejected", { retryable: false }));
        return;
      }
      if (this.getToken && (rejected || isExpired(this.claims) || fresh && !fetchedForRestart)) {
        if (rejected) tokenRetried = true;
        try {
          const token = await this.getToken();
          if (stale()) return;
          const claims = decodeToken(token);
          if (claims.room !== this.claims.room || claims.subject !== this.claims.subject) {
            const mismatch = err("invalid_token", "getToken returned a token for another room or identity", { retryable: false });
            this.log.error(mismatch.message);
            this.finalize("unauthorized", mismatch);
            return;
          }
          if (this.rtcUrl !== void 0 && this.rtcUrl !== "" || claims.region !== this.claims.region) {
            const home = { url: resolveUrl(claims, this.rtcUrl), via: "home" };
            this.endpoints = [home];
            this.setEndpoint(home);
          }
          this.token = token;
          this.claims = claims;
          fetchedForRestart = true;
        } catch (e) {
          if (stale()) return;
          lastError = toError(e, "unauthorized", "getToken failed");
          this.log.warn("getToken failed", e);
          if (rejected) {
            this.finalize("unauthorized", lastError);
            return;
          }
          action = { kind: "resume" };
          continue;
        }
      }
      if (fresh && !reselected) {
        reselected = true;
        const draining = this.url;
        const { signal: _connectSignal, ...options } = this.options;
        const list = await _RoomImpl.endpointsFor(this.claims, options, draining);
        if (stale()) return;
        this.endpoints = list;
        nextEndpoint = 0;
        this.setEndpoint(list[0]);
        this.log.info(`moving off ${draining} to ${this.url}`);
      } else if (!fresh && canMove) {
        const pastWindow = Date.now() - droppedAt >= this.resumeWindowMs;
        if (unavailableRun >= MOVE_AFTER_FAILURES || pastWindow && !movedPastWindow && unavailableRun > 0) {
          if (pastWindow) movedPastWindow = true;
          unavailableRun = 0;
          const unreachable = this.url;
          const { signal: _connectSignal, ...options } = this.options;
          const list = await _RoomImpl.endpointsFor(this.claims, options, unreachable);
          if (stale()) return;
          this.endpoints = list;
          this.setEndpoint(list[0]);
          this.log.info(`${unreachable} cannot be reached, trying ${this.url}`);
        }
      }
      const resume = !fresh && this.resumeToken !== "" && Date.now() - droppedAt < this.resumeWindowMs ? { participantSid: this.localParticipant.sid, resumeToken: this.resumeToken } : void 0;
      try {
        const { signal, joined } = await this.openAndJoin(this.token, resume);
        if (stale()) {
          signal.leave();
          return;
        }
        this.adopt(signal, joined, resume !== void 0, false);
        return;
      } catch (e) {
        if (stale()) return;
        if (!(e instanceof JoinFailure)) throw e;
        lastError = e.error;
        this.log.info(`reconnect attempt ${attempt} failed`, e.error);
        unavailableRun = nodeUnavailable(e) ? unavailableRun + 1 : 0;
        if (reselected && nodeUnavailable(e) && nextEndpoint + 1 < this.endpoints.length) {
          nextEndpoint++;
          this.setEndpoint(this.endpoints[nextEndpoint]);
        }
        const next = e.closeCode !== void 0 ? classifyClose(e.closeCode) : { kind: "resume" };
        if (next.kind === "final") {
          this.finalize(next.reason, e.error);
          return;
        }
        action = next;
        retryAfterMs = e.retryAfterMs;
      }
    }
  }
  /** `serverRestart`: move off the draining node at a random moment in the first half of the grace period. */
  scheduleDrainRejoin(graceMs) {
    if (!this.policy || this.restartTimer !== void 0) return;
    const delay = Math.round(Math.random() * (Math.max(0, graceMs) / 2));
    this.log.info(`server is restarting, rejoining in ${delay} ms`);
    this.restartTimer = setTimeout(() => {
      this.restartTimer = void 0;
      if (this._state !== "connected") return;
      const signal = this.signal;
      this.signal = void 0;
      if (signal?.isOpen) signal.send({ type: "leave" });
      signal?.close();
      this.enterReconnecting({ kind: "fresh" }, void 0, true);
    }, delay);
  }
  finalize(reason, error) {
    if (this._state === "disconnected") return;
    this._state = "disconnected";
    this.messages?.stop();
    this.loopId++;
    this.stopMonitor();
    if (this.restartTimer !== void 0) clearTimeout(this.restartTimer);
    this.restartTimer = void 0;
    for (const off of this.unlisten.splice(0)) off();
    this.adaptive?.stop();
    this.adaptive = void 0;
    this.blocked.clear();
    this.pauseUnconfirmed.clear();
    this.pendingQuality.clear();
    const pending = reason === "client_initiated" ? err("aborted", "the room was disconnected") : err("not_connected", "the room is disconnected");
    this.negotiator.stop(pending);
    const signal = this.signal;
    this.signal = void 0;
    signal?.close();
    this.connecting?.leave();
    for (const slot of this.pubSlots.splice(0)) {
      this.releaseMedia(slot);
      if (slot.publication) slot.publication.track.detach();
      else slot.deferred.reject(pending);
    }
    for (const slot of this.subSlots.values()) {
      if (!slot.established) slot.deferred.reject(pending);
    }
    this.subSlots.clear();
    for (const p of this.participants.values()) {
      for (const pub of p._publications.values()) {
        pub._track?.detach();
        pub._track = void 0;
        pub._subscribed = false;
        pub._paused = false;
        pub._gone = pending;
      }
    }
    this.closePeer();
    this.log.info(`disconnected (${reason})`);
    this.emitter.emit("disconnected", error ? { reason, error } : { reason });
  }
  // --- stats and quality ---------------------------------------------------
  async sampleStats(pc) {
    let report;
    try {
      report = await pc.getStats();
    } catch (e) {
      throw err("internal", "statistics are not available", { cause: e });
    }
    const { stats, sample } = normalizeStats(report, this.lastSample);
    if (this.pc === pc && (!this.lastSample || sample.timestamp - this.lastSample.timestamp >= 1e3)) this.lastSample = sample;
    return stats;
  }
  startMonitor() {
    this.stopMonitor();
    this.monitorTimer = setInterval(() => {
      const pc = this.pc;
      if (this._state !== "connected" || !pc) return;
      if (pc.iceConnectionState === "failed" || pc.iceConnectionState === "disconnected") {
        this.setQuality("lost");
        return;
      }
      this.sampleStats(pc).then((s) => {
        if (this.pc === pc && (s.rttMs !== null || s.packetLoss !== null)) this.setQuality(qualityOf(s));
      }, noop);
    }, QUALITY_INTERVAL_MS);
  }
  stopMonitor() {
    if (this.monitorTimer !== void 0) clearInterval(this.monitorTimer);
    this.monitorTimer = void 0;
  }
  setQuality(quality) {
    const lp = this.localParticipant;
    if (!lp || lp._quality === quality || this._state === "disconnected") return;
    lp._quality = quality;
    this.emitter.emit("connectionQuality", { participant: lp, quality });
  }
};

// src/index.ts
var PurpleumeError = PurpleumeErrorImpl;
var Track = TrackImpl;
var TrackPublication = TrackPublicationImpl;
var LocalTrackPublication = LocalTrackPublicationImpl;
var RemoteTrackPublication = RemoteTrackPublicationImpl;
var Participant = ParticipantImpl;
var RemoteParticipant = RemoteParticipantImpl;
var LocalParticipant = LocalParticipantImpl;
var Room = RoomImpl;
var listRegions2 = listRegions;
var measureRtt2 = measureRtt;

export { LocalParticipant, LocalTrackPublication, Participant, PurpleumeError, RemoteParticipant, RemoteTrackPublication, Room, Track, TrackPublication, listRegions2 as listRegions, measureRtt2 as measureRtt };
