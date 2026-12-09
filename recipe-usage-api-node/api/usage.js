// GET /api/usage?from=YYYY-MM-DD&to=YYYY-MM-DD&granularity=day|month
// GET /api/usage?...&format=csv
//
// The project's usage from GET /v1/usage, for your own dashboard: participant
// minutes and moderation minutes per day or month, and how much of the
// account's free allowance the current billing period has used. Admin only:
// the passcode as a Bearer token. Answers are kept for 5 minutes, so a busy
// dashboard does not call the API on every view.
import { ApiError, ConnectionError } from '@purpleume/server';

import { allow, clientIp, ConfigError, json, same } from '../lib/http.js';
import { adminPasscode, purpleume } from '../lib/purpleume.js';

export const MAX_DAYS = 92; // the longest range one request to GET /v1/usage covers
export const CACHE_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The checked range, in UTC days. Without dates: the last 30 days, today included. */
export function dateRange(query, now = Date.now()) {
  const to = query.get('to') || isoDay(now);
  if (!DATE_RE.test(to) || Number.isNaN(Date.parse(to))) return { error: 'Dates are YYYY-MM-DD' };
  const from = query.get('from') || isoDay(Date.parse(to) - 29 * DAY_MS);
  if (!DATE_RE.test(from) || Number.isNaN(Date.parse(from))) return { error: 'Dates are YYYY-MM-DD' };
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS;
  if (days < 0) return { error: 'from is after to' };
  if (days > MAX_DAYS) return { error: `Ask for at most ${MAX_DAYS} days at a time` };
  const granularity = query.get('granularity') || 'day';
  if (granularity !== 'day' && granularity !== 'month') return { error: 'granularity is day or month' };
  return { from, to, granularity };
}

// purpleume:excerpt start
const FREE_TIER_FIELDS = ['plan', 'periodStart', 'periodEnd', 'usedUsd', 'allowanceUsd', 'baseAllowanceUsd',
  'allowanceExceeded', 'billableUsd', 'spendingLimitUsd', 'spendingLimitReached'];
const cache = new Map(); // "from|to|granularity" -> { at, report }

/** GET /v1/usage for the range, from the cache when it is less than 5 minutes old. */
export async function readUsage({ from, to, granularity }, now = Date.now()) {
  const key = `${from}|${to}|${granularity}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.report;
  // Both dates are inclusive, in UTC. Today's row grows until the day ends.
  const report = await purpleume().usage.get({ from, to, granularity });
  if (cache.size > 100) cache.clear();
  cache.set(key, { at: now, report });
  return report;
}

/** The answer for the page: rows, totals, and the free allowance of this period. */
export function shape(report) {
  const free = report.freeTier;
  return {
    from: report.from,
    to: report.to,
    granularity: report.granularity,
    rows: report.data.map((r) => ({ period: r.period, participantMinutes: r.participantMinutes, moderationMinutes: r.moderationMinutes })),
    totals: report.totals,
    // The account's current billing period, all its projects together.
    // Amounts are US dollars as strings ("12.34"), as the API sends them; the
    // beta credit is alphaCreditUsd in the API.
    freeTier: free
      ? { ...Object.fromEntries(FREE_TIER_FIELDS.map((k) => [k, free[k] ?? null])), betaCreditUsd: free.alphaCreditUsd ?? null }
      : null,
  };
}
// purpleume:excerpt end

export function toCsv(report) {
  const lines = ['period,participant_minutes,moderation_minutes'];
  for (const r of report.data) lines.push(`${r.period},${r.participantMinutes},${r.moderationMinutes}`);
  return lines.join('\n') + '\n';
}

/** For the tests: forget the cached answers. */
export function clearCache() {
  cache.clear();
}

export async function GET(request) {
  try {
    // 30 requests a minute is plenty for people, and far too few to guess a
    // passcode of 12 characters or more.
    if (!allow(`usage:${clientIp(request)}`, 30, 60_000)) return json({ error: 'too many requests, slow down' }, 429);
    const given = (request.headers.get('authorization') ?? '').replace(/^Bearer /, '');
    if (!given || !same(given, adminPasscode())) return json({ error: 'Wrong passcode' }, 401);

    const query = new URL(request.url).searchParams;
    const range = dateRange(query);
    if (range.error) return json({ error: range.error }, 400);
    const report = await readUsage(range);
    if (query.get('format') === 'csv') {
      return new Response(toCsv(report), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="purpleume-usage-${range.from}-${range.to}.csv"`,
          'cache-control': 'no-store',
        },
      });
    }
    return json(shape(report));
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(err.message);
      return json({ error: err.message }, 500);
    }
    if (err instanceof ApiError) return json({ error: `${err.code}: ${err.message}` }, err.status >= 500 ? 502 : err.status);
    if (err instanceof ConnectionError) return json({ error: 'purpleUMe could not be reached' }, 502);
    throw err;
  }
}
