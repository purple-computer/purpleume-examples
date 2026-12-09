// The reader's mock sign-in: one passcode, CONSULTANT_PASSCODE. Replace it
// with your real sign-in (see the README).

// GET /api/reader/session: whether the reader is signed in.
export default defineFortuneHandler((event) => ({ signedIn: isReader(event) }));
