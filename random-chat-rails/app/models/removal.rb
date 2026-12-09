# Takes someone out of the call and out of matching: after a report, or when
# moderation flags them.
class Removal
  def initialize(matchmaker, purpleume)
    @matchmaker = matchmaker
    @purpleume = purpleume
  end

  def remove_and_ban(room, identity, ip)
    # Out of matching for a day, with their IP address when it is known. This
    # comes first, so that they stay out even if the request below fails.
    @matchmaker.ban(identity, ip.to_s)
    # Out of the room now, and kept out of it until their token expires.
    @purpleume.remove_participant(room, identity, ban: true)
  rescue Purpleume::Client::ApiError => e
    # not_found: they had already left.
    raise unless e.code == "not_found"
  end
end
