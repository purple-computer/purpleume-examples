# frozen_string_literal: true

require "net/http"
require "json"
require "erb"

module Purpleume
  # The few calls of purpleUMe's REST API (https://api.purpleume.com/v1) this
  # application makes, with Net::HTTP and the API key secret as the bearer token.
  class Client
    BASE_URL = "https://api.purpleume.com"

    # An error answer of the API: status, and the "code" of its JSON body (not_found, ...).
    class ApiError < StandardError
      attr_reader :status, :code

      def initialize(status, code, message)
        super("#{status} #{code}: #{message}")
        @status = status
        @code = code
      end
    end

    # Sends a request with Net::HTTP and returns [status, body].
    def self.net_http(method, url, headers, body)
      uri = URI(url)
      Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 5, read_timeout: 10) do |http|
        request = Net::HTTPGenericRequest.new(method, !body.nil?, true, uri.request_uri, headers)
        request.body = body
        response = http.request(request)
        [response.code.to_i, response.body.to_s]
      end
    end

    # What sends the requests: anything with call(method, url, headers, body).
    # The tests put a stand-in here.
    class_attribute :transport, default: method(:net_http)

    def initialize(api_secret, base_url: BASE_URL)
      @api_secret = api_secret
      @base_url = base_url
    end

    # Disconnects a participant. With ban: true the identity cannot join the
    # room again until its current tokens expire.
    def remove_participant(room, identity, ban: false)
      request("DELETE", "#{participant_path(room, identity)}#{"?ban=true" if ban}")
    end

    # Stops (muted: true) or resumes forwarding a participant's tracks, for the given sources.
    def mute_participant(room, identity, muted:, sources: nil)
      request("POST", "#{participant_path(room, identity)}/mute", { muted: muted, sources: sources }.compact)
    end

    # Sends a message to everyone in the room, or only to the identities in to:.
    def send_message(room, topic:, payload:, to: nil)
      request("POST", "#{room_path(room)}/messages", { topic: topic, payload: payload, to: to }.compact)
    end

    # Closes the room, which disconnects everyone in it.
    def close_room(room)
      request("DELETE", room_path(room))
    end

    private

    def room_path(room)
      "/v1/rooms/#{ERB::Util.url_encode(room)}"
    end

    def participant_path(room, identity)
      "#{room_path(room)}/participants/#{ERB::Util.url_encode(identity)}"
    end

    def request(method, path, body = nil)
      headers = { "authorization" => "Bearer #{@api_secret}", "accept" => "application/json" }
      headers["content-type"] = "application/json" if body
      status, text = transport.call(method, "#{@base_url}#{path}", headers, body && JSON.generate(body))
      parsed = text.to_s.empty? ? nil : (JSON.parse(text) rescue nil)
      return parsed if status.between?(200, 299)

      # Errors come as {"error": {"code": ..., "message": ...}}.
      error = parsed.is_a?(Hash) && parsed["error"].is_a?(Hash) ? parsed["error"] : {}
      code = error["code"].presence || (status == 404 ? "not_found" : "http_#{status}")
      raise ApiError.new(status, code, error["message"].to_s)
    end
  end
end
