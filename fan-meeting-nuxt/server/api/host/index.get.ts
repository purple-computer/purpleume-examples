// GET /api/host: whether this browser is signed in as the talent or the staff.
export default defineFanMeetingHandler((event) => ({ signedIn: isHost(event) }));
