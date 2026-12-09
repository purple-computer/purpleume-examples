# frozen_string_literal: true

require "json"
require "net/http"
require_relative "purpleume_token"

# Who gets which grants, and the one method that issues a token, in either of
# the two ways: POST /v1/tokens, or signing locally. The routes in app.rb only
# do sign-in and JSON, so a rake task or a job can issue a token the same way.
module Tokens
  class NotAllowed < StandardError; end

  # The REST API refused or could not be reached.
  class Upstream < StandardError; end

  User = Struct.new(:id, :name, :role, keyword_init: true)

  API_BASE = "https://api.purpleume.com"

  # purpleume:excerpt start
  # Seconds a token can be used to join. People already in the call stay
  # connected after that; the page's getToken asks again when it reconnects.
  TTL = 600

  # What each role may do. Written out in full: anything left out of grants is
  # allowed. The page has no chat, so nobody gets the message grant.
  GRANTS = {
    "host" => { "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => false },
    "viewer" => { "publish" => false, "subscribe" => true, "sources" => [], "message" => false }
  }.freeze

  module_function

  # Which room: only the rooms of this app. Look up membership in your database here.
  def may_enter?(user, room, rooms)
    GRANTS.key?(user.role) && rooms.include?(room)
  end

  # A token for this user in this room. mode "rest" asks POST /v1/tokens,
  # mode "local" signs it here with the key derived from the API key secret.
  def mint_for(user, room, rooms, secret:, mode:, post: method(:post_json))
    raise NotAllowed, room unless may_enter?(user, room, rooms)

    # The identity and the grants come from the session, never from the request.
    claims = { room: room, identity: user.id, name: user.name, ttl: TTL, grants: GRANTS.fetch(user.role) }
    return PurpleumeToken.mint_token(secret, **claims) if mode == "local"

    status, body = post.call("#{API_BASE}/v1/tokens", secret, claims)
    raise Upstream, "POST /v1/tokens answered #{status}: #{body.dig("error", "code")}" unless status == 201

    body.fetch("token")
  end
  # purpleume:excerpt end

  # POST with the API key secret as the bearer token. Returns [status, parsed body].
  def post_json(url, secret, payload)
    uri = URI(url)
    req = Net::HTTP::Post.new(uri, "Authorization" => "Bearer #{secret}", "Content-Type" => "application/json")
    req.body = JSON.generate(payload)
    res = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 5, read_timeout: 10) do |http|
      http.request(req)
    end
    [res.code.to_i, (JSON.parse(res.body) rescue {})]
  rescue SystemCallError, IOError, Timeout::Error, OpenSSL::SSL::SSLError => e
    raise Upstream, "could not reach #{uri.host}: #{e.class}"
  end
end
