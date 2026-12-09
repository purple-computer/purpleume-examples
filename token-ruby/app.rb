# frozen_string_literal: true

# A Sinatra token endpoint for purpleUMe: sign-in, POST /api/token and a test
# page. Tokens come from POST /v1/tokens (TOKEN_MODE=rest) or are signed here
# (TOKEN_MODE=local); no purpleUMe SDK is needed either way.

require "json"
require "openssl"
require "securerandom"
require "sinatra/base"
require_relative "lib/tokens"

class TokenApp < Sinatra::Base
  ROOM_RE = /\A[A-Za-z0-9_.:-]{1,128}\z/
  NAME_MAX = 40

  set :public_folder, File.join(__dir__, "public")
  set :show_exceptions, false
  set :raise_errors, false
  set :host_authorization, { permitted_hosts: [] }

  # The settings, read once from ENV (config.ru) or set by the tests.
  def self.configure_from(env)
    secret = env.fetch("PURPLEUME_API_SECRET", "").strip
    set :api_secret, secret
    set :host_passcode, env.fetch("HOST_PASSCODE", "")
    set :viewer_passcode, env.fetch("VIEWER_PASSCODE", "")
    set :rooms, env.fetch("ROOMS", "lobby").split(",").map(&:strip).reject(&:empty?)
    set :token_mode, env.fetch("TOKEN_MODE", "").strip.then { |m| m.empty? ? "rest" : m }
    # How POST /v1/tokens is sent; the tests put a stand-in here.
    set :token_post, Tokens.method(:post_json)
    set :ready, !secret.empty? && settings.host_passcode.length >= 12 && %w[rest local].include?(settings.token_mode)
  end

  helpers do
    def error!(status, message)
      halt status, { "Content-Type" => "application/json" }, JSON.generate(error: message)
    end

    def json_body
      data = JSON.parse(request.body.read(4097).to_s)
      data.is_a?(Hash) ? data : {}
    rescue JSON::ParserError
      {}
    end

    # Compares in constant time; hashing first makes both sides the same length.
    def same?(given, want)
      return false if want.empty?

      Rack::Utils.secure_compare(OpenSSL::Digest::SHA256.hexdigest(given.to_s), OpenSSL::Digest::SHA256.hexdigest(want))
    end

    def not_ready!
      error!(500, "Set PURPLEUME_API_SECRET, HOST_PASSCODE (12 characters or more) and TOKEN_MODE (rest or local) on the server")
    end
  end

  before "/api/*" do
    headers "Cache-Control" => "no-store"
    content_type :json
  end

  get "/healthz" do
    "ok"
  end

  get "/" do
    send_file File.join(settings.public_folder, "index.html")
  end

  # Stand-in for your sign-in (Devise, OmniAuth or your identity provider): a passcode per role.
  post "/api/login" do
    not_ready! unless settings.ready
    body = json_body
    name = body["name"].is_a?(String) ? body["name"].strip : ""
    error!(400, "name: 1 to #{NAME_MAX} characters") if name.empty? || name.length > NAME_MAX || name.match?(/[\x00-\x1f\x7f]/)
    role = if same?(body["passcode"], settings.host_passcode) then "host"
           elsif same?(body["passcode"], settings.viewer_passcode) then "viewer"
           end
    error!(401, "wrong passcode") unless role
    # The identity is made here once and kept in the session, so every token
    # of this sign-in, and every reconnect, is the same participant.
    session.clear
    session["user"] = { "id" => "user-#{SecureRandom.hex(6)}", "name" => name, "role" => role }
    JSON.generate(identity: session["user"]["id"], name: name, role: role, rooms: settings.rooms)
  end

  post "/api/logout" do
    session.clear
    204
  end

  # Who: the session. Nobody without one gets a token.
  before "/api/token" do
    not_ready! unless settings.ready
    error!(401, "sign in first") unless session["user"].is_a?(Hash)
  end

  post "/api/token" do
    user = Tokens::User.new(**session["user"].transform_keys(&:to_sym))
    room = json_body["room"]
    error!(400, "room: 1 to 128 characters of A-Z a-z 0-9 _ . : -") unless room.is_a?(String) && ROOM_RE.match?(room)
    begin
      token = Tokens.mint_for(user, room, settings.rooms,
                              secret: settings.api_secret, mode: settings.token_mode, post: settings.token_post)
    rescue Tokens::NotAllowed
      error!(403, "you may not enter this room")
    rescue Tokens::Upstream => e
      warn e.message
      error!(502, "could not get a token from purpleUMe")
    end
    puts "token #{user.id} #{user.role} #{room} (#{settings.token_mode})"
    JSON.generate(token: token, room: room, identity: user.id, role: user.role)
  end

  not_found do
    content_type :json
    JSON.generate(error: "not found")
  end
end
