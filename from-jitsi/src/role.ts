// The role in a participant's metadata. The token route puts it there from
// the Jitsi claims (context.user.moderator), so every page can show who
// moderates. Showing it is all the page does: api/moderate.js checks the
// seat, not this.
export function roleOf(metadata: string | undefined): 'moderator' | 'participant' {
  try {
    return JSON.parse(metadata ?? '{}').role === 'moderator' ? 'moderator' : 'participant';
  } catch {
    return 'participant';
  }
}
