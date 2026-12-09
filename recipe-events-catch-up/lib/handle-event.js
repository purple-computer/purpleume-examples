// What to do with each event, once, whether it came by webhook or through the
// catch-up. Replace the log lines with your own work: attendance, session
// records, notices to staff.
//
// Throw to have the event tried again: by purpleUMe's retry when it came by
// webhook, or by the next catch-up run.
export async function handleEvent(event, source) {
  const at = new Date(event.created * 1000).toISOString();
  const d = event.data ?? {};
  const line = (text) => console.log(`${at} [${source}] ${event.type} ${text}`.trimEnd());
  switch (event.type) {
    case 'room.started':
      line(d.room.name);
      break;
    case 'room.finished':
      line(`${d.room.name}: ${d.usage?.participantMinutes ?? 0} participant minutes`);
      break;
    case 'participant.joined':
      line(`${d.room.name} ${d.participant.identity}`);
      break;
    case 'participant.left':
      line(`${d.room.name} ${d.participant.identity} (${d.reason})`);
      break;
    case 'moderation.flagged':
      line(`${d.room?.name} ${d.participant?.identity}: ${d.category}, ${d.action}`);
      break;
    default:
      // Types this app does not use, and types added later: accept them.
      line('');
  }
}
