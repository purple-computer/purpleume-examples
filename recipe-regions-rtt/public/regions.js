// The connection points of the regions, the round trip to each, and words for
// the results.
//
// No SDK import: index.html passes what `listRegions`, `measureRtt` and
// `room.connectionInfo` return, and the tests pass plain objects with the same
// fields. Statuses may grow in later versions, so unknown ones are skipped.

/** Statuses that can take users. */
const USABLE = new Set(['available', 'degraded']);

/**
 * Everything worth measuring, from `listRegions()`: each region's edges
 * (where users normally connect) and its cores (a cover when no edge can be
 * used). `planned` and `unavailable` regions and cores are left out.
 */
export function endpointsOf(regions) {
  const out = [];
  for (const region of regions ?? []) {
    if (!USABLE.has(region.status)) continue;
    for (const edge of region.edges ?? []) {
      out.push({ key: `edge:${edge.id}`, region: region.id, kind: 'edge', id: edge.id, name: edge.name, pingUrl: edge.pingUrl });
    }
    for (const core of region.cores ?? []) {
      if (!USABLE.has(core.status)) continue;
      out.push({ key: `core:${core.id}`, region: region.id, kind: 'core', id: core.id, name: core.name, pingUrl: core.pingUrl });
    }
  }
  return out;
}

/**
 * Sorts measured endpoints: edges before cores (the SDK uses a core only when
 * no edge answers), then by median round trip; failures last.
 */
export function rank(results) {
  const score = (r) => (r.rttMs == null ? Infinity : r.rttMs);
  return [...results].sort((a, b) => {
    if (a.rttMs != null && b.rttMs != null && a.kind !== b.kind) return a.kind === 'edge' ? -1 : 1;
    return score(a) - score(b);
  });
}

/** The endpoint the SDK is most likely to choose: the edge with the lowest round trip, else the closest core. */
export function likelyChoice(results) {
  return rank(results).find((r) => r.rttMs != null) ?? null;
}

/**
 * Words for one measurement. Thresholds are a choice of this page: below
 * 80 ms a call feels immediate, up to 200 ms people start to talk over each
 * other, above that they notice the delay. A wide spread next to a small
 * minimum means an unsteady path (Wi-Fi, mobile), not a distant one.
 */
export function describeRtt({ rttMs, minMs, jitterMs } = {}) {
  if (rttMs == null) return { label: 'no answer', level: 'bad' };
  const level = rttMs < 80 ? 'good' : rttMs < 200 ? 'fair' : 'slow';
  const label = { good: 'good', fair: 'fair', slow: 'far' }[level];
  const unsteady = jitterMs != null && minMs != null && jitterMs > 30 && jitterMs > minMs / 2;
  return { label: unsteady ? `${label}, unsteady` : label, level };
}

/** "Tokyo, JP (edge), 23 ms when chosen", from `room.connectionInfo` and the measured endpoints. */
export function connectionLine(info, results = []) {
  if (!info) return '';
  const match =
    info.via === 'edge' ? results.find((r) => r.kind === 'edge' && r.id === info.edgeId)
    : info.via === 'core' ? results.find((r) => r.kind === 'core' && r.id === info.coreId)
    : undefined;
  const where = match ? `${match.name} (${info.via})`
    : info.via === 'home' ? 'the region\'s own address'
    : `${info.edgeId ?? info.coreId ?? 'unknown'} (${info.via})`;
  return `Connected through ${where}${info.rttMs != null ? `, ${Math.round(info.rttMs)} ms when chosen` : ''}`;
}

/** Runs `task` over `items` with at most `limit` at a time, calling `onEach` as each one settles. */
export async function eachLimited(items, limit, task, onEach) {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next++];
      let result;
      try {
        result = { item, value: await task(item) };
      } catch (error) {
        result = { item, error };
      }
      onEach(result);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
