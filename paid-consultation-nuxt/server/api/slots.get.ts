// GET /api/slots: the slots a client can book.
import { publicSlots } from '../lib/views';

export default defineConsultationHandler(async (event) => {
  await limit(event, null, 'slots', 60, 60);
  closeEndedRoomsSoon(event);
  const now = Date.now();
  return { slots: publicSlots(await useStore().slots(now), currency(), now) };
});
