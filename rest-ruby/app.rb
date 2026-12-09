# frozen_string_literal: true

# An operator console for purpleUMe rooms in Sinatra, over the REST API
# without an SDK: list the live rooms, look into one, remove or ban a
# participant, mute a microphone, send an announcement, close a room, mint a
# token to look in yourself, and read the recent events. The page
# (public/index.html) calls the JSON routes below with the operator passcode;
# cli.rb makes the same calls from a terminal.

require "json"
require "openssl"
require "sinatra/base"
require_relative "lib/purpleume_api"

class ConsoleApp < Sinatra::Base
  TOKEN_TTL = 600 # seconds a token minted here can be used to join
  MAX_FAILURES = 10
  FAILURE_WINDOW = 60

  set :public_folder, File.join(__dir__, "public")
  set :static, true
  set :show_exceptions, false
  set :raise_errors, false
  set :host_authorization, { permitted_hosts: [] }
  set :failures, {}
  set :failures_lock, Mutex.new

  # The settings, read once from ENV (config.ru) or set by the tests.
  def self.configure_from(env, transport: nil)
    secret = env.fetch("PURPLEUME_API_SECRET", "").strip
    set :api, secret.empty? ? nil : PurpleumeApi.new(secret, transport: transport)
    set :passcode, env.fetch("ADMIN_PASSCODE", "")
    settings.failures.clear
  end

  helpers do
    def error!(status, message, extra = {})
      halt status, { "Content-Type" => "application/json", "Cache-Control" => "no-store" }, JSON.generate({ error: message }.merge(extra))
    end

    def api
      settings.api || error!(500, "Set PURPLEUME_API_SECRET (see .env.example)")
    end

    def json_body
      data = JSON.parse(request.body.read(8193).to_s)
      data.is_a?(Hash) ? data : {}
    rescue JSON::ParserError
      {}
    end

    def client_ip
      # Render and Railway put the client's address first in X-Forwarded-For.
      request.env["HTTP_X_FORWARDED_FOR"].to_s.split(",").first&.strip || request.ip
    end

    # One JSON line per action. A real back office keeps this in a database,
    # with who did it and why.
    def audit(action, room, identity = "")
      puts JSON.generate(time: Time.now.to_i, action: action, room: room, identity: identity, from: client_ip)
    end

    def row_room(r) = r.slice("name", "region", "participantCount", "createdAt", "moderated")

    def row_participant(p)
      tracks = (p["tracks"] || []).map { |t| t.slice("sid", "kind", "source", "muted") }
      { "identity" => p["identity"], "name" => p["name"], "joinedAt" => p["joinedAt"], "tracks" => tracks }
    end
  end

  # Lets a request through only with "Authorization: Bearer <ADMIN_PASSCODE>".
  # The page keeps the passcode in sessionStorage and sends it as a header,
  # not a cookie, so another site cannot make the browser call these routes.
  before "/api/*" do
    content_type :json
    headers "Cache-Control" => "no-store"
    expected = settings.passcode
    error!(500, "Set ADMIN_PASSCODE to at least 12 characters (see .env.example)") if expected.length < 12
    ip = client_ip
    now = Time.now.to_f
    recent = settings.failures_lock.synchronize { (settings.failures[ip] || []).select { |t| t > now - FAILURE_WINDOW } }
    error!(429, "too many wrong passcodes, wait a minute") if recent.length >= MAX_FAILURES
    given = request.env["HTTP_AUTHORIZATION"].to_s.delete_prefix("Bearer ")
    unless Rack::Utils.secure_compare(OpenSSL::Digest::SHA256.hexdigest(given), OpenSSL::Digest::SHA256.hexdigest(expected))
      settings.failures_lock.synchronize { settings.failures[ip] = recent + [now] }
      error!(401, "wrong passcode")
    end
  end

  # The REST API's own status and stable code, so the page can show
  # not_found or rate_limited as they are.
  error PurpleumeApi::Error do
    e = env["sinatra.error"]
    status e.status.between?(400, 499) ? e.status : 502
    content_type :json
    headers "Cache-Control" => "no-store"
    JSON.generate(error: e.code, message: e.message)
  end

  get "/healthz" do
    content_type :json
    JSON.generate(ok: true)
  end

  get "/" do
    send_file File.join(settings.public_folder, "index.html")
  end

  get "/api/rooms" do
    JSON.generate(rooms: api.rooms.map { |r| row_room(r) })
  end

  get "/api/rooms/:room" do
    info = api.room(params[:room])
    people = api.participants(params[:room])
    JSON.generate(room: row_room(info), participants: people.map { |p| row_participant(p) })
  end

  delete "/api/rooms/:room/participants/:identity" do
    ban = params[:ban] == "true"
    api.remove(params[:room], params[:identity], ban: ban)
    audit(ban ? "remove and ban" : "remove", params[:room], params[:identity])
    204
  end

  post "/api/rooms/:room/participants/:identity/mute" do
    body = json_body
    error!(400, "muted: true or false") unless [true, false].include?(body["muted"])
    api.mute(params[:room], params[:identity], muted: body["muted"], sources: body["sources"])
    audit(body["muted"] ? "mute" : "unmute", params[:room], params[:identity])
    204
  end

  delete "/api/rooms/:room" do
    api.close(params[:room])
    audit("close room", params[:room])
    204
  end

  post "/api/rooms/:room/messages" do
    body = json_body
    api.send_message(params[:room], body["payload"].to_s, topic: body["topic"] || "announcements")
    audit("message", params[:room])
    204
  end

  # A token for an operator who wants to look into a room, from POST
  # /v1/tokens. By default it can only watch and listen; with publish it may
  # also send camera and microphone, for testing a room.
  post "/api/tokens" do
    body = json_body
    grants = if body["publish"] == true
               { "publish" => true, "subscribe" => true, "sources" => %w[camera microphone], "message" => false }
             else
               { "publish" => false, "subscribe" => true, "sources" => [], "message" => false }
             end
    res = api.create_token(room: body["room"].to_s, identity: body["identity"].to_s, name: body["name"], ttl: TOKEN_TTL, grants: grants)
    audit("token", body["room"].to_s, body["identity"].to_s)
    JSON.generate(token: res["token"], expiresAt: res["expiresAt"])
  end

  # The newest events of the last hour (GET /v1/events lists oldest first).
  get "/api/events" do
    minutes = params.fetch("minutes", "60").to_i.clamp(1, 1440)
    events = api.events(since: Time.now - (minutes * 60), type: params["type"])
    rows = events.last(50).reverse.map do |e|
      d = e["data"] || {}
      { "id" => e["id"], "type" => e["type"], "created" => e["created"], "room" => d.dig("room", "name"),
        "identity" => d.dig("participant", "identity"), "reason" => d["reason"] }
    end
    JSON.generate(events: rows, listed: events.length)
  end

  not_found do
    content_type :json
    JSON.generate(error: "not found")
  end
end
