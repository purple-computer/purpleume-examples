# Requests counted per client (or reader) and per IP address, so one client
# cannot start readings without end or guess the reader's passcode. Rails'
# rate_limit keeps the counts in Rails.cache (Redis in production).
module RateLimits
  extend ActiveSupport::Concern

  class_methods do
    # At most `max` requests of this kind per client in `within`, and four
    # times that per IP address.
    def limit(kind, max, within, **only)
      rate_limit to: max, within: within, name: "#{kind}:id", by: -> { client_id || session.id.to_s.presence || request.remote_ip },
                 with: -> { too_many }, **only
      rate_limit to: max * 4, within: within, name: "#{kind}:ip", by: -> { request.remote_ip }, with: -> { too_many }, **only
    end
  end
end
