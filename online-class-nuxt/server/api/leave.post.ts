// POST /api/leave: a student leaves the class. To come back they join again
// with the code, as a new student.
export default defineClassHandler(async (event) => {
  await endSession(event);
  setResponseStatus(event, 204);
  return null;
});
