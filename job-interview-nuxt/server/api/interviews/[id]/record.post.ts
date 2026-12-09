import { startRecording } from '../../../lib/actions';

// POST /api/interviews/<id>/record: ask the Go recorder to join the room.
export default defineInterviewHandler(async (event) =>
  answer(event, await startRecording(useKv(), recorderSettings(), interviewerOf(event), interviewId(event))),
);
