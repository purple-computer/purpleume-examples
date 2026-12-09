// POST /api/host/sign-in {passcode}: the host's sign-in. Replace it with your
// own sign-in; see the README.
export default defineLiveStageHandler(async (event) => {
  // Few attempts per IP address, so the passcode cannot be guessed quickly.
  const ip = clientIp(event) || 'local';
  if (!(await useStore().hit(`sign-in:ip:${ip}`, 10, 600))) throw new HttpAnswer(429, 'too many attempts, wait 10 minutes');
  if (!signInHost(event, (await jsonBody(event)).passcode)) throw new HttpAnswer(401, 'wrong passcode');
});
