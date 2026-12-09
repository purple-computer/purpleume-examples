# frozen_string_literal: true

require "net/http"
require "json"

# The one REST call this app makes: close a room, which disconnects whoever
# is still in it. DELETE /v1/rooms/{room} with the API key secret as Bearer.
class PurpleumeRest
  class Error < StandardError; end

  BASE = "https://api.purpleume.com"

  def initialize(secret, base: BASE)
    @secret = secret
    @base = URI(base)
  end

  def close_room(room)
    raise ArgumentError, "bad room name" unless PurpleumeToken::ROOM_RE.match?(room)

    request = Net::HTTP::Delete.new("/v1/rooms/#{room}")
    request["Authorization"] = "Bearer #{@secret}"
    response = Net::HTTP.start(@base.host, @base.port, use_ssl: @base.scheme == "https", open_timeout: 5, read_timeout: 10) do |http|
      http.request(request)
    end
    # 404: nobody is in the room, which counts as closed.
    return if response.is_a?(Net::HTTPSuccess) || response.code == "404"

    code = (JSON.parse(response.body).dig("error", "code") rescue nil)
    raise Error, "DELETE /v1/rooms/#{room} answered #{response.code}#{code ? " #{code}" : ""}"
  end
end
