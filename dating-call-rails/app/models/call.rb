# One call between two people. Its id is also the name of its room: a new one
# for every call. Times are milliseconds since the epoch.
class Call
  RINGING = "ringing"
  ACTIVE = "active"
  ENDED = "ended"

  # How long a call rings before it counts as missed.
  RING_SECONDS = 30
  # A person in a call who has not asked about it for this long has left.
  GONE_SECONDS = 20

  ATTRIBUTES = %i[id caller callee state created caller_seen callee_seen reason ended_by].freeze
  attr_accessor(*ATTRIBUTES)

  # reason: why it ended (canceled, declined, missed, hung_up, lost, reported or moderation).
  def initialize(id:, caller:, callee:, state:, created:, caller_seen:, callee_seen: 0, reason: nil, ended_by: nil)
    @id, @caller, @callee, @state = id, caller, callee, state
    @created, @caller_seen, @callee_seen = created, caller_seen, callee_seen
    @reason, @ended_by = reason, ended_by
  end

  # As stored in the cache: plain values.
  def to_h = ATTRIBUTES.to_h { |a| [a, public_send(a)] }

  def self.from_h(hash) = new(**hash.transform_keys(&:to_sym).slice(*ATTRIBUTES))

  # The other person in the call, or nil when user is not in it.
  def peer_of(user)
    case user
    when caller then callee
    when callee then caller
    end
  end

  def has?(user) = !peer_of(user).nil?

  def ended? = state == ENDED

  # Whether a call that rings or is active should end now, and why: nobody
  # answered, or one of the two stopped asking (closed the page). The store
  # calls this whenever it reads a call, so no timer is needed.
  def expiry(now)
    return nil if ended?

    gone = GONE_SECONDS * 1000
    if state == RINGING
      return "missed" if now - created > RING_SECONDS * 1000

      return now - caller_seen > gone ? "canceled" : nil
    end
    now - caller_seen > gone || now - callee_seen > gone ? "lost" : nil
  end

  # What the page needs to know about the call, from one user's side.
  def view_for(user)
    peer = peer_of(user).to_s
    {
      id: id, state: state, reason: reason,
      direction: caller == user ? "outgoing" : "incoming",
      peer: { id: peer, name: Members.name(peer) },
      endedByMe: ended_by == user
    }
  end
end
