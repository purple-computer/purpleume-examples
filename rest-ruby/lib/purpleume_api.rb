# frozen_string_literal: true

require "json"
require "net/http"
require "uri"

# A small client for the purpleUMe REST API with Net::HTTP: the calls the
# console needs, each one HTTP request (the lists follow nextCursor).
# There is no Ruby SDK; this is the whole of it.
class PurpleumeApi
  # The API answered with an error, or could not be reached (status 0).
  class Error < StandardError
    attr_reader :status, :code

    def initialize(status, code, message)
      @status = status
      @code = code
      super(message)
    end
  end

  NAME_RE = /\A[A-Za-z0-9_.:-]{1,128}\z/
  IDENTITY_RE = /\A[A-Za-z0-9_.:@-]{1,128}\z/
  SOURCES = %w[camera microphone screen].freeze

  # transport: how a request is sent; the tests pass a stand-in.
  def initialize(secret, base: "https://api.purpleume.com", transport: nil)
    @secret = secret
    @base = URI(base)
    @transport = transport || method(:send_http)
  end

  # purpleume:excerpt start
  # GET /v1/rooms, every page. Only rooms with someone in them are listed.
  def rooms = all("/v1/rooms", { "limit" => 200 })

  # GET /v1/rooms/{room}: 404 not_found when nobody is in it.
  def room(name) = call(:get, "/v1/rooms/#{seg(name, NAME_RE)}")

  # GET /v1/rooms/{room}/participants, every page, earliest join first.
  def participants(room) = all("/v1/rooms/#{seg(room, NAME_RE)}/participants", { "limit" => 500 })

  # DELETE /v1/rooms/{room}/participants/{identity}. With ban, the identity
  # cannot join this room again until its current tokens expire.
  def remove(room, identity, ban: false)
    call(:delete, "/v1/rooms/#{seg(room, NAME_RE)}/participants/#{seg(identity, IDENTITY_RE)}", query: ban ? { "ban" => "true" } : {})
  end

  # POST .../mute: holds for this identity and these sources until the room
  # closes, even if they publish again or rejoin. Only the server lifts it.
  def mute(room, identity, muted:, sources: nil)
    raise Error.new(400, "invalid_request", "sources: camera, microphone, screen") if sources && (sources - SOURCES).any?

    body = { "muted" => muted }
    body["sources"] = sources if sources
    call(:post, "/v1/rooms/#{seg(room, NAME_RE)}/participants/#{seg(identity, IDENTITY_RE)}/mute", body: body)
  end

  # POST /v1/rooms/{room}/messages: to everyone with messages open, without a sender, not stored.
  def send_message(room, payload, topic: "announcements")
    raise Error.new(400, "invalid_request", "payload: 1 to 4096 bytes") if payload.to_s.empty? || payload.bytesize > 4096

    call(:post, "/v1/rooms/#{seg(room, NAME_RE)}/messages", body: { "payload" => payload, "topic" => topic })
  end

  # DELETE /v1/rooms/{room}: disconnects everyone.
  def close(room) = call(:delete, "/v1/rooms/#{seg(room, NAME_RE)}")
  # purpleume:excerpt end

  # POST /v1/tokens: a connection token signed by purpleUMe.
  def create_token(room:, identity:, ttl:, grants:, name: nil)
    body = { "room" => room, "identity" => identity, "ttl" => ttl, "grants" => grants }
    body["name"] = name if name
    call(:post, "/v1/tokens", body: body)
  end

  # GET /v1/events since a time, oldest first, every page up to max.
  def events(since:, type: nil, max: 1000)
    query = { "since" => since.utc.strftime("%Y-%m-%dT%H:%M:%SZ"), "limit" => 200 }
    query["type"] = type if type
    all("/v1/events", query, max: max)
  end

  private

  def seg(value, pattern)
    raise Error.new(400, "invalid_request", "not a valid name: #{value.inspect}") unless pattern.match?(value.to_s)

    value
  end

  def all(path, query, max: Float::INFINITY)
    items = []
    cursor = nil
    loop do
      page = call(:get, path, query: cursor ? query.merge("cursor" => cursor) : query)
      items.concat(page.fetch("data"))
      cursor = page["nextCursor"]
      return items if cursor.nil? || cursor.empty? || items.length >= max
    end
  end

  # Returns the parsed body (nil for 204), or raises Error with the API's code.
  def call(verb, path, query: {}, body: nil)
    status, text = @transport.call(verb, path, query, body && JSON.generate(body))
    data = text.to_s.empty? ? nil : (JSON.parse(text) rescue nil)
    return data if status.between?(200, 299)

    err = data.is_a?(Hash) ? data["error"] || {} : {}
    raise Error.new(status, err["code"] || "http_#{status}", err["message"] || "HTTP #{status}")
  end

  def send_http(verb, path, query, body)
    uri = @base.dup
    uri.path = path
    uri.query = query.empty? ? nil : URI.encode_www_form(query)
    req = { get: Net::HTTP::Get, post: Net::HTTP::Post, delete: Net::HTTP::Delete }.fetch(verb).new(uri)
    req["Authorization"] = "Bearer #{@secret}"
    req["Accept"] = "application/json"
    if body
      req["Content-Type"] = "application/json"
      req.body = body
    end
    res = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 5, read_timeout: 10) do |http|
      http.request(req)
    end
    [res.code.to_i, res.body]
  rescue SystemCallError, IOError, Timeout::Error, OpenSSL::SSL::SSLError => e
    raise Error.new(0, "unreachable", "could not reach #{uri.host}: #{e.class}")
  end
end
