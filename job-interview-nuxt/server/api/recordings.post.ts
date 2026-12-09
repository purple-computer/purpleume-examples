import { reportRecording } from '../lib/actions';
import { fromRecorder } from '../lib/recorder';

// POST /api/recordings {"room", "files", "error"?}: the recorder reports that
// it left the room and closed its files. Only the recorder has the secret.
export default defineInterviewHandler(async (event) => {
  const authorized = fromRecorder(recorderSettings().secret, getHeader(event, 'authorization'));
  return answer(event, await reportRecording(useKv(), authorized, authorized ? await jsonBody(event) : null));
});
