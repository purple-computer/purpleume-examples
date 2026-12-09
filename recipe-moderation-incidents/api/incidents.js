// GET /api/incidents?days=7&category=&room=: moderation incidents, newest
// first, and the identities flagged most often. Staff only (lib/staff.js).
//
// The REST API filters by room and time; the category is filtered here.
import { isValidRoom } from '@purpleume/server';

import { json } from '../lib/http.js';
import { purpleume } from '../lib/purpleume.js';
import { MAX_INCIDENTS, parseQuery, repeatOffenders, row } from '../lib/review.js';
import { staffOnly } from '../lib/staff.js';

// purpleume:excerpt start
export async function GET(request) {
  return staffOnly(request, async () => {
    const q = parseQuery(new URL(request.url).searchParams, isValidRoom);
    if (q.error) return json({ error: q.error }, 400);

    // listAllIncidents follows nextCursor page by page (GET /v1/moderation/incidents).
    const rows = [];
    let truncated = false;
    for await (const incident of purpleume().moderation.listAllIncidents({ since: q.since, room: q.room, limit: 200 })) {
      if (q.category && incident.category !== q.category) continue;
      if (rows.length === MAX_INCIDENTS) {
        truncated = true;
        break;
      }
      rows.push(row(incident));
    }
    return json({ incidents: rows, offenders: repeatOffenders(rows), truncated });
  });
}
// purpleume:excerpt end
