# frozen_string_literal: true

require "json"
require "net/http"

# The REST calls this app makes, with Net::HTTP and the API key secret as the
# Bearer token. purpleUMe has no Ruby SDK; see https://purpleume.com/docs/api/.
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

  # DELETE /v1/rooms/{room}: closes the room and disconnects everyone in it.
  def close_room(room)
    request(Net::HTTP::Delete, "/v1/rooms/#{escape(room)}")
  end

  # POST /v1/rooms/{room}/messages: a message to everyone in the room who has
  # messages open (or to the identities in `to`). It arrives without `from`.
  def send_message(room, payload, topic:, to: nil)
    body = { payload:, topic: }
    body[:to] = to if to
    request(Net::HTTP::Post, "/v1/rooms/#{escape(room)}/messages", body)
  end

  private

  def escape(segment) = URI.encode_uri_component(segment)

  def request(type, path, body = nil)
    request = type.new(path)
    request["Authorization"] = "Bearer #{@secret}"
    request["Accept"] = "application/json"
    if body
      request["Content-Type"] = "application/json"
      request.body = JSON.generate(body)
    end
    response = Net::HTTP.start(@base.host, @base.port, use_ssl: @base.scheme == "https",
                                                       open_timeout: 5, read_timeout: 10) { |http| http.request(request) }
    return if response.is_a?(Net::HTTPSuccess)

    error = JSON.parse(response.body.to_s)["error"] rescue nil
    raise Error.new(response.code.to_i, error&.dig("code") || "http_#{response.code}", error&.dig("message").to_s)
  end
end
