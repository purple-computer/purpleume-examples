// POST /api/host/token: the talent's camera and microphone for the whole event.
import { talentToken } from '../../lib/meeting';

export default defineFanMeetingHandler((event) => {
  requireHost(event);
  return { token: talentToken(useBooth()) };
});
