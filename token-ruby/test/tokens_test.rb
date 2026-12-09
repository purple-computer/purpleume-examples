# frozen_string_literal: true

require "test_helper"

class TokensTest < Minitest::Test
  HOST = Tokens::User.new(id: "user-1", name: "Aiko", role: "host")
  VIEWER = Tokens::User.new(id: "user-2", name: "Ben", role: "viewer")
  ROOMS = %w[lobby].freeze

  def test_local_grants_per_role
    host = claims_of(Tokens.mint_for(HOST, "lobby", ROOMS, secret: SECRET, mode: "local"))
    assert_equal ["user-1", "Aiko", "lobby", 600], [host["sub"], host["name"], host["room"], host["exp"] - host["iat"]]
    assert_equal({ "publish" => true, "subscribe" => true, "sources" => %w[camera microphone screen], "message" => false }, host["grants"])
    viewer = claims_of(Tokens.mint_for(VIEWER, "lobby", ROOMS, secret: SECRET, mode: "local"))
    assert_equal({ "publish" => false, "subscribe" => true, "sources" => [], "message" => false }, viewer["grants"])
  end

  def test_only_the_rooms_of_this_app
    assert_raises(Tokens::NotAllowed) { Tokens.mint_for(HOST, "other", ROOMS, secret: SECRET, mode: "local") }
    assert_raises(Tokens::NotAllowed) { Tokens.mint_for(Tokens::User.new(id: "x", name: "x", role: "admin"), "lobby", ROOMS, secret: SECRET, mode: "local") }
  end

  def test_rest_sends_the_same_claims_with_the_secret_as_bearer
    calls = []
    post = lambda do |url, secret, payload|
      calls << [url, secret, JSON.parse(JSON.generate(payload))]
      [201, { "token" => "tok", "expiresAt" => "2026-12-09T00:10:00Z", "region" => "global" }]
    end
    assert_equal "tok", Tokens.mint_for(VIEWER, "lobby", ROOMS, secret: SECRET, mode: "rest", post: post)
    url, secret, body = calls.first
    assert_equal ["https://api.purpleume.com/v1/tokens", SECRET], [url, secret]
    assert_equal({ "room" => "lobby", "identity" => "user-2", "name" => "Ben", "ttl" => 600,
                   "grants" => { "publish" => false, "subscribe" => true, "sources" => [], "message" => false } }, body)
  end

  def test_rest_errors_become_upstream
    post = ->(*) { [401, { "error" => { "code" => "unauthorized" } }] }
    err = assert_raises(Tokens::Upstream) { Tokens.mint_for(HOST, "lobby", ROOMS, secret: SECRET, mode: "rest", post: post) }
    assert_match(/401: unauthorized/, err.message)
  end
end
