// GET /api/bookings/<id>?as=client|consultant: the booking's status. The
// pages ask every few seconds: the client's page to see the payment arrive
// from the webhook, both pages to know when the consultation can start and
// when it is over.
import { bookingView } from '../../../lib/views';

export default defineConsultationHandler(async (event) => {
  await limit(event, null, 'status', 120, 60);
  closeEndedRoomsSoon(event);
  const { booking, role } = await bookingFor(event);
  return bookingView(booking, role, Date.now());
});
