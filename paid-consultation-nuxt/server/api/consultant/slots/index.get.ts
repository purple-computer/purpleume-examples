// GET /api/consultant/slots: every slot that has not ended, with its booking.
import { consultantSlots } from '../../../lib/views';

export default defineConsultationHandler(async (event) => {
  requireConsultant(event);
  await limit(event, null, 'consultant', 120, 60);
  closeEndedRoomsSoon(event);
  const now = Date.now();
  return { slots: consultantSlots(await useStore().slots(now), currency(), now) };
});
