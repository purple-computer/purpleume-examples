// The role in a peer's metadata. The token route puts it there, so every page
// can show who the host is (was: the peer's appData in your newPeer
// notification). Showing it is all the page does: api/host.js checks the
// seat, not this.
export function roleOf(metadata: string | undefined): 'host' | 'participant' {
  try {
    return JSON.parse(metadata ?? '{}').role === 'host' ? 'host' : 'participant';
  } catch {
    return 'participant';
  }
}
