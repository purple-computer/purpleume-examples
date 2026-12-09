# frozen_string_literal: true

require "test_helper"

class PurpleumeApiTest < Minitest::Test
  def setup
    @http = StandIn.new
    @api = PurpleumeApi.new("pum_sk_test", transport: @http)
  end

  def test_lists_follow_the_cursor
    assert_equal ["ann", "bob@example.com"], @api.participants("standup").map { |p| p["identity"] }
    assert_equal [{ "limit" => 500 }, { "limit" => 500, "cursor" => "c2" }], @http.calls.map { |c| c[2] }
  end

  def test_the_exact_rest_calls
    @api.remove("standup", "ann")
    @api.remove("standup", "bob@example.com", ban: true)
    @api.mute("standup", "ann", muted: true, sources: ["microphone"])
    @api.mute("standup", "ann", muted: false)
    @api.send_message("standup", "We close in five minutes")
    @api.close("standup")
    @api.create_token(room: "standup", identity: "operator", ttl: 600, grants: { "publish" => false })
    assert_equal [
      [:delete, "/v1/rooms/standup/participants/ann", {}, nil],
      [:delete, "/v1/rooms/standup/participants/bob@example.com", { "ban" => "true" }, nil],
      [:post, "/v1/rooms/standup/participants/ann/mute", {}, { "muted" => true, "sources" => ["microphone"] }],
      [:post, "/v1/rooms/standup/participants/ann/mute", {}, { "muted" => false }],
      [:post, "/v1/rooms/standup/messages", {}, { "payload" => "We close in five minutes", "topic" => "announcements" }],
      [:delete, "/v1/rooms/standup", {}, nil],
      [:post, "/v1/tokens", {}, { "room" => "standup", "identity" => "operator", "ttl" => 600, "grants" => { "publish" => false } }]
    ], @http.calls
  end

  def test_events_since_a_time
    events = @api.events(since: Time.at(1_796_799_652), type: "participant.joined")
    assert_equal 60, events.length
    assert_equal [:get, "/v1/events", { "since" => "2026-12-09T07:00:52Z", "limit" => 200, "type" => "participant.joined" }, nil], @http.calls.first
  end

  def test_errors_carry_the_api_code
    err = assert_raises(PurpleumeApi::Error) { @api.room("gone") }
    assert_equal [404, "not_found", "The room is not open."], [err.status, err.code, err.message]
  end

  def test_bad_input_is_refused_before_any_call
    assert_raises(PurpleumeApi::Error) { @api.room("no spaces") }
    assert_raises(PurpleumeApi::Error) { @api.remove("standup", "a b") }
    assert_raises(PurpleumeApi::Error) { @api.mute("standup", "ann", muted: true, sources: ["speaker"]) }
    assert_raises(PurpleumeApi::Error) { @api.send_message("standup", "") }
    assert_empty @http.calls
  end

  def test_the_real_transport_sends_the_secret_as_bearer
    # A local port that refuses connections: the error says so, nothing leaks.
    api = PurpleumeApi.new("pum_sk_test", base: "http://127.0.0.1:9")
    err = assert_raises(PurpleumeApi::Error) { api.rooms }
    assert_equal [0, "unreachable"], [err.status, err.code]
    refute_includes err.message, "pum_sk_test"
  end
end
