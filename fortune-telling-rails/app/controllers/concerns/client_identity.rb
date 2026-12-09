# The client is anonymous: a random id in an encrypted cookie, made when they
# first start a reading. Their readings open only in the browser that holds it.
module ClientIdentity
  extend ActiveSupport::Concern

  COOKIE = :fortune_telling_client

  private

  def client_id
    id = cookies.encrypted[COOKIE]
    id if id.is_a?(String) && id.match?(/\Ac-[0-9a-f-]{36}\z/)
  end

  def client_id!
    client_id || "c-#{SecureRandom.uuid}".tap do |id|
      cookies.encrypted[COOKIE] = { value: id, expires: 180.days, httponly: true, same_site: :lax, secure: request.ssl? }
    end
  end
end
