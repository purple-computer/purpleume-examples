# frozen_string_literal: true

require "json"
require "net/http"

# The two REST calls this app makes, with Net::HTTP and the API key secret as
# the Bearer token. purpleUMe has no Ruby SDK; see https://purpleume.com/docs/api/.
class PurpleumeApi
  BASE = "https://api.purpleume.com"

  # A non-2xx answer: its HTTP status and purpleUMe's error code (not_found, ...).
  class Error < StandardError
    attr_reader :status, :code

    def initialize(status, code, message)
      @status = status
      @code = code
      super("#{status} #{code}: #{message}")
    end
  end

  def initialize(secret, base: BASE)
    @secret = secret
    @base = URI(base)
  end

  # DELETE /v1/rooms/{room}/participants/{identity}: disconnects them. With
  # ban, the identity cannot join the room again until its tokens expire.
  def remove_participant(room, identity, ban: false)
    delete("/v1/rooms/#{escape(room)}/participants/#{escape(identity)}#{"?ban=true" if ban}")
  end

  # DELETE /v1/rooms/{room}: closes the room and disconnects everyone in it.
  def close_room(room)
    delete("/v1/rooms/#{escape(room)}")
  end

  private

  def escape(segment) = URI.encode_uri_component(segment)

  def delete(path)
    request = Net::HTTP::Delete.new(path)
    request["Authorization"] = "Bearer #{@secret}"
    request["Accept"] = "application/json"
    response = Net::HTTP.start(@base.host, @base.port, use_ssl: @base.scheme == "https",
                                                       open_timeout: 5, read_timeout: 10) { |http| http.request(request) }
    return if response.is_a?(Net::HTTPSuccess)

    error = JSON.parse(response.body.to_s)["error"] rescue nil
    raise Error.new(response.code.to_i, error&.dig("code") || "http_#{response.code}", error&.dig("message").to_s)
  end
end
