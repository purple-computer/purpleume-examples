// The role in a participant's metadata. The token route puts it there from
// the Zoom payload (role_type), so every page can show who the host is.
// Showing it is all the page does: api/host.js checks the seat, not this.
export function roleOf(metadata: string | undefined): 'host' | 'participant' {
  try {
    return JSON.parse(metadata ?? '{}').role === 'host' ? 'host' : 'participant';
  } catch {
    return 'participant';
  }
}
