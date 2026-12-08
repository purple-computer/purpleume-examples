// What to do with each event, once. Replace the log lines with your own work.
//
// Answer within 10 seconds: anything slower belongs in a job queue. Put the
// event id in the job too, and have the job check it, because a queue can
// deliver a job twice as well.
export async function handleEvent(event) {
  const at = new Date(event.created * 1000).toISOString();
  const d = event.data ?? {};
  switch (event.type) {
    case 'room.started':
      console.log(`${at} room.started ${d.room.name}`);
      break;
    case 'room.finished':
      console.log(`${at} room.finished ${d.room.name}: ${d.usage?.participantMinutes} participant minutes`);
      break;
    case 'participant.joined':
      console.log(`${at} participant.joined ${d.room.name} ${d.participant.identity}`);
      break;
    case 'participant.left':
      console.log(`${at} participant.left ${d.room.name} ${d.participant.identity} (${d.reason})`);
      break;
    case 'moderation.flagged':
      console.log(`${at} moderation.flagged ${d.room.name} ${d.participant.identity}: ${d.category}, ${d.action}`);
      break;
    case 'webhook.test':
      console.log(`${at} webhook.test: ${d.message}`);
      break;
    default:
      // New event types can appear at any time: accept them.
      console.log(`${at} ${event.type}`);
  }
}
