// What this receiver does with an event. Replace the console.log calls with
// your own work. The same function runs for webhook deliveries and for events
// recovered by catch-up.
//
// Answer within 10 seconds: anything slower belongs in a queue that you
// process after answering.
export async function handleEvent(event, via) {
  const prefix = `[${via}] ${new Date(event.created * 1000).toISOString()} ${event.type}`;
  switch (event.type) {
    case 'webhook.test':
      console.log(`${prefix}: ${event.data.message}`);
      break;
    case 'room.started':
      console.log(`${prefix} ${event.data.room.name}`);
      break;
    case 'room.finished':
      console.log(`${prefix} ${event.data.room.name}, ${event.data.usage.participantMinutes} participant minutes`);
      break;
    case 'participant.joined':
      console.log(`${prefix} ${event.data.room.name} ${event.data.participant.identity}`);
      break;
    case 'participant.left':
      console.log(`${prefix} ${event.data.room.name} ${event.data.participant.identity} (${event.data.reason})`);
      break;
    case 'track.published':
    case 'track.unpublished':
      console.log(`${prefix} ${event.data.room.name} ${event.data.participant.identity} ${event.data.track.source}`);
      break;
    case 'moderation.flagged':
      console.log(`${prefix} ${event.data.room.name} ${event.data.participant.identity}: ${event.data.category}, ${event.data.action}`);
      break;
    default:
      // New event types can appear at any time. Accept them; store or ignore.
      console.log(prefix);
  }
}
