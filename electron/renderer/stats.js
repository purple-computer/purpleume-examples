// The diagnostics panel's text, from room.getStats(), kept apart from the
// page so that it can be tested. Paste it into a support request.

const kbps = (bits) => `${Math.round(bits / 1000)} kbit/s`;

/** Lines for the panel. `info` is { region, via } from the room. */
export function formatStats(stats, info = {}) {
  return [
    `Region: ${info.region ?? '?'} (via ${info.via ?? '?'})`,
    `Round trip: ${stats.rttMs === null ? 'n/a' : `${Math.round(stats.rttMs)} ms`}`,
    `Packet loss: ${stats.packetLoss === null ? 'n/a' : `${(stats.packetLoss * 100).toFixed(1)} %`}`,
    `Sending: ${kbps(stats.bitrateUp)}   Receiving: ${kbps(stats.bitrateDown)}`,
    `Connection: ${stats.connectionType ?? 'n/a'}`,
  ].join('\n');
}
