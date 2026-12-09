import { meetingToken } from '../../../lib/tokens';

// POST /api/meetings/<id>/token: a token for the meeting's room. The page
// calls it to join, and the SDK calls it again (getToken) when it reconnects.
export default defineMeetingHandler((event) =>
  answer(event, meetingToken(useAccessToken(), apiSecret(), getRouterParam(event, 'id') ?? '', attendeeOf(event))),
);
