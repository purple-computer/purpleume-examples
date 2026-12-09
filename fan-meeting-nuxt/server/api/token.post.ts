// POST /api/token: the fan's token, only while it is their turn.
import { fanToken } from '../lib/meeting';

export default defineFanMeetingHandler(async (event) => {
  const booth = useBooth();
  const t = await ticketOf(event, booth.store);
  if (!t) throw new HttpAnswer(401, 'redeem a ticket first');
  const token = fanToken(booth, t);
  if (!token) throw new HttpAnswer(403, 'It is not your turn.');
  return { token };
});
