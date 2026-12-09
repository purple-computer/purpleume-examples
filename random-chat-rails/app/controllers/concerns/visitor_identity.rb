# Who a visitor is. People are anonymous here: each gets a random id in a
# cookie on their first match request, and that is all the server knows about
# them. The server decides the identity; the browser never sends one.
module VisitorIdentity
  extend ActiveSupport::Concern

  COOKIE = "random-chat-id"
  COOKIE_VALUE = /\Au-\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/

  private

  # The visitor's identity in the room, or nil when they have no cookie yet.
  # With create: true, a new visitor gets a cookie.
  def visitor(create: false)
    return @visitor if defined?(@visitor)

    value = cookies[COOKIE]
    if !COOKIE_VALUE.match?(value.to_s) && create
      value = "u-#{SecureRandom.uuid}"
      cookies[COOKIE] = { value: value, expires: 30.days, httponly: true, same_site: :lax, secure: request.ssl? }
    end
    @visitor = COOKIE_VALUE.match?(value.to_s) ? identity_of(value) : nil
  end

  # The identity is not the cookie value itself: the other person in the call
  # sees the identity, and with the cookie value they could act as this visitor
  # (leave their match, report as them). An HMAC cannot be turned back into it.
  def identity_of(cookie_value)
    "v-#{OpenSSL::HMAC.hexdigest("SHA256", api_secret, "random-chat identity\n#{cookie_value}")[0, 32]}"
  end

  # The client's IP address as the hosting platform reports it, or "" on your
  # computer, where everyone shares the loopback address.
  def visitor_ip
    ip = request.remote_ip.to_s
    Matchmaker.loopback?(ip) ? "" : ip
  end
end
