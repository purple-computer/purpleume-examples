# Who a viewer is. Viewers are anonymous here: each gets a random id in a
# cookie on their first visit, and that is all the server knows about them.
# The server decides the identity; the browser never sends one.
module ViewerIdentity
  extend ActiveSupport::Concern

  COOKIE = "live-stage-viewer"
  COOKIE_VALUE = /\Ac-\h{8}-\h{4}-\h{4}-\h{4}-\h{12}\z/
  ID = /\Av-\h{32}\z/

  # A viewer's id as this application makes it (see viewer_id).
  def self.viewer_id?(value)
    value.is_a?(String) && ID.match?(value)
  end

  private

  # The viewer's id, which is also their identity in the room, or nil when
  # they have no cookie yet. With create: true, a new viewer gets a cookie.
  def viewer_id(create: false)
    return @viewer_id if defined?(@viewer_id)

    value = cookies[COOKIE]
    if !COOKIE_VALUE.match?(value.to_s) && create
      value = "c-#{SecureRandom.uuid}"
      cookies[COOKIE] = { value: value, expires: 30.days, httponly: true, same_site: :lax, secure: request.ssl? }
    end
    # Everyone in the room can see identities, so the identity is an HMAC of
    # the cookie value, not the value itself: with the cookie value, someone
    # could raise a hand or leave the stage as this viewer.
    @viewer_id = COOKIE_VALUE.match?(value.to_s) ? "v-#{OpenSSL::HMAC.hexdigest("SHA256", api_secret, "live-stage viewer\n#{value}")[0, 32]}" : nil
  end

  # Answers 404 to a request without the viewer's cookie.
  def require_viewer
    render json: { error: "join first" }, status: :not_found unless viewer_id
  end
end
